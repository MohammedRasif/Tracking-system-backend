import { z } from "zod";

export const pingLocationSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracy: z.number().nonnegative().nullish(),
  speed: z.number().nonnegative().nullish(),
  batteryLevel: z.number().int().min(0).max(100).nullish(),
  isBackground: z.boolean().optional(),
  isMockLocation: z.boolean().nullish(),
  label: z.string().trim().max(255).nullish(),
  timestamp: z.string().datetime({ offset: true }).optional(),
});

export const batchSyncLocationSchema = z.object({
  points: z
    .array(
      z.object({
        lat: z.number().min(-90).max(90),
        lng: z.number().min(-180).max(180),
        accuracy: z.number().nonnegative().nullish(),
        speed: z.number().nonnegative().nullish(),
        batteryLevel: z.number().int().min(0).max(100).nullish(),
        isBackground: z.boolean().optional(),
        isMockLocation: z.boolean().nullish(),
        label: z.string().trim().max(255).nullish(),
        timestamp: z.string().datetime({ offset: true }),
        queuedAt: z.string().datetime({ offset: true }).nullish(),
      })
    )
    .min(1, "At least one GPS point is required")
    .max(500, "Maximum 500 GPS points per batch"),
});
