import { Request, Response, Router } from "express";
import httpStatus from "http-status";
import { z } from "zod";
import { FieldVisitStatus, Role } from "../../../generated/prisma/enums.js";
import { prisma } from "../../lib/prisma.js";
import { requireRole } from "../../middlewares/auth.js";
import { validate } from "../../middlewares/validate.js";
import { AppError } from "../../utils/appError.js";
import { catchAsync } from "../../utils/catchAsync.js";

const statusLabel: Record<FieldVisitStatus, string> = {
  IN_PROGRESS: "In Progress",
  COMPLETED: "Completed",
};

const createVisitSchema = z.object({
  employeeName: z.string().trim().min(1).optional(),
  clientName: z.string().trim().min(1, "Client name is required"),
  purpose: z.string().trim().min(1, "Purpose is required"),
  address: z.string().trim().min(1, "Address is required"),
  coords: z.object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
  }),
  notes: z.string().trim().optional(),
});

function formatVisit(visit: {
  id: string;
  employeeId: string;
  employeeName: string;
  team: string;
  clientName: string;
  purpose: string;
  address: string;
  lat: number;
  lng: number;
  notes: string | null;
  checkInTime: Date;
  checkOutTime: Date | null;
  status: FieldVisitStatus;
}) {
  return {
    id: visit.id,
    employeeId: visit.employeeId,
    employeeName: visit.employeeName,
    team: visit.team,
    clientName: visit.clientName,
    purpose: visit.purpose,
    address: visit.address,
    coords: { lat: visit.lat, lng: visit.lng },
    notes: visit.notes || "",
    checkInTime: visit.checkInTime.toISOString(),
    checkOutTime: visit.checkOutTime?.toISOString() ?? null,
    status: statusLabel[visit.status],
  };
}

const router = Router();

router.get(
  "/",
  requireRole(Role.admin, Role.manager, Role.employee),
  catchAsync(async (req: Request, res: Response) => {
    const user = req.user!;
    const rawStatus =
      typeof req.query.status === "string" ? req.query.status.trim() : undefined;

    let statusFilter: FieldVisitStatus | undefined;
    if (rawStatus) {
      const lowered = rawStatus.toLowerCase();
      if (lowered === "in progress" || lowered === "in_progress") {
        statusFilter = FieldVisitStatus.IN_PROGRESS;
      } else if (lowered === "completed") {
        statusFilter = FieldVisitStatus.COMPLETED;
      }
    }

    const visits = await prisma.fieldVisit.findMany({
      where: {
        ...(statusFilter ? { status: statusFilter } : {}),
        ...(user.role === Role.manager ? { team: user.team } : {}),
        ...(user.role === Role.employee ? { employeeId: user.id } : {}),
      },
      orderBy: { checkInTime: "desc" },
      take: 200,
    });

    res.status(httpStatus.OK).json({
      success: true,
      data: visits.map(formatVisit),
    });
  })
);

router.post(
  "/",
  requireRole(Role.admin, Role.manager, Role.employee),
  validate({ body: createVisitSchema }),
  catchAsync(async (req: Request, res: Response) => {
    const user = req.user!;
    const { employeeName, clientName, purpose, address, coords, notes } =
      req.body;

    const visit = await prisma.fieldVisit.create({
      data: {
        employeeId: user.id,
        employeeName: employeeName || user.name,
        team: user.team,
        clientName,
        purpose,
        address,
        lat: coords.lat,
        lng: coords.lng,
        notes: notes || null,
        status: FieldVisitStatus.IN_PROGRESS,
      },
    });

    res.status(httpStatus.CREATED).json({
      success: true,
      visit: formatVisit(visit),
    });
  })
);

router.patch(
  "/:id/complete",
  requireRole(Role.admin, Role.manager, Role.employee),
  catchAsync(async (req: Request, res: Response) => {
    const user = req.user!;
    const id = String(req.params.id || "");

    const existing = await prisma.fieldVisit.findUnique({ where: { id } });
    if (!existing) {
      throw new AppError(httpStatus.NOT_FOUND, "Field visit not found.");
    }

    if (user.role === Role.employee && existing.employeeId !== user.id) {
      throw new AppError(
        httpStatus.FORBIDDEN,
        "You can only complete your own field visits."
      );
    }

    if (user.role === Role.manager && existing.team !== user.team) {
      throw new AppError(
        httpStatus.FORBIDDEN,
        "Managers can only complete visits for their own team."
      );
    }

    const updated = await prisma.fieldVisit.update({
      where: { id },
      data: {
        status: FieldVisitStatus.COMPLETED,
        checkOutTime: new Date(),
      },
    });

    res.status(httpStatus.OK).json({
      success: true,
      visit: formatVisit(updated),
    });
  })
);

export const fieldVisitRoutes = router;
