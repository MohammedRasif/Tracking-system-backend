import httpStatus from "http-status";
import { Role } from "../../generated/prisma/enums.js";
import config from "../config/index.js";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/appError.js";
import { createNotification } from "./notification.service.js";
import { IpSecurityResult } from "./vpnCheck.service.js";

export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export async function verifyLocationIntegrity(params: {
  actor: {
    id: string;
    employeeId: string;
    name: string;
    team: string;
  };
  lat: number;
  lng: number;
  recordedAt: Date;
  isMockLocation?: boolean | null;
  ipSecurity?: IpSecurityResult;
  actionLabel: string;
  checkTeleport?: boolean;
}): Promise<void> {
  const { actor, lat, lng, recordedAt, isMockLocation, ipSecurity, actionLabel } =
    params;

  // 1. Block Android/iOS Mock Location / Fake GPS provider flag
  if (isMockLocation === true) {
    createNotification({
      title: "Fake GPS / Mock Location Blocked",
      message: `${actor.name} (${actor.employeeId}) attempted ${actionLabel} using a Mock Location / Fake GPS app.`,
      type: "security_alert",
      roleScope: [Role.admin, Role.manager],
      team: actor.team,
    }).catch(() => {});

    throw new AppError(
      httpStatus.FORBIDDEN,
      "Fake GPS / Mock Location detected. Please disable Mock Location apps to continue.",
      { code: "MOCK_LOCATION_DETECTED" }
    );
  }

  // 2. Block huge IP-vs-GPS regional mismatch (catches stealth/residential foreign VPNs)
  if (
    config.security.blockVpnEnabled &&
    ipSecurity &&
    !ipSecurity.isPrivate &&
    typeof ipSecurity.lat === "number" &&
    typeof ipSecurity.lng === "number"
  ) {
    const ipGpsDistanceKm = haversineKm(ipSecurity.lat, ipSecurity.lng, lat, lng);
    if (ipGpsDistanceKm > config.security.maxIpGpsMismatchKm) {
      createNotification({
        title: "Suspicious Network / GPS Mismatch",
        message: `${actor.name} (${actor.employeeId}) attempted ${actionLabel} with GPS ${Math.round(
          ipGpsDistanceKm
        )} km away from network IP region (${ipSecurity.countryCode || "Unknown"}).`,
        type: "security_alert",
        roleScope: [Role.admin, Role.manager],
        team: actor.team,
      }).catch(() => {});

      throw new AppError(
        httpStatus.FORBIDDEN,
        "Your GPS location does not match your network region. Please turn off any VPN or GPS spoofing app.",
        {
          code: "LOCATION_MISMATCH",
          ipCountry: ipSecurity.countryCode || null,
          distanceKm: Math.round(ipGpsDistanceKm),
        }
      );
    }
  }

  // 3. Impossible travel speed / GPS teleportation detection
  if (params.checkTeleport !== false) {
    const twoHoursAgo = new Date(recordedAt.getTime() - 2 * 60 * 60 * 1000);
    const prevLog = await prisma.locationLog.findFirst({
      where: {
        employeeId: actor.id,
        recordedAt: {
          gte: twoHoursAgo,
          lt: recordedAt,
        },
      },
      orderBy: { recordedAt: "desc" },
    });

    if (prevLog) {
      const elapsedSeconds =
        (recordedAt.getTime() - prevLog.recordedAt.getTime()) / 1000;
      const distKm = haversineKm(prevLog.lat, prevLog.lng, lat, lng);

      // Ignore minor GPS jitter <= 0.5km; flag impossible jumps (> 180 km/h)
      if (distKm > 0.5 && elapsedSeconds > 0) {
        const speedKmh = distKm / (elapsedSeconds / 3600);
        if (speedKmh > config.security.maxAllowedSpeedKmh) {
          createNotification({
            title: "GPS Spoofing / Teleport Blocked",
            message: `${actor.name} (${actor.employeeId}) jumped ${distKm.toFixed(
              1
            )} km in ${Math.round(elapsedSeconds)}s (${Math.round(
              speedKmh
            )} km/h) during ${actionLabel}.`,
            type: "security_alert",
            roleScope: [Role.admin, Role.manager],
            team: actor.team,
          }).catch(() => {});

          throw new AppError(
            httpStatus.FORBIDDEN,
            "Unrealistic GPS jump detected (possible Fake GPS spoofing). Location rejected.",
            {
              code: "GPS_SPOOF_DETECTED",
              distanceKm: Number(distKm.toFixed(2)),
              speedKmh: Math.round(speedKmh),
            }
          );
        }
      }
    }
  }
}
