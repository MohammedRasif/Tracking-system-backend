import { Request, Response } from "express";
import httpStatus from "http-status";
import { catchAsync } from "../../utils/catchAsync.js";
import { locationService } from "./location.service.js";

export const locationController = {
  ping: catchAsync(async (req: Request, res: Response) => {
    const result = await locationService.recordPing(
      req.user!,
      req.body,
      req.ipSecurity
    );

    if (!result.trackingActive) {
      // Tells the phone's background foreground-service to stop tracking immediately
      res.status(httpStatus.CONFLICT).json({
        success: false,
        trackingActive: false,
        message: "Employee is not on duty. Stop background GPS tracking.",
      });
      return;
    }

    res.status(httpStatus.OK).json({
      success: true,
      trackingActive: true,
      location: result.location,
    });
  }),

  batchSync: catchAsync(async (req: Request, res: Response) => {
    const result = await locationService.batchSync(
      req.user!,
      req.body.points,
      req.ipSecurity
    );
    res.status(httpStatus.OK).json({
      success: true,
      synced: result.synced,
      trackingActive: result.trackingActive,
    });
  }),

  live: catchAsync(async (req: Request, res: Response) => {
    const search =
      typeof req.query.search === "string" ? req.query.search : undefined;
    const data = await locationService.getLiveLocations(req.user!, search);
    res.status(httpStatus.OK).json({
      success: true,
      data,
    });
  }),

  history: catchAsync(async (req: Request, res: Response) => {
    const employeeId = String(req.params.employeeId || "");
    const date =
      typeof req.query.date === "string" ? req.query.date : undefined;
    const attendanceId =
      typeof req.query.attendanceId === "string"
        ? req.query.attendanceId
        : undefined;

    const result = await locationService.getHistory(
      req.user!,
      employeeId,
      date,
      attendanceId
    );
    res.status(httpStatus.OK).json({
      success: true,
      ...result,
    });
  }),
};
