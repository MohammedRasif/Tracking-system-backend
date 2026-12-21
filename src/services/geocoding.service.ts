import config from "../config/index.js";
import { prisma } from "../lib/prisma.js";

function makeCoordKey(lat: number, lng: number): string {
  // 4 decimal places ~= 11 meters grid for high cache hit ratio
  return `${lat.toFixed(4)},${lng.toFixed(4)}`;
}

function hasValidGoogleMapsKey(): boolean {
  const key = config.googleMaps.serverKey.trim();
  if (!key) return false;
  if (key.includes("your_geocoding") || key.includes("server_key")) return false;
  return true;
}

async function geocodeWithGoogle(
  lat: number,
  lng: number
): Promise<string | null> {
  const url = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&key=${encodeURIComponent(
    config.googleMaps.serverKey.trim()
  )}`;

  const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
  if (!response.ok) return null;

  const data = (await response.json()) as {
    status?: string;
    results?: Array<{ formatted_address?: string }>;
  };

  if (data.status === "OK" && data.results?.[0]?.formatted_address) {
    return data.results[0].formatted_address;
  }
  return null;
}

async function geocodeWithOpenStreetMap(
  lat: number,
  lng: number
): Promise<string | null> {
  const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&accept-language=en&lat=${lat}&lon=${lng}`;
  const response = await fetch(url, {
    headers: {
      "User-Agent": "FieldTrack-Backend/1.0 (field-tracking-geocoder)",
      "Accept-Language": "en",
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(5000),
  });

  if (!response.ok) return null;

  const data = (await response.json()) as {
    display_name?: string;
    address?: {
      road?: string;
      neighbourhood?: string;
      suburb?: string;
      city?: string;
      town?: string;
      village?: string;
      state?: string;
    };
  };

  if (data.address) {
    const parts = [
      data.address.road,
      data.address.neighbourhood || data.address.suburb,
      data.address.city || data.address.town || data.address.village || data.address.state,
    ].filter(Boolean);

    if (parts.length > 0) {
      return parts.join(", ");
    }
  }

  return data.display_name || null;
}

export async function reverseGeocode(
  lat: number,
  lng: number
): Promise<string> {
  const coordKey = makeCoordKey(lat, lng);

  // 1. Check PostgreSQL coordinate cache first
  try {
    const cached = await prisma.geocodeCache.findUnique({
      where: { coordKey },
    });
    if (cached?.address) {
      return cached.address;
    }
  } catch {
    // Non-fatal: proceed to live lookup
  }

  // 2. Try Google Geocoding API if configured, else free OpenStreetMap Nominatim
  let resolved: string | null = null;

  try {
    if (hasValidGoogleMapsKey()) {
      resolved = await geocodeWithGoogle(lat, lng);
    }
    if (!resolved) {
      resolved = await geocodeWithOpenStreetMap(lat, lng);
    }
  } catch {
    resolved = null;
  }

  const finalAddress = resolved || `${lat.toFixed(5)}, ${lng.toFixed(5)}`;

  // 3. Persist successful human-readable address into geocode_cache
  if (resolved) {
    prisma.geocodeCache
      .upsert({
        where: { coordKey },
        update: { address: resolved, lat, lng },
        create: { coordKey, lat, lng, address: resolved },
      })
      .catch(() => {
        // Ignore duplicate race writes
      });
  }

  return finalAddress;
}
