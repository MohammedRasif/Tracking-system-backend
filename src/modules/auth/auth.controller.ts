import { Request, Response } from "express";
import httpStatus from "http-status";
import config from "../../config/index.js";
import { catchAsync } from "../../utils/catchAsync.js";
import { authService } from "./auth.service.js";

const REFRESH_COOKIE_MAX_AGE = 7 * 24 * 60 * 60 * 1000; // 7 days

function getRefreshCookieOptions() {
  return {
    httpOnly: true,
    secure: config.isProduction,
    // Cross-site (.vercel.app frontend -> .vercel.app backend) requires SameSite=None + Secure over HTTPS
    sameSite: (config.isProduction ? "none" : "lax") as "none" | "lax",
  };
}

export const authController = {
  login: catchAsync(async (req: Request, res: Response) => {
    const { email, password } = req.body;
    const result = await authService.login(email, password);

    res.cookie("refreshToken", result.refreshToken, {
      ...getRefreshCookieOptions(),
      maxAge: REFRESH_COOKIE_MAX_AGE,
    });

    // Native mobile APK background workers cannot always share WebView HttpOnly cookies
    const isNativeMobile =
      req.headers["x-client-platform"] === "mobile" ||
      req.headers["x-client-platform"] === "capacitor";

    res.status(httpStatus.OK).json({
      success: true,
      accessToken: result.accessToken,
      ...(isNativeMobile ? { refreshToken: result.refreshToken } : {}),
      user: result.user,
    });
  }),

  refresh: catchAsync(async (req: Request, res: Response) => {
    const cookieToken = req.cookies?.refreshToken as string | undefined;
    const headerToken = req.headers["x-refresh-token"] as string | undefined;
    const bodyToken =
      typeof req.body?.refreshToken === "string"
        ? req.body.refreshToken
        : undefined;

    const result = await authService.refresh(
      cookieToken || headerToken || bodyToken || ""
    );

    res.status(httpStatus.OK).json({
      success: true,
      accessToken: result.accessToken,
    });
  }),

  logout: catchAsync(async (req: Request, res: Response) => {
    if (req.user?.id) {
      await authService.logout(req.user.id);
    }

    res.clearCookie("refreshToken", getRefreshCookieOptions());

    res.status(httpStatus.OK).json({
      success: true,
    });
  }),

  me: catchAsync(async (req: Request, res: Response) => {
    const user = await authService.getMe(req.user!.id);
    res.status(httpStatus.OK).json({
      success: true,
      user,
    });
  }),

  forgotPassword: catchAsync(async (req: Request, res: Response) => {
    const result = await authService.forgotPassword(req.body.email);
    res.status(httpStatus.OK).json({
      success: true,
      message: result.message,
    });
  }),

  verifyOtp: catchAsync(async (req: Request, res: Response) => {
    const result = await authService.verifyOtp(req.body.email, req.body.otp);
    res.status(httpStatus.OK).json({
      success: true,
      verified: result.verified,
      resetToken: result.resetToken,
    });
  }),

  resetPassword: catchAsync(async (req: Request, res: Response) => {
    const result = await authService.resetPassword(
      req.body.email,
      req.body.resetToken,
      req.body.newPassword
    );
    res.status(httpStatus.OK).json({
      success: true,
      message: result.message,
    });
  }),
};
