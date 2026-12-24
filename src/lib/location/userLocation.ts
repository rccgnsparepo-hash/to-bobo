// Opt-in realtime user location helper for Profile badges & Nearby Live discovery.
// Stores the user's shared location locally (and syncs event updates across tabs/components).
import { useEffect, useState } from "react";

export interface SavedUserLocation {
  latitude: number;
  longitude: number;
  label: string;
  city?: string;
  country?: string;
  updatedAt: string;
  enabled: boolean;
}

export const LOCATION_EVENT = "flick:location-updated";
export const OPEN_NEARBY_EVENT = "flick:open-nearby";
const STORAGE_PREFIX = "flick:user_location:";

export function readUserLocation(userId?: string | null): SavedUserLocation | null {
  if (!userId || typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedUserLocation;
    if (!parsed || !parsed.enabled || typeof parsed.latitude !== "number" || typeof parsed.longitude !== "number") {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearUserLocation(userId?: string | null) {
  if (!userId || typeof window === "undefined") return;
  try {
    localStorage.removeItem(`${STORAGE_PREFIX}${userId}`);
  } catch {}
  window.dispatchEvent(new CustomEvent(LOCATION_EVENT, { detail: { userId, location: null } }));
}

export function saveUserLocation(userId: string, loc: SavedUserLocation) {
  try {
    localStorage.setItem(`${STORAGE_PREFIX}${userId}`, JSON.stringify(loc));
  } catch {}
  window.dispatchEvent(new CustomEvent(LOCATION_EVENT, { detail: { userId, location: loc } }));
}

async function reverseGeocode(lat: number, lng: number): Promise<{ label: string; city?: string; country?: string }> {
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
      lat,
    )}&lon=${encodeURIComponent(lng)}&zoom=12&addressdetails=1`;
    const res = await fetch(url, {
      headers: { Accept: "application/json" },
    });
    if (res.ok) {
      const data = (await res.json()) as {
        address?: {
          city?: string;
          town?: string;
          village?: string;
          suburb?: string;
          state?: string;
          country?: string;
        };
      };
      const a = data.address ?? {};
      const city = a.city || a.town || a.village || a.suburb || a.state;
      const country = a.country;
      const label = [city, country].filter(Boolean).join(", ");
      if (label) return { label, city, country };
    }
  } catch {}
  return { label: `${lat.toFixed(2)}°, ${lng.toFixed(2)}°` };
}

export function requestCurrentLocation(userId: string): Promise<SavedUserLocation> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      reject(new Error("Location is not supported on this device."));
      return;
    }

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const latitude = pos.coords.latitude;
        const longitude = pos.coords.longitude;
        const geo = await reverseGeocode(latitude, longitude);
        const saved: SavedUserLocation = {
          latitude,
          longitude,
          label: geo.label,
          city: geo.city,
          country: geo.country,
          updatedAt: new Date().toISOString(),
          enabled: true,
        };
        saveUserLocation(userId, saved);
        resolve(saved);
      },
      (err) => {
        reject(new Error(err.message || "Location permission was denied."));
      },
      { enableHighAccuracy: false, timeout: 12000, maximumAge: 180000 },
    );
  });
}

export function openNearbyDiscovery(category?: string) {
  window.dispatchEvent(new CustomEvent(OPEN_NEARBY_EVENT, { detail: { category } }));
}

export function useUserLocation(userId?: string | null) {
  const [location, setLocation] = useState<SavedUserLocation | null>(() => readUserLocation(userId));
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setLocation(readUserLocation(userId));
    if (!userId) return;

    const onUpdate = (e: Event) => {
      const detail = (e as CustomEvent<{ userId?: string; location?: SavedUserLocation | null }>).detail;
      if (detail?.userId === userId) {
        setLocation(detail.location ?? null);
      }
    };
    window.addEventListener(LOCATION_EVENT, onUpdate);
    return () => window.removeEventListener(LOCATION_EVENT, onUpdate);
  }, [userId]);

  const enableOrRefresh = async () => {
    if (!userId) throw new Error("Sign in to share your location.");
    setLoading(true);
    try {
      const loc = await requestCurrentLocation(userId);
      setLocation(loc);
      return loc;
    } finally {
      setLoading(false);
    }
  };

  const disable = () => {
    if (!userId) return;
    clearUserLocation(userId);
    setLocation(null);
  };

  return { location, loading, enableOrRefresh, disable };
}
