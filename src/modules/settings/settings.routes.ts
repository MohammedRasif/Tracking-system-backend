import { Request, Response, Router } from "express";
import httpStatus from "http-status";
import { z } from "zod";
import { Role } from "../../../generated/prisma/enums.js";
import { requireRole } from "../../middlewares/auth.js";
import { validate } from "../../middlewares/validate.js";
import {
  getSystemSettings,
  updateSystemSettings,
} from "../../services/settings.service.js";
import { catchAsync } from "../../utils/catchAsync.js";

const updateSettingsSchema = z.object({
  companyName: z.string().trim().min(1).max(120).optional(),
  timezone: z.string().trim().min(1).max(60).optional(),
  workStartTime: z
    .string()
    .regex(/^\d{2}:\d{2}$/, "Use HH:MM format (e.g. 09:00)")
    .optional(),
  workEndTime: z
    .string()
    .regex(/^\d{2}:\d{2}$/, "Use HH:MM format (e.g. 18:00)")
    .optional(),
  gpsIntervalSeconds: z.number().int().min(30).max(1800).optional(),
  minAccuracyMeters: z.number().int().min(5).max(500).optional(),
  geofenceRadiusMeters: z.number().int().min(20).max(5000).optional(),
  offlineQueueEnabled: z.boolean().optional(),
  requireGpsForCheckIn: z.boolean().optional(),
  notifyManagerOnLateCheckIn: z.boolean().optional(),
});

const router = Router();

router.get(
  "/",
  requireRole(Role.admin),
  catchAsync(async (_req: Request, res: Response) => {
    const settings = await getSystemSettings();
    res.status(httpStatus.OK).json(settings);
  })
);

router.put(
  "/",
  requireRole(Role.admin),
  validate({ body: updateSettingsSchema }),
  catchAsync(async (req: Request, res: Response) => {
    const settings = await updateSystemSettings(req.body);
    res.status(httpStatus.OK).json({
      success: true,
      settings,
    });
  })
);

export const settingsRoutes = router;
