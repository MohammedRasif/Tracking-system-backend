import { Router } from "express";
import { Role } from "../../../generated/prisma/enums.js";
import { requireRole } from "../../middlewares/auth.js";
import { blockVpn } from "../../middlewares/blockVpn.js";
import { locationPingLimiter } from "../../middlewares/rateLimiter.js";
import { validate } from "../../middlewares/validate.js";
import { locationController } from "./location.controller.js";
import {
  batchSyncLocationSchema,
  pingLocationSchema,
} from "./location.validator.js";

const router = Router();

router.post(
  "/ping",
  requireRole(Role.employee),
  blockVpn("GPS ping"),
  locationPingLimiter,
  validate({ body: pingLocationSchema }),
  locationController.ping
);

router.post(
  "/batch-sync",
  requireRole(Role.employee),
  blockVpn("offline location sync"),
  validate({ body: batchSyncLocationSchema }),
  locationController.batchSync
);

router.get(
  "/live",
  requireRole(Role.admin, Role.manager),
  locationController.live
);

router.get(
  "/history/:employeeId",
  requireRole(Role.admin, Role.manager, Role.employee),
  locationController.history
);

export const locationRoutes = router;
