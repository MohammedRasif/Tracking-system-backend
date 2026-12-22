import { z } from "zod";

export const checkInSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracy: z.number().nonnegative().nullish(),
  isMockLocation: z.boolean().nullish(),
  timestamp: z.string().datetime({ offset: true }).optional(),
});

export const checkOutSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracy: z.number().nonnegative().nullish(),
  isMockLocation: z.boolean().nullish(),
  timestamp: z.string().datetime({ offset: true }).optional(),
});
