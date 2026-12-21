import { Request, Response, Router } from "express";
import httpStatus from "http-status";
import { Role, UserStatus } from "../../../generated/prisma/enums.js";
import { prisma } from "../../lib/prisma.js";
import { requireRole } from "../../middlewares/auth.js";
import { getSystemSettings } from "../../services/settings.service.js";
import { catchAsync } from "../../utils/catchAsync.js";
import { formatDateInTimezone } from "../../utils/date.js";

const router = Router();

router.get(
  "/overview",
  requireRole(Role.admin, Role.manager),
  catchAsync(async (req: Request, res: Response) => {
    const user = req.user!;
    const settings = await getSystemSettings();
    const today = formatDateInTimezone(new Date(), settings.timezone);
    const teamFilter = user.role === Role.manager ? { team: user.team } : {};

    const [employees, todayAttendances, recentNotifications] =
      await Promise.all([
        prisma.user.findMany({
          where: {
            role: Role.employee,
            ...teamFilter,
          },
          select: {
            id: true,
            isActive: true,
            status: true,
          },
        }),
        prisma.attendance.findMany({
          where: {
            date: today,
            employee: {
              role: Role.employee,
              ...teamFilter,
            },
          },
          select: {
            employeeId: true,
            status: true,
          },
        }),
        prisma.notification.findMany({
          where:
            user.role === Role.admin
              ? { roleScope: { has: Role.admin } }
              : {
                  roleScope: { has: Role.manager },
                  OR: [{ team: user.team }, { team: null }],
                },
          orderBy: { createdAt: "desc" },
          take: 10,
        }),
      ]);

    const totalEmployees = employees.length;
    const activeEmployees = employees.filter((e) => e.isActive).length;
    const onDutyEmployees = employees.filter(
      (e) => e.isActive && e.status === UserStatus.on_duty
    ).length;
    const presentCount = todayAttendances.length;
    const absentCount = Math.max(0, activeEmployees - presentCount);

    // Build last 7 days weekly attendance stats
    const last7Dates: Array<{ date: string; day: string }> = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(Date.now() - i * 24 * 60 * 60 * 1000);
      const dateStr = formatDateInTimezone(d, settings.timezone);
      const dayLabel = new Intl.DateTimeFormat("en-US", {
        timeZone: settings.timezone,
        weekday: "short",
      }).format(d);
      last7Dates.push({ date: dateStr, day: dayLabel });
    }

    const weekRecords = await prisma.attendance.findMany({
      where: {
        date: { in: last7Dates.map((d) => d.date) },
        employee: {
          role: Role.employee,
          ...teamFilter,
        },
      },
      select: { date: true },
    });

    const countsByDate = new Map<string, number>();
    for (const r of weekRecords) {
      countsByDate.set(r.date, (countsByDate.get(r.date) || 0) + 1);
    }

    const weeklyAttendance = last7Dates.map(({ date, day }) => {
      const present = countsByDate.get(date) || 0;
      return {
        day,
        date,
        present,
        absent: Math.max(0, activeEmployees - present),
      };
    });

    res.status(httpStatus.OK).json({
      success: true,
      stats: {
        totalEmployees,
        activeEmployees,
        onDutyEmployees,
        presentCount,
        absentCount,
      },
      weeklyAttendance,
      recentNotifications: recentNotifications.map((item) => ({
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

export const dashboardRoutes = router;
