import { Settings } from "../../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";

export async function getSystemSettings(): Promise<Settings> {
  const existing = await prisma.settings.findUnique({
    where: { id: "default" },
  });
  if (existing) return existing;

  return prisma.settings.create({
    data: {
      id: "default",
      gpsIntervalSeconds: 300,
    },
  });
}

export async function updateSystemSettings(
  payload: Partial<
    Pick<
      Settings,
      | "companyName"
      | "timezone"
      | "workStartTime"
      | "workEndTime"
      | "gpsIntervalSeconds"
      | "minAccuracyMeters"
      | "geofenceRadiusMeters"
      | "offlineQueueEnabled"
      | "requireGpsForCheckIn"
      | "notifyManagerOnLateCheckIn"
    >
  >
): Promise<Settings> {
  return prisma.settings.upsert({
    where: { id: "default" },
    update: payload,
    create: {
      id: "default",
      ...payload,
    },
  });
}
