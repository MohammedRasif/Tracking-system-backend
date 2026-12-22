import { Router } from "express";
import { requireRole } from "../../middlewares/auth.js";
import { blockVpn } from "../../middlewares/blockVpn.js";
import {
  forgotPasswordLimiter,
  loginLimiter,
  verifyOtpLimiter,
} from "../../middlewares/rateLimiter.js";
import { validate } from "../../middlewares/validate.js";
import { authController } from "./auth.controller.js";
import {
  forgotPasswordSchema,
  loginSchema,
  resetPasswordSchema,
  verifyOtpSchema,
} from "./auth.validator.js";

const router = Router();

// Strictly NO /register route — accounts are pre-created in DB via seed or Admin entry
router.post(
  "/login",
  loginLimiter,
  blockVpn("login"),
  validate({ body: loginSchema }),
  authController.login
);
router.post("/refresh", authController.refresh);
router.post("/logout", requireRole(), authController.logout);
router.get("/me", requireRole(), authController.me);

router.post(
  "/forgot-password",
  forgotPasswordLimiter,
  validate({ body: forgotPasswordSchema }),
  authController.forgotPassword
);
router.post(
  "/verify-otp",
  verifyOtpLimiter,
  validate({ body: verifyOtpSchema }),
  authController.verifyOtp
);
router.post(
  "/reset-password",
  validate({ body: resetPasswordSchema }),
  authController.resetPassword
);

export const authRoutes = router;
