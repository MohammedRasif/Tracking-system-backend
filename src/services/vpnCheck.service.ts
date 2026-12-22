import { Request } from "express";
import config from "../config/index.js";

export interface IpSecurityResult {
  ip: string;
  isPrivate: boolean;
  isBlocked: boolean;
  isVpn: boolean;
  isProxy: boolean;
  isTor: boolean;
  isDatacenter: boolean;
  reason?: string;
  countryCode?: string;
  city?: string;
  isp?: string;
  lat?: number;
  lng?: number;
}

interface CacheEntry {
  result: IpSecurityResult;
  expiresAt: number;
}

const IP_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes per IP
const ipCache = new Map<string, CacheEntry>();

const SUSPICIOUS_ORG_KEYWORDS = [
  "nordvpn",
  "expressvpn",
  "protonvpn",
  "proton ag",
  "surfshark",
  "mullvad",
  "cyberghost",
  "windscribe",
  "tunnelbear",
  "private internet access",
  "pia ",
  "ipvanish",
  "hotspot shield",
  "vyprvpn",
  "hide.me",
  "psiphon",
  "hola vpn",
  "supervpn",
  "turbo vpn",
  "1.1.1.1",
  "cloudflare warp",
  "m247",
  "datacamp",
  "digitalocean",
  "hetzner",
  "vultr",
  "linode",
  "akamai connected cloud",
  "choopa",
  "ovh",
  "leaseweb",
  "amazon.com",
  "amazon data services",
  "google cloud",
  "microsoft azure",
  "oracle cloud",
  "contabo",
  "scaleway",
];

export function extractClientIp(req: Request): string {
  const vercelIp = req.headers["x-vercel-forwarded-for"];
  const forwarded = req.headers["x-forwarded-for"];
  const realIp = req.headers["x-real-ip"];

  const pickFirst = (val?: string | string[]): string | undefined => {
    if (!val) return undefined;
    const raw = Array.isArray(val) ? val[0] : val;
    return raw?.split(",")[0]?.trim();
  };

  const ip =
    pickFirst(vercelIp) ||
    pickFirst(forwarded) ||
    pickFirst(realIp) ||
    req.ip ||
    req.socket?.remoteAddress ||
    "";

  return ip.replace(/^::ffff:/, "").trim();
}

export function isPrivateOrLocalIp(ip: string): boolean {
  if (!ip) return true;
  if (ip === "::1" || ip === "127.0.0.1" || ip === "localhost") return true;
  if (ip.startsWith("10.") || ip.startsWith("192.168.")) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) return true;
  if (ip.startsWith("fc") || ip.startsWith("fd") || ip.startsWith("fe80:")) {
    return true;
  }
  return false;
}

function matchesSuspiciousProvider(text?: string): string | null {
  if (!text) return null;
  const lower = text.toLowerCase();
  for (const kw of SUSPICIOUS_ORG_KEYWORDS) {
    if (lower.includes(kw)) return kw;
  }
  return null;
}

