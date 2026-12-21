import { NextFunction, Request, Response } from "express";
import httpStatus from "http-status";
import { JwtPayload } from "jsonwebtoken";
import { Role } from "../../generated/prisma/enums.js";
import config from "../config/index.js";
import { prisma } from "../lib/prisma.js";
import { catchAsync } from "../utils/catchAsync.js";
import { jwtUtils } from "../utils/jwt.js";

declare global {
  namespace Express {
    interface Request {
      user?: {
        id: string;
        employeeId: string;
        name: string;
        email: string;
        role: Role;
        team: string;
      };
    }
  }
}

export const requireRole = (...requiredRoles: Role[]) => {
  return catchAsync(async (req: Request, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : undefined;

    if (!token) {
      res.status(httpStatus.UNAUTHORIZED).json({
        success: false,
        message: "Authentication required. Missing Bearer access token.",
      });
      return;
    }

    const verified = jwtUtils.verifiedToken(token, config.jwt.accessSecret);
    if (!verified.success || !verified.data) {
      res.status(httpStatus.UNAUTHORIZED).json({
        success: false,
        message: "Invalid or expired access token.",
      });
      return;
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
      res.status(httpStatus.UNAUTHORIZED).json({
        success: false,
        message: "User account is inactive or no longer exists.",
      });
      return;
    }

    if (requiredRoles.length > 0 && !requiredRoles.includes(user.role)) {
      res.status(httpStatus.FORBIDDEN).json({
        success: false,
        message: "You do not have permission to access this resource.",
      });
      return;
    }

    req.user = {
      id: user.id,
      employeeId: user.employeeId,
      name: user.name,
      email: user.email,
      role: user.role,
      team: user.team,
    };

    next();
  });
};

export const auth = requireRole;
