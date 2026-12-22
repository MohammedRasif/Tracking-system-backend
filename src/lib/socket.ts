import http from "http";
import { JwtPayload } from "jsonwebtoken";
import { Server, Socket } from "socket.io";
import { Role } from "../../generated/prisma/enums.js";
import config, { isOriginAllowed } from "../config/index.js";
import { createNotification } from "../services/notification.service.js";
import { checkIpSecurity, IpSecurityResult } from "../services/vpnCheck.service.js";
import { prisma } from "./prisma.js";
import { jwtUtils } from "../utils/jwt.js";

export interface SocketUser {
  id: string;
  employeeId: string;
  name: string;
  email: string;
  role: Role;
  team: string;
}

export interface LocationBroadcastPayload {
  employeeId: string;
  userId: string;
  name: string;
  team: string;
  lat: number;
  lng: number;
  accuracy?: number | null;
  speed?: number | null;
  batteryLevel?: number | null;
  isBackground?: boolean;
  address: string;
  status: string;
  updatedAt: string;
}

export interface NotificationBroadcastPayload {
  id: string;
  title: string;
  message: string;
  type: string;
  time: string;
  read: boolean;
}

type LocationUpdateHandler = (
  user: SocketUser,
  payload: {
    lat: number;
    lng: number;
    accuracy?: number | null;
    speed?: number | null;
    batteryLevel?: number | null;
    isBackground?: boolean;
    isMockLocation?: boolean | null;
    label?: string | null;
    timestamp?: string;
  },
  ipSecurity?: IpSecurityResult
) => Promise<{ trackingActive: boolean }>;

let ioInstance: Server | null = null;
let onLocationUpdateHandler: LocationUpdateHandler | null = null;

export function registerSocketLocationHandler(
  handler: LocationUpdateHandler
): void {
  onLocationUpdateHandler = handler;
}

