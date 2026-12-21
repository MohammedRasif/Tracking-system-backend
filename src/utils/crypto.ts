import crypto from "crypto";

export function sha256(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

export function generateNumericOtp(): string {
  // Cryptographically uniform 6-digit OTP: 100000..999999
  return crypto.randomInt(100000, 1000000).toString();
}

export function timingSafeHashEqual(hashA: string, hashB: string): boolean {
  const bufA = Buffer.from(hashA, "utf8");
  const bufB = Buffer.from(hashB, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}
