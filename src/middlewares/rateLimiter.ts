import { Request } from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";

function ipEmailKey(req: Request): string {
  const ipKey = ipKeyGenerator(req.ip || "unknown");
  const email =
    typeof req.body?.email === "string"
      ? req.body.email.trim().toLowerCase()
      : "";
  return `${ipKey}:${email}`;
}

export const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many login attempts. Please try again after 15 minutes.",
  },
});

export const forgotPasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 3,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: ipEmailKey,
  message: {
    success: false,
    message: "Too many OTP requests. Please wait 15 minutes before retrying.",
  },
});

export const verifyOtpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: ipEmailKey,
  message: {
    success: false,
    message: "Too many OTP verification attempts. Please request a new OTP later.",
  },
});

export const locationPingLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 240,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: Request) => {
    if (req.user?.id) {
      return `user:${req.user.id}`;
    }
    return ipKeyGenerator(req.ip || "unknown");
  },
  message: {
    success: false,
    message: "Too many GPS location pings from this device.",
  },
});
