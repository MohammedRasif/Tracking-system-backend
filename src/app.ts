import cookieParser from "cookie-parser";
import cors from "cors";
import express, { Application, NextFunction, Request, Response } from "express";
import helmet from "helmet";
import httpStatus from "http-status";
import config, { isOriginAllowed } from "./config/index.js";
import { checkDatabaseHealth } from "./lib/prisma.js";
import { attendanceRoutes } from "./modules/attendance/attendance.routes.js";
import { authRoutes } from "./modules/auth/auth.routes.js";
import { dashboardRoutes } from "./modules/dashboard/dashboard.routes.js";
import { fieldVisitRoutes } from "./modules/field-visit/field-visit.routes.js";
import { locationRoutes } from "./modules/location/location.routes.js";
import { notificationRoutes } from "./modules/notification/notification.routes.js";
import { settingsRoutes } from "./modules/settings/settings.routes.js";
import { AppError } from "./utils/appError.js";

const app: Application = express();

// Trust reverse proxy headers when behind Render/Railway/Cloudflare/Nginx
app.set("trust proxy", 1);

const helmetFactory =
  typeof helmet === "function"
    ? (helmet as unknown as () => express.RequestHandler)
    : (helmet as unknown as { default: () => express.RequestHandler }).default;

app.use(helmetFactory());

app.use(
  cors({
    origin: (origin, callback) => {
      if (isOriginAllowed(origin)) {
        callback(null, true);
      } else {
        callback(new AppError(httpStatus.FORBIDDEN, "CORS origin not allowed"));
      }
    },
    credentials: true,
  })
);

app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

app.get("/", (_req: Request, res: Response) => {
  res.status(httpStatus.OK).json({
    success: true,
    service: "FieldTrack Backend API",
    version: "v1",
  });
});

app.get("/api/v1/health", async (_req: Request, res: Response) => {
  const db = await checkDatabaseHealth();
  const statusCode = db.connected
    ? httpStatus.OK
    : httpStatus.SERVICE_UNAVAILABLE;

  res.status(statusCode).json({
    success: db.connected,
    status: db.connected ? "ok" : "degraded",
    database: db.connected ? "connected" : "disconnected",
    ...(db.latencyMs !== undefined ? { latencyMs: db.latencyMs } : {}),
    ...(db.error && !config.isProduction ? { error: db.error } : {}),
    timestamp: new Date().toISOString(),
  });
});

// Core FieldTrack v1 REST Routes
app.use("/api/v1/auth", authRoutes);
app.use("/api/v1/dashboard", dashboardRoutes);
app.use("/api/v1/attendance", attendanceRoutes);
app.use("/api/v1/locations", locationRoutes);
app.use("/api/v1/field-visits", fieldVisitRoutes);
app.use("/api/v1/notifications", notificationRoutes);
app.use("/api/v1/settings", settingsRoutes);

// 404 handler
app.use((_req: Request, res: Response) => {
  res.status(httpStatus.NOT_FOUND).json({
    success: false,
    message: "API endpoint not found",
  });
});

// Global error handler
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      success: false,
      message: err.message,
      ...(err.details ? err.details : {}),
    });
    return;
  }

  console.error("Unhandled Error:", err);
  res.status(httpStatus.INTERNAL_SERVER_ERROR).json({
    success: false,
    message: config.isProduction ? "Internal server error" : err.message,
  });
});

export default app;
