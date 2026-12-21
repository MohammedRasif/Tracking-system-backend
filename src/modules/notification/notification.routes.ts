import { Request, Response, Router } from "express";
import httpStatus from "http-status";
import { Role } from "../../../generated/prisma/enums.js";
import { prisma } from "../../lib/prisma.js";
import { requireRole } from "../../middlewares/auth.js";
import { catchAsync } from "../../utils/catchAsync.js";

const router = Router();

router.get(
  "/",
  requireRole(Role.admin, Role.manager, Role.employee),
  catchAsync(async (req: Request, res: Response) => {
    const user = req.user!;

    const where =
      user.role === Role.admin
        ? { roleScope: { has: Role.admin } }
        : user.role === Role.manager
        ? {
            roleScope: { has: Role.manager },
            OR: [{ team: user.team }, { team: null }],
          }
        : {
            OR: [
              { userId: user.id },
              {
                roleScope: { has: Role.employee },
                OR: [{ team: user.team }, { team: null }],
              },
            ],
          };

    const items = await prisma.notification.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 50,
    });

    res.status(httpStatus.OK).json({
      success: true,
      data: items.map((item) => ({
        id: item.id,
        title: item.title,
        message: item.message,
        type: item.type,
        time: item.createdAt.toISOString(),
        read: item.readBy.includes(user.id),
      })),
    });
  })
);

router.patch(
  "/read-all",
  requireRole(Role.admin, Role.manager, Role.employee),
  catchAsync(async (req: Request, res: Response) => {
    const user = req.user!;
    const unread = await prisma.notification.findMany({
      where: {
        NOT: { readBy: { has: user.id } },
      },
      select: { id: true },
      take: 200,
    });

    await Promise.all(
      unread.map((item) =>
        prisma.notification.update({
          where: { id: item.id },
          data: { readBy: { push: user.id } },
        })
      )
    );

    res.status(httpStatus.OK).json({ success: true });
  })
);

router.patch(
  "/:id/read",
  requireRole(Role.admin, Role.manager, Role.employee),
  catchAsync(async (req: Request, res: Response) => {
    const userId = req.user!.id;
    const id = String(req.params.id || "");
    const existing = await prisma.notification.findUnique({ where: { id } });

    if (existing && !existing.readBy.includes(userId)) {
      await prisma.notification.update({
        where: { id },
        data: { readBy: { push: userId } },
      });
    }

    res.status(httpStatus.OK).json({ success: true });
  })
);

export const notificationRoutes = router;
