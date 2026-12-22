import bcrypt from "bcryptjs";
import httpStatus from "http-status";
import { JwtPayload, SignOptions } from "jsonwebtoken";
import config from "../../config/index.js";
import { prisma } from "../../lib/prisma.js";
import { sendPasswordResetOtpEmail } from "../../services/email.service.js";
import { AppError } from "../../utils/appError.js";
import {
  generateNumericOtp,
  sha256,
  timingSafeHashEqual,
} from "../../utils/crypto.js";
import { jwtUtils } from "../../utils/jwt.js";

const OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
const OTP_MAX_ATTEMPTS = 5;
const RESET_TOKEN_TTL_MS = 10 * 60 * 1000; // 10 minutes

const safeUserSelect = {
  id: true,
  employeeId: true,
  name: true,
  email: true,
  role: true,
  designation: true,
  department: true,
  team: true,
  phone: true,
  status: true,
} as const;

export const authService = {
  async login(email: string, password: string) {
    const normalizedEmail = email.trim().toLowerCase();

    const user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
    });

    if (!user || !user.isActive) {
      throw new AppError(httpStatus.UNAUTHORIZED, "Invalid email or password.");
    }

    const isPasswordValid = await bcrypt.compare(password, user.passwordHash);
    if (!isPasswordValid) {
      throw new AppError(httpStatus.UNAUTHORIZED, "Invalid email or password.");
    }

    const jwtPayload = {
      id: user.id,
      employeeId: user.employeeId,
      email: user.email,
      role: user.role,
      team: user.team,
    };

    const accessToken = jwtUtils.createToken(
      jwtPayload,
      config.jwt.accessSecret,
      { expiresIn: config.jwt.accessExpiresIn } as SignOptions
    );

    const refreshToken = jwtUtils.createToken(
      { id: user.id, type: "refresh" },
      config.jwt.refreshSecret,
      { expiresIn: config.jwt.refreshExpiresIn } as SignOptions
    );

    await prisma.user.update({
      where: { id: user.id },
      data: { refreshTokenHash: sha256(refreshToken) },
    });

    return {
      accessToken,
      refreshToken,
      user: {
        id: user.id,
        employeeId: user.employeeId,
        name: user.name,
        email: user.email,
        role: user.role,
        designation: user.designation,
        department: user.department,
        team: user.team,
        phone: user.phone,
      },
    };
  },

  async refresh(refreshToken: string) {
    if (!refreshToken) {
      throw new AppError(httpStatus.UNAUTHORIZED, "Refresh token is required.");
    }

    const verified = jwtUtils.verifiedToken(
      refreshToken,
      config.jwt.refreshSecret
    );
    if (!verified.success || !verified.data) {
      throw new AppError(
        httpStatus.UNAUTHORIZED,
        "Invalid or expired refresh token."
      );
    }

    const { id } = verified.data as JwtPayload;
    const user = await prisma.user.findUnique({ where: { id } });

    if (!user || !user.isActive || !user.refreshTokenHash) {
      throw new AppError(
        httpStatus.UNAUTHORIZED,
        "Session has been revoked. Please log in again."
      );
    }

    const incomingHash = sha256(refreshToken);
    if (!timingSafeHashEqual(incomingHash, user.refreshTokenHash)) {
      throw new AppError(
        httpStatus.UNAUTHORIZED,
        "Refresh token mismatch. Please log in again."
      );
    }

    const accessToken = jwtUtils.createToken(
      {
        id: user.id,
        employeeId: user.employeeId,
        email: user.email,
        role: user.role,
        team: user.team,
      },
      config.jwt.accessSecret,
      { expiresIn: config.jwt.accessExpiresIn } as SignOptions
    );

    return { accessToken };
  },

  async logout(userId: string) {
    await prisma.user.update({
      where: { id: userId },
      data: { refreshTokenHash: null },
    });
  },

  async getMe(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: safeUserSelect,
    });

    if (!user) {
      throw new AppError(httpStatus.NOT_FOUND, "User not found.");
    }
    return user;
  },

  async forgotPassword(email: string) {
    const normalizedEmail = email.trim().toLowerCase();
    const user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true, name: true, email: true, isActive: true },
    });

    // Always return same safe response to prevent email enumeration
    if (!user || !user.isActive) {
      return {
        message: "6-digit verification OTP sent to your email.",
      };
    }

    // Clean up expired OTP records automatically to keep Neon DB lean
    await prisma.passwordOtp.deleteMany({
      where: {
        expiresAt: { lt: new Date() },
        OR: [
          { resetTokenExpiresAt: null },
          { resetTokenExpiresAt: { lt: new Date() } },
        ],
      },
    });

    // Invalidate previous active OTPs for this email
    await prisma.passwordOtp.updateMany({
      where: { email: normalizedEmail, used: false },
      data: { used: true },
    });

    const otp = generateNumericOtp();
    const otpHash = sha256(otp);
    const expiresAt = new Date(Date.now() + OTP_TTL_MS);

    await prisma.passwordOtp.create({
      data: {
        email: normalizedEmail,
        otpHash,
        expiresAt,
        attempts: 0,
        used: false,
      },
    });

    await sendPasswordResetOtpEmail(user.email, otp, user.name);

    return {
      message: "6-digit verification OTP sent to your email.",
    };
  },

  async verifyOtp(email: string, otp: string) {
    const normalizedEmail = email.trim().toLowerCase();

    const otpRecord = await prisma.passwordOtp.findFirst({
      where: {
        email: normalizedEmail,
        used: false,
      },
      orderBy: { createdAt: "desc" },
    });

    if (!otpRecord) {
      throw new AppError(
        httpStatus.BAD_REQUEST,
        "Invalid or expired OTP. Please request a new one."
      );
    }

    if (otpRecord.expiresAt.getTime() < Date.now()) {
      await prisma.passwordOtp.update({
        where: { id: otpRecord.id },
        data: { used: true },
      });
      throw new AppError(
        httpStatus.BAD_REQUEST,
        "OTP has expired. Please request a new 6-digit OTP."
      );
    }

    if (otpRecord.attempts >= OTP_MAX_ATTEMPTS) {
      await prisma.passwordOtp.update({
        where: { id: otpRecord.id },
        data: { used: true },
      });
      throw new AppError(
        httpStatus.TOO_MANY_REQUESTS,
        "Maximum OTP attempts exceeded. Please request a new OTP."
      );
    }

    const isMatch = timingSafeHashEqual(sha256(otp), otpRecord.otpHash);
    if (!isMatch) {
      const nextAttempts = otpRecord.attempts + 1;
      await prisma.passwordOtp.update({
        where: { id: otpRecord.id },
        data: {
          attempts: nextAttempts,
          ...(nextAttempts >= OTP_MAX_ATTEMPTS ? { used: true } : {}),
        },
      });
      throw new AppError(
        httpStatus.BAD_REQUEST,
        `Invalid OTP. ${Math.max(0, OTP_MAX_ATTEMPTS - nextAttempts)} attempt(s) remaining.`
      );
    }

    const resetToken = jwtUtils.createToken(
      { email: normalizedEmail, otpId: otpRecord.id, purpose: "password_reset" },
      config.jwt.resetSecret,
      { expiresIn: config.jwt.resetExpiresIn } as SignOptions
    );

    await prisma.passwordOtp.update({
      where: { id: otpRecord.id },
      data: {
        used: true,
        resetTokenHash: sha256(resetToken),
        resetTokenExpiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MS),
      },
    });

    return {
      verified: true,
      resetToken,
    };
  },

  async resetPassword(email: string, resetToken: string, newPassword: string) {
    const normalizedEmail = email.trim().toLowerCase();

    const verified = jwtUtils.verifiedToken(resetToken, config.jwt.resetSecret);
    if (!verified.success || !verified.data) {
      throw new AppError(
        httpStatus.BAD_REQUEST,
        "Invalid or expired reset token."
      );
    }

    const payload = verified.data as JwtPayload;
    if (
      payload.purpose !== "password_reset" ||
      payload.email !== normalizedEmail ||
      typeof payload.otpId !== "string"
    ) {
      throw new AppError(httpStatus.BAD_REQUEST, "Invalid reset token.");
    }

    const otpRecord = await prisma.passwordOtp.findUnique({
      where: { id: payload.otpId },
    });

    if (
      !otpRecord ||
      otpRecord.email !== normalizedEmail ||
      !otpRecord.resetTokenHash ||
      !otpRecord.resetTokenExpiresAt ||
      otpRecord.resetTokenExpiresAt.getTime() < Date.now()
    ) {
      throw new AppError(
        httpStatus.BAD_REQUEST,
        "Reset token has expired or already been used."
      );
    }

    if (!timingSafeHashEqual(sha256(resetToken), otpRecord.resetTokenHash)) {
      throw new AppError(httpStatus.BAD_REQUEST, "Invalid reset token.");
    }

    const passwordHash = await bcrypt.hash(newPassword, config.bcryptSaltRounds);

    await prisma.$transaction([
      prisma.user.update({
        where: { email: normalizedEmail },
        data: {
          passwordHash,
          refreshTokenHash: null, // Revoke all old refresh tokens
        },
      }),
      prisma.passwordOtp.update({
        where: { id: otpRecord.id },
        data: {
          resetTokenHash: null,
          resetTokenExpiresAt: null,
        },
      }),
    ]);

    return {
      message: "Password updated successfully. Please sign in.",
    };
  },
};
