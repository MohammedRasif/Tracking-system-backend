import httpStatus from "http-status";
import { AttendanceStatus, Role, UserStatus } from "../../../generated/prisma/enums.js";
import { prisma } from "../../lib/prisma.js";
import { broadcastLocationUpdate, SocketUser } from "../../lib/socket.js";
import { reverseGeocode } from "../../services/geocoding.service.js";
import { getSystemSettings } from "../../services/settings.service.js";
import { verifyLocationIntegrity } from "../../services/spoofCheck.service.js";
import { IpSecurityResult } from "../../services/vpnCheck.service.js";
import { AppError } from "../../utils/appError.js";
import {
  formatDateInTimezone,
  formatDurationHours,
  formatTime12h,
} from "../../utils/date.js";

const attendanceStatusLabel: Record<AttendanceStatus, string> = {
  ON_DUTY: "On Duty",
  PRESENT: "Present",
  LATE: "Late",
  COMPLETED: "Completed",
  ABSENT: "Absent",
};

function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371; // Earth radius in km
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function computeTotalDistanceKm(
  points: Array<{ lat: number; lng: number }>
): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1]!;
    const curr = points[i]!;
    const segment = haversineDistanceKm(prev.lat, prev.lng, curr.lat, curr.lng);
    // Ignore tiny GPS jitter < 10m and impossible teleport spikes > 50km in one jump
    if (segment >= 0.01 && segment <= 50) {
      total += segment;
    }
  }
  return Number(total.toFixed(2));
}

export interface LocationPingInput {
  lat: number;
  lng: number;
  accuracy?: number | null;
  speed?: number | null;
  batteryLevel?: number | null;
  isBackground?: boolean;
  isMockLocation?: boolean | null;
  label?: string | null;
  timestamp?: string;
}

export interface BatchPointInput extends LocationPingInput {
  timestamp: string;
  queuedAt?: string | null;
}

const STATIONARY_THRESHOLD_KM = 0.025; // 25 meters — skip duplicate DB writes when employee hasn't moved
const RAPID_PING_MIN_MOVE_KM = 0.1; // 100 meters — ignore rapid duplicate pings unless clearly moving

