import dotenv from "dotenv";
import path from "path";

dotenv.config({ path: path.join(process.cwd(), ".env") });

function parseAllowedOrigins(raw?: string): string[] {
  const defaults = [
    "http://localhost:3000",
    "https://traking-system-frontend.vercel.app",
    "https://localhost",
    "capacitor://localhost",
    "ionic://localhost",
  ];

  if (!raw || !raw.trim()) {
    return defaults;
  }

  const configured = raw
    .split(",")
    .map((origin) => origin.trim().replace(/\/$/, ""))
    .filter(Boolean);

  return Array.from(
    new Set([
      ...configured,
      "https://traking-system-frontend.vercel.app",
      "https://localhost",
      "capacitor://localhost",
    ])
  );
}

const allowedOrigins = parseAllowedOrigins(process.env.FRONTEND_URL);

const config = {
  nodeEnv: process.env.NODE_ENV || "development",
  isProduction: process.env.NODE_ENV === "production",
  port: Number(process.env.PORT) || 5000,
  frontendUrl: allowedOrigins[0] || "http://localhost:3000",
  allowedOrigins,

  databaseUrl: process.env.DATABASE_URL || "",
  bcryptSaltRounds: Number(process.env.BCRYPT_SALT_ROUNDS) || 12,

  jwt: {
    accessSecret: process.env.JWT_ACCESS_SECRET || "",
    accessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || "15m",
    refreshSecret: process.env.JWT_REFRESH_SECRET || "",
    refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || "7d",
    resetSecret: process.env.JWT_RESET_SECRET || "",
    resetExpiresIn: process.env.JWT_RESET_EXPIRES_IN || "10m",
  },

  smtp: {
    host: process.env.SMTP_HOST || "",
    port: Number(process.env.SMTP_PORT) || 587,
    user: process.env.SMTP_USER || "",
    pass: process.env.SMTP_PASS || "",
    from: process.env.EMAIL_FROM || "FieldTrack Security <no-reply@fieldtrack.io>",
  },

  googleMaps: {
    serverKey: process.env.GOOGLE_MAPS_SERVER_KEY || "",
  },

  security: {
    blockVpnEnabled: process.env.BLOCK_VPN_ENABLED !== "false",
    allowedCountries: (process.env.ALLOWED_COUNTRIES || "")
      .split(",")
      .map((c) => c.trim().toUpperCase())
      .filter(Boolean),
    maxAllowedSpeedKmh: Number(process.env.MAX_ALLOWED_SPEED_KMH) || 180,
    maxIpGpsMismatchKm: Number(process.env.MAX_IP_GPS_MISMATCH_KM) || 1500,
  },
} as const;

export const assertDatabaseUrl = (): string => {
  const url = config.databaseUrl.trim();
  if (!url || url.includes("USER:PASSWORD@HOST")) {
    throw new Error(
      "DATABASE_URL is missing or still has placeholder values. Please set your real PostgreSQL connection URL in .env"
    );
  }
  return url;
};

export const isOriginAllowed = (origin?: string): boolean => {
  // Native mobile background HTTP services / server-to-server calls send no Origin header
  if (!origin) return true;
  const normalized = origin.replace(/\/$/, "");
  return config.allowedOrigins.includes(normalized);
};

export default config;
