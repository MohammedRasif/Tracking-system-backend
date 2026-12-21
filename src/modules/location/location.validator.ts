import { z } from "zod";

export const pingLocationSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracy: z.number().nonnegative().optional(),
  speed: z.number().nonnegative().optional(),
  batteryLevel: z.number().int().min(0).max(100).optional(),
  isBackground: z.boolean().optional(),
  timestamp: z.string().datetime({ offset: true }).optional(),
});

export const batchSyncLocationSchema = z.object({
  points: z
    .array(
      z.object({
        lat: z.number().min(-90).max(90),
        lng: z.number().min(-180).max(180),
        accuracy: z.number().nonnegative().optional(),
        speed: z.number().nonnegative().optional(),
        batteryLevel: z.number().int().min(0).max(100).optional(),
        isBackground: z.boolean().optional(),
        timestamp: z.string().datetime({ offset: true }),
        queuedAt: z.string().datetime({ offset: true }).optional(),
      })
    )
    .min(1, "At least one GPS point is required")
    .max(500, "Maximum 500 GPS points per batch"),
});
