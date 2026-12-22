import { NextFunction, Request, Response } from "express";
import httpStatus from "http-status";
import { Role } from "../../generated/prisma/enums.js";
import { createNotification } from "../services/notification.service.js";
import {
  checkIpSecurity,
  extractClientIp,
  IpSecurityResult,
} from "../services/vpnCheck.service.js";
import { catchAsync } from "../utils/catchAsync.js";

declare global {
  namespace Express {
    interface Request {
      ipSecurity?: IpSecurityResult;
    }
  }
}

export const blockVpn = (actionLabel: string = "access") => {
  return catchAsync(async (req: Request, res: Response, next: NextFunction) => {
    const clientIp = extractClientIp(req);
    const security = await checkIpSecurity(clientIp);
    req.ipSecurity = security;

    if (security.isBlocked) {
      // Alert Admin & Team Manager in real time when an authenticated employee attempts VPN usage
      if (req.user) {
        createNotification({
          title: "VPN / Proxy Blocked",
          message: `${req.user.name} (${req.user.employeeId}) attempted ${actionLabel} using a blocked VPN/Proxy (${security.reason || "VPN"}, IP: ${security.ip}).`,
          type: "security_alert",
          roleScope: [Role.admin, Role.manager],
          team: req.user.team,
        }).catch(() => {
          // Non-fatal alert error
        });
      }

      res.status(httpStatus.FORBIDDEN).json({
        success: false,
        code: "VPN_DETECTED",
        message:
          "VPN, Proxy, or Datacenter network detected. Please turn off your VPN to use FieldTrack.",
        details: {
          reason: security.reason,
          country: security.countryCode || null,
        },
      });
      return;
    }

    next();
  });
};
