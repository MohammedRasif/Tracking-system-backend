import httpStatus from "http-status";
import { AttendanceStatus, Role, UserStatus } from "../../../generated/prisma/enums.js";
import { prisma } from "../../lib/prisma.js";
import {
  broadcastLocationUpdate,
  broadcastTrackingStatus,
} from "../../lib/socket.js";
import { reverseGeocode } from "../../services/geocoding.service.js";
import { createNotification } from "../../services/notification.service.js";
import { getSystemSettings } from "../../services/settings.service.js";
import { verifyLocationIntegrity } from "../../services/spoofCheck.service.js";
import { IpSecurityResult } from "../../services/vpnCheck.service.js";
import { AppError } from "../../utils/appError.js";
import {
  formatDateInTimezone,
  formatDurationHours,
  formatTime12h,
  isLateCheckIn,
} from "../../utils/date.js";

const attendanceStatusLabel: Record<AttendanceStatus, string> = {
  ON_DUTY: "On Duty",
  PRESENT: "Present",
  LATE: "Late",
  COMPLETED: "Completed",
  ABSENT: "Absent",
};

export interface AuthenticatedActor {
  id: string;
  employeeId: string;
  name: string;
  email: string;
  role: Role;
  team: string;
}

export const attendanceService = {
  async checkIn(
    actor: AuthenticatedActor,
    payload: {
      lat: number;
      lng: number;
      accuracy?: number | null;
      isMockLocation?: boolean | null;
      timestamp?: string;
    },
    ipSecurity?: IpSecurityResult
  ) {
    const settings = await getSystemSettings();
    const checkInAt = payload.timestamp ? new Date(payload.timestamp) : new Date();
    const date = formatDateInTimezone(checkInAt, settings.timezone);

    // Anti-Fake-GPS / Mock Location / IP-region mismatch check
    await verifyLocationIntegrity({
      actor,
      lat: payload.lat,
      lng: payload.lng,
      recordedAt: checkInAt,
      isMockLocation: payload.isMockLocation,
      ipSecurity,
      actionLabel: "check-in",
      checkTeleport: false,
    });

    // Check if employee already has an open on-duty session (even from an overnight shift)
    const openSession = await prisma.attendance.findFirst({
      where: {
        employeeId: actor.id,
        checkOutAt: null,
      },
      orderBy: { checkInAt: "desc" },
    });

    if (openSession) {
      throw new AppError(
        httpStatus.CONFLICT,
        "You are already checked in and on duty. Background tracking is active.",
        {
          trackingActive: true,
          attendanceId: openSession.id,
          date: openSession.date,
        }
      );
    }

    const existingToday = await prisma.attendance.findUnique({
      where: {
        employeeId_date: {
          employeeId: actor.id,
          date,
        },
      },
    });

    if (existingToday?.checkOutAt) {
      throw new AppError(
        httpStatus.CONFLICT,
        "Attendance for today is already completed."
      );
    }

    const locationAddress = await reverseGeocode(payload.lat, payload.lng);
    const late = isLateCheckIn(
      checkInAt,
      settings.workStartTime,
      settings.timezone
    );
    const verified =
      typeof payload.accuracy === "number"
        ? payload.accuracy <= settings.minAccuracyMeters
        : true;

    const attendance = await prisma.$transaction(async (tx) => {
      const record = await tx.attendance.create({
        data: {
          employeeId: actor.id,
          date,
          checkInAt,
          lastPingAt: checkInAt,
          checkInLat: payload.lat,
          checkInLng: payload.lng,
          locationAddress,
          gpsAccuracy: payload.accuracy ?? null,
          verified,
          status: AttendanceStatus.ON_DUTY,
        },
      });

      await tx.user.update({
        where: { id: actor.id },
        data: { status: UserStatus.on_duty },
      });

      await tx.locationLog.create({
        data: {
          employeeId: actor.id,
          date,
          lat: payload.lat,
          lng: payload.lng,
          accuracy: payload.accuracy ?? null,
          isBackground: false,
          address: locationAddress,
          recordedAt: checkInAt,
        },
      });

      return record;
    });

    broadcastLocationUpdate(actor.team, {
      employeeId: actor.employeeId,
      userId: actor.id,
      name: actor.name,
      team: actor.team,
      lat: payload.lat,
      lng: payload.lng,
      accuracy: payload.accuracy ?? null,
      address: locationAddress,
      status: UserStatus.on_duty,
      updatedAt: checkInAt.toISOString(),
    });

    broadcastTrackingStatus(actor.id, actor.team, {
      employeeId: actor.employeeId,
      userId: actor.id,
      trackingActive: true,
      status: "On Duty",
      timestamp: checkInAt.toISOString(),
    });

    if (late && settings.notifyManagerOnLateCheckIn) {
      await createNotification({
        title: "Late Check-In Alert",
        message: `${actor.name} (${actor.employeeId}) checked in late at ${formatTime12h(
          checkInAt,
          settings.timezone
        )} near ${locationAddress}.`,
        type: "late_check_in",
        roleScope: [Role.admin, Role.manager],
        team: actor.team,
      });
    } else {
      await createNotification({
        title: "Employee Checked In",
        message: `${actor.name} started duty at ${locationAddress}.`,
        type: "check_in",
        roleScope: [Role.admin, Role.manager],
        team: actor.team,
      });
    }

    return {
      attendance: {
        id: attendance.id,
        date: attendance.date,
        checkIn: formatTime12h(checkInAt, settings.timezone),
        checkInAt: checkInAt.toISOString(),
        location: locationAddress,
        verified,
        isLate: late,
        status: attendanceStatusLabel[attendance.status],
      },
      tracking: {
        active: true,
        attendanceId: attendance.id,
        intervalSeconds: settings.gpsIntervalSeconds,
        minAccuracyMeters: settings.minAccuracyMeters,
        offlineQueueEnabled: settings.offlineQueueEnabled,
      },
    };
  },

  async getActiveSession(actor: AuthenticatedActor) {
    const [openSession, settings] = await Promise.all([
      prisma.attendance.findFirst({
        where: {
          employeeId: actor.id,
          checkOutAt: null,
        },
        orderBy: { checkInAt: "desc" },
      }),
      getSystemSettings(),
    ]);

    const checkInTime = openSession?.checkInAt?.toISOString() ?? null;

    return {
      trackingActive: Boolean(openSession),
      checkInTime,
      attendance: openSession
        ? {
            id: openSession.id,
            date: openSession.date,
            checkIn: openSession.checkInAt
              ? formatTime12h(openSession.checkInAt, settings.timezone)
              : null,
            checkInAt: checkInTime,
            lastPingAt: openSession.lastPingAt?.toISOString() ?? null,
            location: openSession.locationAddress,
            status: attendanceStatusLabel[openSession.status],
          }
        : null,
      trackingConfig: {
        intervalSeconds: settings.gpsIntervalSeconds,
        minAccuracyMeters: settings.minAccuracyMeters,
        offlineQueueEnabled: settings.offlineQueueEnabled,
      },
    };
  },

  async checkOut(
    actor: AuthenticatedActor,
    payload: {
      lat: number;
      lng: number;
      accuracy?: number | null;
      isMockLocation?: boolean | null;
      timestamp?: string;
    },
    ipSecurity?: IpSecurityResult
  ) {
    const settings = await getSystemSettings();
    const openSession = await prisma.attendance.findFirst({
      where: {
        employeeId: actor.id,
        checkOutAt: null,
      },
      orderBy: { checkInAt: "desc" },
    });

    if (!openSession || !openSession.checkInAt) {
      throw new AppError(
        httpStatus.BAD_REQUEST,
        "No active check-in found. You are not currently on duty."
      );
    }

    const checkOutAt = payload.timestamp ? new Date(payload.timestamp) : new Date();

    // Anti-Fake-GPS / Mock Location / Teleportation check
    await verifyLocationIntegrity({
      actor,
      lat: payload.lat,
      lng: payload.lng,
      recordedAt: checkOutAt,
      isMockLocation: payload.isMockLocation,
      ipSecurity,
      actionLabel: "check-out",
      checkTeleport: true,
    });
    const totalMinutes = Math.max(
      0,
      Math.round((checkOutAt.getTime() - openSession.checkInAt.getTime()) / 60_000)
    );
    const checkOutAddress = await reverseGeocode(payload.lat, payload.lng);
    const logDate = formatDateInTimezone(checkOutAt, settings.timezone);

    const updated = await prisma.$transaction(async (tx) => {
      const record = await tx.attendance.update({
        where: { id: openSession.id },
        data: {
          checkOutAt,
          lastPingAt: checkOutAt,
          totalMinutes,
          checkOutLat: payload.lat,
          checkOutLng: payload.lng,
          checkOutAddress,
          status: AttendanceStatus.COMPLETED,
        },
      });

      await tx.user.update({
        where: { id: actor.id },
        data: { status: UserStatus.active },
      });

      await tx.locationLog.create({
        data: {
          employeeId: actor.id,
          date: logDate,
          lat: payload.lat,
          lng: payload.lng,
          accuracy: payload.accuracy ?? null,
          isBackground: false,
          address: checkOutAddress,
          recordedAt: checkOutAt,
        },
      });

      return record;
    });

    broadcastLocationUpdate(actor.team, {
      employeeId: actor.employeeId,
      userId: actor.id,
      name: actor.name,
      team: actor.team,
      lat: payload.lat,
      lng: payload.lng,
      accuracy: payload.accuracy ?? null,
      address: checkOutAddress,
      status: UserStatus.active,
      updatedAt: checkOutAt.toISOString(),
    });

    broadcastTrackingStatus(actor.id, actor.team, {
      employeeId: actor.employeeId,
      userId: actor.id,
      trackingActive: false,
      status: "Completed",
      timestamp: checkOutAt.toISOString(),
    });

    await createNotification({
      title: "Employee Checked Out",
      message: `${actor.name} checked out after ${formatDurationHours(
        totalMinutes
      )} near ${checkOutAddress}.`,
      type: "check_out",
      roleScope: [Role.admin, Role.manager],
      team: actor.team,
    });

    return {
      attendance: {
        id: updated.id,
        date: updated.date,
        checkIn: formatTime12h(openSession.checkInAt, settings.timezone),
        checkOut: formatTime12h(checkOutAt, settings.timezone),
        checkInAt: openSession.checkInAt.toISOString(),
        checkOutAt: checkOutAt.toISOString(),
        totalMinutes,
        totalHours: formatDurationHours(totalMinutes),
        location: updated.locationAddress,
        checkOutLocation: checkOutAddress,
        status: attendanceStatusLabel[updated.status],
      },
      tracking: {
        active: false,
      },
    };
  },

  async listAttendance(
    actor: AuthenticatedActor,
    query: { search?: string; date?: string }
  ) {
    const settings = await getSystemSettings();
    const search = query.search?.trim();

    const records = await prisma.attendance.findMany({
      where: {
        ...(query.date ? { date: query.date } : {}),
        employee: {
          ...(actor.role === Role.manager ? { team: actor.team } : {}),
          ...(search
            ? {
                OR: [
                  { name: { contains: search, mode: "insensitive" } },
                  { employeeId: { contains: search, mode: "insensitive" } },
                  { team: { contains: search, mode: "insensitive" } },
                ],
              }
            : {}),
        },
      },
      include: {
        employee: {
          select: {
            id: true,
            employeeId: true,
            name: true,
            team: true,
          },
        },
      },
      orderBy: [{ date: "desc" }, { checkInAt: "desc" }],
      take: 200,
    });

    return records.map((rec) => ({
      id: rec.id,
      employeeId: rec.employee.employeeId,
      userId: rec.employee.id,
      employeeName: rec.employee.name,
      team: rec.employee.team,
      date: rec.date,
      checkIn: rec.checkInAt
        ? formatTime12h(rec.checkInAt, settings.timezone)
        : null,
      checkOut: rec.checkOutAt
        ? formatTime12h(rec.checkOutAt, settings.timezone)
        : null,
      totalHours: formatDurationHours(rec.totalMinutes),
      totalMinutes: rec.totalMinutes,
      location: rec.locationAddress || "",
      verified: rec.verified,
      status: attendanceStatusLabel[rec.status],
    }));
  },

  async getMyAttendance(actor: AuthenticatedActor, limit: number = 30) {
    const settings = await getSystemSettings();
    const safeLimit = Math.min(Math.max(1, limit), 100);

    const records = await prisma.attendance.findMany({
      where: { employeeId: actor.id },
      orderBy: [{ date: "desc" }, { checkInAt: "desc" }],
      take: safeLimit,
    });

    return records.map((rec) => ({
      id: rec.id,
      date: rec.date,
      checkIn: rec.checkInAt
        ? formatTime12h(rec.checkInAt, settings.timezone)
        : null,
      checkOut: rec.checkOutAt
        ? formatTime12h(rec.checkOutAt, settings.timezone)
        : null,
      totalHours: formatDurationHours(rec.totalMinutes),
      totalMinutes: rec.totalMinutes,
      location: rec.locationAddress || "",
      checkOutLocation: rec.checkOutAddress || null,
      verified: rec.verified,
      status: attendanceStatusLabel[rec.status],
    }));
  },
};