export function initSocketServer(httpServer: http.Server): Server {
  const io = new Server(httpServer, {
    cors: {
      origin: (origin, callback) => {
        if (isOriginAllowed(origin)) {
          callback(null, true);
        } else {
          callback(new Error("CORS origin rejected by Socket.IO"));
        }
      },
      credentials: true,
    },
    pingInterval: 25_000,
    pingTimeout: 20_000,
  });

  // Strict JWT Handshake Authentication Middleware
  io.use(async (socket: Socket, next) => {
    try {
      const authToken =
        typeof socket.handshake.auth?.token === "string"
          ? socket.handshake.auth.token
          : undefined;
      const headerToken = socket.handshake.headers.authorization?.startsWith(
        "Bearer "
      )
        ? socket.handshake.headers.authorization.slice(7).trim()
        : undefined;

      const token = authToken || headerToken;
      if (!token) {
        return next(new Error("Unauthorized: Missing access token"));
      }

      const verified = jwtUtils.verifiedToken(token, config.jwt.accessSecret);
      if (!verified.success || !verified.data) {
        return next(new Error("Unauthorized: Invalid or expired token"));
      }

      const { id } = verified.data as JwtPayload;
      const user = await prisma.user.findUnique({
        where: { id },
        select: {
          id: true,
          employeeId: true,
          name: true,
          email: true,
          role: true,
          team: true,
          isActive: true,
        },
      });

      if (!user || !user.isActive) {
        return next(new Error("Unauthorized: Account inactive"));
      }

      // Block VPN / Proxy connections on Socket.IO handshake
      const rawIp =
        (socket.handshake.headers["x-vercel-forwarded-for"] as string) ||
        (socket.handshake.headers["x-forwarded-for"] as string) ||
        socket.handshake.address ||
        "";
      const clientIp = rawIp.split(",")[0]?.replace(/^::ffff:/, "").trim() || "";
      const ipSecurity = await checkIpSecurity(clientIp);
      if (ipSecurity.isBlocked) {
        createNotification({
          title: "VPN Socket Connection Blocked",
          message: `${user.name} (${user.employeeId}) attempted real-time tracking via VPN/Proxy (${ipSecurity.reason || "VPN"}, IP: ${ipSecurity.ip}).`,
          type: "security_alert",
          roleScope: [Role.admin, Role.manager],
          team: user.team,
        }).catch(() => {});

        return next(
          new Error("VPN_DETECTED: Please turn off VPN to connect to FieldTrack")
        );
      }

      socket.data.ipSecurity = ipSecurity;
      socket.data.user = {
        id: user.id,
        employeeId: user.employeeId,
        name: user.name,
        email: user.email,
        role: user.role,
        team: user.team,
      } satisfies SocketUser;

      next();
    } catch {
      next(new Error("Unauthorized: Socket authentication failed"));
    }
  });

  io.on("connection", (socket: Socket) => {
    const user = socket.data.user as SocketUser;

    // Join role-scoped rooms
    socket.join(`user:${user.id}`);
    if (user.role === Role.admin) {
      socket.join("role:admin");
    } else if (user.role === Role.manager && user.team) {
      socket.join(`team:${user.team}`);
    }

    socket.on("employee:location_update", async (payload, ack) => {
      try {
        if (user.role !== Role.employee) {
          if (typeof ack === "function") {
            ack({ success: false, message: "Only employees can stream GPS pings" });
          }
          return;
        }

        if (
          typeof payload?.lat !== "number" ||
          typeof payload?.lng !== "number" ||
          Number.isNaN(payload.lat) ||
          Number.isNaN(payload.lng)
        ) {
          if (typeof ack === "function") {
            ack({ success: false, message: "Invalid lat/lng coordinates" });
          }
          return;
        }

        if (!onLocationUpdateHandler) return;

        const result = await onLocationUpdateHandler(
          user,
          payload,
          socket.data.ipSecurity as IpSecurityResult | undefined
        );
        if (!result.trackingActive) {
          socket.emit("tracking:stop", {
            reason: "NOT_ON_DUTY",
            message: "Employee has already checked out. Stop background tracking.",
          });
        }

        if (typeof ack === "function") {
          ack({ success: result.trackingActive, trackingActive: result.trackingActive });
        }
      } catch (error) {
        if (typeof ack === "function") {
          ack({
            success: false,
            message:
              error instanceof Error ? error.message : "Failed to save location",
          });
        }
      }
    });
  });

  ioInstance = io;
  return io;
}

export function getIO(): Server | null {
  return ioInstance;
}

export function broadcastLocationUpdate(
  team: string,
  payload: LocationBroadcastPayload
): void {
  if (!ioInstance) return;
  ioInstance.to("role:admin").emit("employee:location_broadcast", payload);
  if (team) {
    ioInstance.to(`team:${team}`).emit("employee:location_broadcast", payload);
  }
}

export function broadcastTrackingStatus(
  userId: string,
  team: string,
  payload: {
    employeeId: string;
    userId: string;
    trackingActive: boolean;
    status: string;
    timestamp: string;
  }
): void {
  if (!ioInstance) return;
  ioInstance.to("role:admin").emit("employee:tracking_status", payload);
  if (team) {
    ioInstance.to(`team:${team}`).emit("employee:tracking_status", payload);
  }
  ioInstance.to(`user:${userId}`).emit("employee:tracking_status", payload);
  if (!payload.trackingActive) {
    ioInstance.to(`user:${userId}`).emit("tracking:stop", {
      reason: "CHECKED_OUT",
      message: "Check-out completed. Background GPS tracking stopped.",
    });
  }
}

export function broadcastNotification(
  roleScope: Role[],
  team: string | null,
  userId: string | null,
  payload: NotificationBroadcastPayload
): void {
  if (!ioInstance) return;
  if (roleScope.includes(Role.admin)) {
    ioInstance.to("role:admin").emit("notification:new", payload);
  }
  if (roleScope.includes(Role.manager) && team) {
    ioInstance.to(`team:${team}`).emit("notification:new", payload);
  }
  if (userId) {
    ioInstance.to(`user:${userId}`).emit("notification:new", payload);
  }
}
