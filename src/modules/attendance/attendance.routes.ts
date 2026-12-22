import { Router } from "express";
import { Role } from "../../../generated/prisma/enums.js";
import { requireRole } from "../../middlewares/auth.js";
import { blockVpn } from "../../middlewares/blockVpn.js";
import { validate } from "../../middlewares/validate.js";
import { attendanceController } from "./attendance.controller.js";
import { checkInSchema, checkOutSchema } from "./attendance.validator.js";

const router = Router();

router.post(
  "/check-in",
  requireRole(Role.employee),
  blockVpn("check-in"),
  validate({ body: checkInSchema }),
  attendanceController.checkIn
);

// Crucial for phone background service: checks if employee is still On Duty after app exit/reboot
router.get(
  "/active-session",
  requireRole(Role.employee),
  attendanceController.activeSession
);

router.post(
  "/check-out",
  requireRole(Role.employee),
  blockVpn("check-out"),
  validate({ body: checkOutSchema }),
  attendanceController.checkOut
);

router.get(
  "/",
  requireRole(Role.admin, Role.manager),
  attendanceController.list
);

router.get(
  "/my",
  requireRole(Role.employee),
  attendanceController.myHistory
);

export const attendanceRoutes = router;