export const locationService = {
  async recordPing(
    actor: SocketUser,
    payload: LocationPingInput,
    ipSecurity?: IpSecurityResult
  ) {
    // Only track while employee has an open Check-In (until explicit Check-Out)
    const openSession = await prisma.attendance.findFirst({
      where: {
        employeeId: actor.id,
        checkOutAt: null,
      },
      orderBy: { checkInAt: "desc" },
    });

    if (!openSession) {
      return {
        trackingActive: false as const,
      };
    }

    const settings = await getSystemSettings();
    const recordedAt = payload.timestamp ? new Date(payload.timestamp) : new Date();

    // Anti-Fake-GPS / Mock Location / Teleportation / IP-mismatch check
    await verifyLocationIntegrity({
      actor,
      lat: payload.lat,
      lng: payload.lng,
      recordedAt,
      isMockLocation: payload.isMockLocation,
      ipSecurity,
      actionLabel: "GPS ping",
      checkTeleport: true,
    });

    const date = formatDateInTimezone(recordedAt, settings.timezone);

    // Free-Tier DB Saver: check employee's latest saved point today before writing a new row
    const lastLog = await prisma.locationLog.findFirst({
      where: { employeeId: actor.id, date },
      orderBy: { recordedAt: "desc" },
    });

    if (lastLog) {
      const movedKm = haversineDistanceKm(
        lastLog.lat,
        lastLog.lng,
        payload.lat,
        payload.lng
      );
      const elapsedSeconds =
        (recordedAt.getTime() - lastLog.recordedAt.getTime()) / 1000;
      const minIntervalSec = Math.max(
        30,
        Math.floor(settings.gpsIntervalSeconds * 0.5)
      );

      const isStationary = movedKm < STATIONARY_THRESHOLD_KM;
      const isTooSoonWithoutBigMove =
        elapsedSeconds >= 0 &&
        elapsedSeconds < minIntervalSec &&
        movedKm < RAPID_PING_MIN_MOVE_KM;

      if (isStationary || isTooSoonWithoutBigMove) {
        // Update live heartbeat timestamp & broadcast live status WITHOUT bloating location_logs table
        await prisma.attendance.update({
          where: { id: openSession.id },
          data: { lastPingAt: recordedAt },
        });

        const existingAddress =
          lastLog.address || `${lastLog.lat.toFixed(5)}, ${lastLog.lng.toFixed(5)}`;

        broadcastLocationUpdate(actor.team, {
          employeeId: actor.employeeId,
          userId: actor.id,
          name: actor.name,
          team: actor.team,
          lat: payload.lat,
          lng: payload.lng,
          accuracy: payload.accuracy ?? null,
          speed: payload.speed ?? null,
          batteryLevel: payload.batteryLevel ?? null,
          isBackground: Boolean(payload.isBackground),
          address: existingAddress,
          status: UserStatus.on_duty,
          updatedAt: recordedAt.toISOString(),
        });

        return {
          trackingActive: true as const,
          skippedDuplicate: true as const,
          location: {
            id: lastLog.id,
            lat: payload.lat,
            lng: payload.lng,
            label: existingAddress,
            address: existingAddress,
            accuracy: payload.accuracy ?? null,
            speed: payload.speed ?? null,
            batteryLevel: payload.batteryLevel ?? null,
            isBackground: Boolean(payload.isBackground),
            timestamp: recordedAt.toISOString(),
            recordedAt: recordedAt.toISOString(),
          },
        };
      }
    }

    const address =
      payload.label?.trim() || (await reverseGeocode(payload.lat, payload.lng));

    const log = await prisma.$transaction(async (tx) => {
      const created = await tx.locationLog.create({
        data: {
          employeeId: actor.id,
          date,
          lat: payload.lat,
          lng: payload.lng,
          accuracy: payload.accuracy ?? null,
          speed: payload.speed ?? null,
          batteryLevel: payload.batteryLevel ?? null,
          isBackground: Boolean(payload.isBackground),
          address,
          recordedAt,
        },
      });

      await tx.attendance.update({
        where: { id: openSession.id },
        data: { lastPingAt: recordedAt },
      });

      return created;
    });

    broadcastLocationUpdate(actor.team, {
      employeeId: actor.employeeId,
      userId: actor.id,
      name: actor.name,
      team: actor.team,
      lat: payload.lat,
      lng: payload.lng,
      accuracy: payload.accuracy ?? null,
      speed: payload.speed ?? null,
      batteryLevel: payload.batteryLevel ?? null,
      isBackground: Boolean(payload.isBackground),
      address,
      status: UserStatus.on_duty,
      updatedAt: recordedAt.toISOString(),
    });

    return {
      trackingActive: true as const,
      location: {
        id: log.id,
        lat: log.lat,
        lng: log.lng,
        label: address,
        address,
        accuracy: log.accuracy,
        speed: log.speed,
        batteryLevel: log.batteryLevel,
        isBackground: log.isBackground,
        timestamp: log.recordedAt.toISOString(),
        recordedAt: log.recordedAt.toISOString(),
      },
    };
  },

  async batchSync(
    actor: SocketUser,
    points: BatchPointInput[],
    ipSecurity?: IpSecurityResult
  ) {
    // Block if any queued point was captured using a Mock Location app
    if (points.some((pt) => pt.isMockLocation === true)) {
      await verifyLocationIntegrity({
        actor,
        lat: points[0]!.lat,
        lng: points[0]!.lng,
        recordedAt: new Date(points[0]!.timestamp),
        isMockLocation: true,
        ipSecurity,
        actionLabel: "offline batch sync",
        checkTeleport: false,
      });
    }

    const settings = await getSystemSettings();

    // Sort offline-queued points chronologically
    const sorted = [...points].sort(
      (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
    );

    // Check active open session OR most recent completed attendance
    const [openSession, latestAttendance] = await Promise.all([
      prisma.attendance.findFirst({
        where: { employeeId: actor.id, checkOutAt: null },
        orderBy: { checkInAt: "desc" },
      }),
      prisma.attendance.findFirst({
        where: { employeeId: actor.id },
        orderBy: { checkInAt: "desc" },
      }),
    ]);

    // Filter out any stray points captured after explicit check-out
    const validPoints = sorted.filter((pt) => {
      const ts = new Date(pt.timestamp).getTime();
      if (openSession?.checkInAt) {
        return ts >= openSession.checkInAt.getTime() - 60_000;
      }
      if (latestAttendance?.checkInAt && latestAttendance.checkOutAt) {
        return (
          ts >= latestAttendance.checkInAt.getTime() - 60_000 &&
          ts <= latestAttendance.checkOutAt.getTime() + 60_000
        );
      }
      return false;
    });

    if (validPoints.length === 0) {
      return {
        synced: 0,
        trackingActive: Boolean(openSession),
      };
    }

    // Free-Tier DB Saver: drop consecutive stationary points (< 25m apart) while always keeping first & last point
    const compactPoints: BatchPointInput[] = [];
    for (let i = 0; i < validPoints.length; i++) {
      const pt = validPoints[i]!;
      const isFirst = i === 0;
      const isLast = i === validPoints.length - 1;
      if (isFirst || isLast) {
        compactPoints.push(pt);
        continue;
      }
      const prev = compactPoints[compactPoints.length - 1]!;
      const movedKm = haversineDistanceKm(prev.lat, prev.lng, pt.lat, pt.lng);
      if (movedKm >= STATIONARY_THRESHOLD_KM) {
        compactPoints.push(pt);
      }
    }

    // Reverse-geocode unique grid stops across the offline batch (capped to keep sync fast)
    const resolvedByKey = new Map<string, string>();
    const uniqueStops = new Map<string, { lat: number; lng: number }>();

    for (const pt of compactPoints) {
      const key = `${pt.lat.toFixed(4)},${pt.lng.toFixed(4)}`;
      if (!uniqueStops.has(key)) {
        uniqueStops.set(key, { lat: pt.lat, lng: pt.lng });
      }
    }

    // Always resolve latest point + up to 9 other unique stops evenly sampled across the route
    const stopEntries = Array.from(uniqueStops.entries());
    const maxStopsToResolve = 10;
    const sampledStops =
      stopEntries.length <= maxStopsToResolve
        ? stopEntries
        : [
            ...stopEntries.filter(
              (_, i) =>
                i === 0 ||
                i === stopEntries.length - 1 ||
                i % Math.ceil(stopEntries.length / maxStopsToResolve) === 0
            ),
          ].slice(0, maxStopsToResolve);

    for (const [key, coords] of sampledStops) {
      const addr = await reverseGeocode(coords.lat, coords.lng);
      resolvedByKey.set(key, addr);
    }

    const latestPoint = compactPoints[compactPoints.length - 1]!;
    const latestKey = `${latestPoint.lat.toFixed(4)},${latestPoint.lng.toFixed(4)}`;
    const latestAddress =
      resolvedByKey.get(latestKey) ||
      (await reverseGeocode(latestPoint.lat, latestPoint.lng));
    resolvedByKey.set(latestKey, latestAddress);

    const rows = compactPoints.map((pt) => {
      const recordedAt = new Date(pt.timestamp);
      const key = `${pt.lat.toFixed(4)},${pt.lng.toFixed(4)}`;
      return {
        employeeId: actor.id,
        date: formatDateInTimezone(recordedAt, settings.timezone),
        lat: pt.lat,
        lng: pt.lng,
        accuracy: pt.accuracy ?? null,
        speed: pt.speed ?? null,
        batteryLevel: pt.batteryLevel ?? null,
        isBackground: pt.isBackground ?? true,
        address: pt.label?.trim() || resolvedByKey.get(key) || null,
        recordedAt,
        queuedAt: pt.queuedAt ? new Date(pt.queuedAt) : new Date(),
      };
    });

    const result = await prisma.locationLog.createMany({
      data: rows,
    });

    if (openSession) {
      const latestRecordedAt = new Date(latestPoint.timestamp);
      await prisma.attendance.update({
        where: { id: openSession.id },
        data: { lastPingAt: latestRecordedAt },
      });

      broadcastLocationUpdate(actor.team, {
        employeeId: actor.employeeId,
        userId: actor.id,
        name: actor.name,
        team: actor.team,
        lat: latestPoint.lat,
        lng: latestPoint.lng,
        accuracy: latestPoint.accuracy ?? null,
        speed: latestPoint.speed ?? null,
        batteryLevel: latestPoint.batteryLevel ?? null,
        isBackground: true,
        address: latestAddress,
        status: UserStatus.on_duty,
        updatedAt: latestRecordedAt.toISOString(),
      });
    }

    return {
      synced: result.count,
      trackingActive: Boolean(openSession),
    };
  },

  async getLiveLocations(actor: SocketUser, search?: string) {
    const settings = await getSystemSettings();
    const today = formatDateInTimezone(new Date(), settings.timezone);
    const trimmedSearch = search?.trim();

    const employees = await prisma.user.findMany({
      where: {
        role: Role.employee,
        isActive: true,
        ...(actor.role === Role.manager ? { team: actor.team } : {}),
        ...(trimmedSearch
          ? {
              OR: [
                { name: { contains: trimmedSearch, mode: "insensitive" } },
                { employeeId: { contains: trimmedSearch, mode: "insensitive" } },
                { team: { contains: trimmedSearch, mode: "insensitive" } },
                { designation: { contains: trimmedSearch, mode: "insensitive" } },
              ],
            }
          : {}),
      },
      select: {
        id: true,
        employeeId: true,
        name: true,
        designation: true,
        team: true,
        status: true,
        locationLogs: {
          orderBy: { recordedAt: "desc" },
          take: 1,
        },
        attendances: {
          where: {
            OR: [{ date: today }, { checkOutAt: null }],
          },
          orderBy: { checkInAt: "desc" },
          take: 1,
        },
      },
      orderBy: { name: "asc" },
    });

    return employees.map((emp) => {
      const latestLoc = emp.locationLogs[0];
      const latestAtt = emp.attendances[0];
      const trackingActive = Boolean(latestAtt && !latestAtt.checkOutAt);
      const liveStatus: "on_duty" | "active" | "offline" = trackingActive
        ? "on_duty"
        : latestAtt
        ? "active"
        : "offline";

      return {
        id: emp.id,
        employeeId: emp.employeeId,
        name: emp.name,
        designation: emp.designation,
        team: emp.team,
        status: liveStatus,
        attendanceStatus: latestAtt
          ? attendanceStatusLabel[latestAtt.status]
          : "Absent",
        trackingActive,
        location: latestLoc
          ? {
              lat: latestLoc.lat,
              lng: latestLoc.lng,
              label:
                latestLoc.address ||
                `${latestLoc.lat.toFixed(5)}, ${latestLoc.lng.toFixed(5)}`,
              address:
                latestLoc.address ||
                `${latestLoc.lat.toFixed(5)}, ${latestLoc.lng.toFixed(5)}`,
              accuracy: latestLoc.accuracy,
              batteryLevel: latestLoc.batteryLevel,
              isBackground: latestLoc.isBackground,
              updatedAt: latestLoc.recordedAt.toISOString(),
            }
          : null,
      };
    });
  },

  async getHistory(
    actor: SocketUser,
    targetEmployeeId: string,
    dateParam?: string,
    attendanceId?: string
  ) {
    const settings = await getSystemSettings();
    const date = dateParam || formatDateInTimezone(new Date(), settings.timezone);

    // Support "/history/me" for logged-in employees viewing their own route
    const lookupKey =
      targetEmployeeId === "me" ? actor.id : targetEmployeeId;

    const targetUser = await prisma.user.findFirst({
      where: {
        OR: [{ id: lookupKey }, { employeeId: lookupKey }],
      },
      select: {
        id: true,
        employeeId: true,
        name: true,
        team: true,
      },
    });

    if (!targetUser) {
      throw new AppError(httpStatus.NOT_FOUND, "Employee not found.");
    }

    if (actor.role === Role.employee && targetUser.id !== actor.id) {
      throw new AppError(
        httpStatus.FORBIDDEN,
        "Employees can only view their own location history."
      );
    }

    if (actor.role === Role.manager && targetUser.team !== actor.team) {
      throw new AppError(
        httpStatus.FORBIDDEN,
        "Managers can only view location history for their own team."
      );
    }

    // Load matching attendance session (by attendanceId or by date)
    const attendance = attendanceId
      ? await prisma.attendance.findFirst({
          where: { id: attendanceId, employeeId: targetUser.id },
        })
      : await prisma.attendance.findUnique({
          where: {
            employeeId_date: {
              employeeId: targetUser.id,
              date,
            },
          },
        });

    // If querying a specific attendance session (supports overnight Check-In -> Check-Out cleanly)
    const logs = await prisma.locationLog.findMany({
      where:
        attendanceId && attendance?.checkInAt
          ? {
              employeeId: targetUser.id,
              recordedAt: {
                gte: attendance.checkInAt,
                ...(attendance.checkOutAt ? { lte: attendance.checkOutAt } : {}),
              },
            }
          : {
              employeeId: targetUser.id,
              date,
            },
      orderBy: { recordedAt: "asc" },
    });

    const totalDistanceKm = computeTotalDistanceKm(logs);
    const isStillOnDuty = Boolean(attendance && !attendance.checkOutAt);

    // Fill any missing street addresses from PostgreSQL geocode_cache (zero external API delay)
    const missingKeys = Array.from(
      new Set(
        logs
          .filter((l) => !l.address)
          .map((l) => `${l.lat.toFixed(4)},${l.lng.toFixed(4)}`)
      )
    );
    const cachedAddresses = new Map<string, string>();
    if (missingKeys.length > 0) {
      const cacheRows = await prisma.geocodeCache.findMany({
        where: { coordKey: { in: missingKeys } },
        select: { coordKey: true, address: true },
      });
      for (const row of cacheRows) {
        cachedAddresses.set(row.coordKey, row.address);
      }
    }

    return {
      date: attendance?.date || date,
      employee: targetUser,
      summary: {
        totalPoints: logs.length,
        backgroundPoints: logs.filter((l) => l.isBackground).length,
        totalDistanceKm,
        isStillOnDuty,
        trackingActive: isStillOnDuty,
        checkIn: attendance?.checkInAt
          ? formatTime12h(attendance.checkInAt, settings.timezone)
          : null,
        checkOut: attendance?.checkOutAt
          ? formatTime12h(attendance.checkOutAt, settings.timezone)
          : null,
        totalHours: attendance
          ? formatDurationHours(attendance.totalMinutes)
          : "0h 0m",
        status: attendance ? attendanceStatusLabel[attendance.status] : "Absent",
      },
      points: logs.map((log, idx) => {
        const key = `${log.lat.toFixed(4)},${log.lng.toFixed(4)}`;
        const resolvedLabel =
          log.address ||
          cachedAddresses.get(key) ||
          `${log.lat.toFixed(5)}, ${log.lng.toFixed(5)}`;
        const iso = log.recordedAt.toISOString();

        return {
          index: idx + 1,
          lat: log.lat,
          lng: log.lng,
          label: resolvedLabel,
          time: formatTime12h(log.recordedAt, settings.timezone),
          timestamp: iso,
          recordedAt: iso,
          accuracy: log.accuracy,
          speed: log.speed,
          batteryLevel: log.batteryLevel,
          isBackground: log.isBackground,
        };
      }),
    };
  },
};