async function queryIpApiIs(ip: string): Promise<IpSecurityResult | null> {
  const res = await fetch(
    `https://api.ipapi.is/?q=${encodeURIComponent(ip)}`,
    {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(4000),
    }
  );
  if (!res.ok) return null;

  const data = (await res.json()) as {
    is_vpn?: boolean;
    is_proxy?: boolean;
    is_tor?: boolean;
    is_datacenter?: boolean;
    is_mobile?: boolean;
    vpn?: { service?: string };
    company?: { name?: string; type?: string };
    asn?: { org?: string; type?: string };
    location?: {
      country_code?: string;
      city?: string;
      latitude?: number;
      longitude?: number;
    };
  };

  const isp = data.company?.name || data.asn?.org || "";
  const matchedKw = matchesSuspiciousProvider(
    `${isp} ${data.asn?.org || ""} ${data.vpn?.service || ""}`
  );

  const isVpn = Boolean(data.is_vpn || data.vpn?.service || matchedKw);
  const isProxy = Boolean(data.is_proxy);
  const isTor = Boolean(data.is_tor);
  // Don't false-flag legitimate mobile carriers as datacenters
  const isDatacenter = Boolean(
    data.is_datacenter && !data.is_mobile && data.company?.type !== "isp"
  );

  const countryCode = data.location?.country_code?.toUpperCase();
  const countryBlocked =
    config.security.allowedCountries.length > 0 &&
    countryCode &&
    !config.security.allowedCountries.includes(countryCode);

  let reason: string | undefined;
  if (isTor) reason = "Tor anonymizer network detected";
  else if (isVpn)
    reason = `VPN detected (${data.vpn?.service || isp || "VPN provider"})`;
  else if (isProxy) reason = `Proxy network detected (${isp || "Proxy"})`;
  else if (isDatacenter)
    reason = `Datacenter/Cloud VPN IP detected (${isp || "Hosting"})`;
  else if (countryBlocked)
    reason = `Access from country ${countryCode} is not allowed`;

  return {
    ip,
    isPrivate: false,
    isBlocked: Boolean(reason),
    isVpn,
    isProxy,
    isTor,
    isDatacenter,
    reason,
    countryCode,
    city: data.location?.city,
    isp,
    lat: data.location?.latitude,
    lng: data.location?.longitude,
  };
}

async function queryIpWhoIs(ip: string): Promise<IpSecurityResult | null> {
  const res = await fetch(`https://ipwho.is/${encodeURIComponent(ip)}`, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) return null;

  const data = (await res.json()) as {
    success?: boolean;
    country_code?: string;
    city?: string;
    latitude?: number;
    longitude?: number;
    connection?: { isp?: string; org?: string };
  };
  if (!data.success) return null;

  const isp = data.connection?.isp || data.connection?.org || "";
  const matchedKw = matchesSuspiciousProvider(
    `${data.connection?.isp || ""} ${data.connection?.org || ""}`
  );

  const countryCode = data.country_code?.toUpperCase();
  const countryBlocked =
    config.security.allowedCountries.length > 0 &&
    countryCode &&
    !config.security.allowedCountries.includes(countryCode);

  let reason: string | undefined;
  if (matchedKw) reason = `VPN/Datacenter provider detected (${isp})`;
  else if (countryBlocked)
    reason = `Access from country ${countryCode} is not allowed`;

  return {
    ip,
    isPrivate: false,
    isBlocked: Boolean(reason),
    isVpn: Boolean(matchedKw),
    isProxy: false,
    isTor: false,
    isDatacenter: Boolean(matchedKw),
    reason,
    countryCode,
    city: data.city,
    isp,
    lat: data.latitude,
    lng: data.longitude,
  };
}

export async function checkIpSecurity(ip: string): Promise<IpSecurityResult> {
  if (!config.security.blockVpnEnabled || isPrivateOrLocalIp(ip)) {
    return {
      ip,
      isPrivate: true,
      isBlocked: false,
      isVpn: false,
      isProxy: false,
      isTor: false,
      isDatacenter: false,
    };
  }

  const cached = ipCache.get(ip);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.result;
  }

  let result: IpSecurityResult | null = null;
  try {
    result = await queryIpApiIs(ip);
  } catch {
    result = null;
  }

  if (!result) {
    try {
      result = await queryIpWhoIs(ip);
    } catch {
      result = null;
    }
  }

  if (!result) {
    // Fail-open if both external lookup providers time out so real field workers aren't locked out
    return {
      ip,
      isPrivate: false,
      isBlocked: false,
      isVpn: false,
      isProxy: false,
      isTor: false,
      isDatacenter: false,
    };
  }

  // Keep cache bounded cleanly
  if (ipCache.size > 1000) {
    ipCache.clear();
  }
  ipCache.set(ip, {
    result,
    expiresAt: Date.now() + IP_CACHE_TTL_MS,
  });

  return result;
}
