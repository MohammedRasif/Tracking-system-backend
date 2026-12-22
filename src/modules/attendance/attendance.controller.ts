import { Request, Response } from "express";
import httpStatus from "http-status";
import { catchAsync } from "../../utils/catchAsync.js";
import { attendanceService } from "./attendance.service.js";

export const attendanceController = {
  checkIn: catchAsync(async (req: Request, res: Response) => {
    const result = await attendanceService.checkIn(
      req.user!,
      req.body,
      req.ipSecurity
    );
    res.status(httpStatus.OK).json({
      success: true,
      attendance: result.attendance,
      tracking: result.tracking,
    });
  }),

  activeSession: catchAsync(async (req: Request, res: Response) => {
    const result = await attendanceService.getActiveSession(req.user!);
    res.status(httpStatus.OK).json({
      success: true,
      ...result,
    });
  }),

  checkOut: catchAsync(async (req: Request, res: Response) => {
    const result = await attendanceService.checkOut(
      req.user!,
      req.body,
      req.ipSecurity
    );
    res.status(httpStatus.OK).json({
      success: true,
      attendance: result.attendance,
      tracking: result.tracking,
    });
  }),

  list: catchAsync(async (req: Request, res: Response) => {
    const search =
      typeof req.query.search === "string" ? req.query.search : undefined;
    const date =
      typeof req.query.date === "string" ? req.query.date : undefined;

    const data = await attendanceService.listAttendance(req.user!, {
      search,
      date,
    });

    res.status(httpStatus.OK).json({
      success: true,
      data,
    });
  }),

  myHistory: catchAsync(async (req: Request, res: Response) => {
    const rawLimit =
      typeof req.query.limit === "string" ? Number(req.query.limit) : 30;
    const limit = Number.isFinite(rawLimit) ? rawLimit : 30;

    const data = await attendanceService.getMyAttendance(req.user!, limit);
    res.status(httpStatus.OK).json({
      success: true,
      data,
    });
  }),
};
