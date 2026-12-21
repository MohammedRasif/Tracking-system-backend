import nodemailer from "nodemailer";
import config from "../config/index.js";

function isSmtpConfigured(): boolean {
  const { host, user, pass } = config.smtp;
  if (!host || !user || !pass) return false;
  if (
    user.includes("your-email@") ||
    pass.includes("your_app_specific_password")
  ) {
    return false;
  }
  return true;
}

export async function sendPasswordResetOtpEmail(
  toEmail: string,
  otp: string,
  userName?: string
): Promise<void> {
  if (!isSmtpConfigured()) {
    if (config.isProduction) {
      throw new Error(
        "SMTP email service is not configured. Please set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS in .env"
      );
    }
    console.warn(
      `[DEV SMTP NOT CONFIGURED] Password reset OTP for ${toEmail}: ${otp} (valid 5 minutes)`
    );
    return;
  }

  const transporter = nodemailer.createTransport({
    host: config.smtp.host,
    port: config.smtp.port,
    secure: config.smtp.port === 465,
    auth: {
      user: config.smtp.user,
      pass: config.smtp.pass,
    },
  });

  const greeting = userName ? `Hi ${userName},` : "Hi,";

  await transporter.sendMail({
    from: config.smtp.from,
    to: toEmail,
    subject: "FieldTrack — Your 6-Digit Password Reset OTP",
    text: `${greeting}\n\nYour FieldTrack verification OTP is: ${otp}\n\nThis code expires in 5 minutes and allows at most 5 verification attempts.\nIf you did not request a password reset, please ignore this email.`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px; border: 1px solid #e5e7eb; border-radius: 8px;">
        <h2 style="margin-top: 0; color: #111827;">FieldTrack Password Recovery</h2>
        <p style="color: #374151;">${greeting}</p>
        <p style="color: #374151;">Use the 6-digit verification OTP below to reset your password:</p>
        <div style="font-size: 32px; font-weight: 700; letter-spacing: 6px; text-align: center; padding: 16px; background: #f3f4f6; border-radius: 6px; color: #111827; margin: 20px 0;">
          ${otp}
        </div>
        <p style="color: #6b7280; font-size: 13px;">
          This OTP expires in <strong>5 minutes</strong>. Do not share it with anyone.
        </p>
      </div>
    `,
  });
}
