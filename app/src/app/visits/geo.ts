// Location helpers. Location is read only at check-in and check-out, never in the background.

export interface GeoPoint {
  lat: number;
  lng: number;
  /** Radius in metres the phone is confident about. */
  accuracy: number | null;
}

export type GeoResult = { point: GeoPoint } | { error: string };

/** One location fix from the phone's GPS. Works in the browser and inside the Android app. */
export function currentPosition(timeoutMs = 15000): Promise<GeoResult> {
  if (!('geolocation' in navigator)) return Promise.resolve({ error: 'This device cannot share its location.' });
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (p) =>
        resolve({
          point: {
            lat: Number(p.coords.latitude.toFixed(6)),
            lng: Number(p.coords.longitude.toFixed(6)),
            accuracy: Math.round(p.coords.accuracy),
          },
        }),
      (e) =>
        resolve({
          error:
            e.code === e.PERMISSION_DENIED
              ? 'Location permission is off. Allow it in your phone settings.'
              : 'Could not get your location. Move to open sky and try again.',
        }),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 30000 },
    );
  });
}

/** Straight-line distance in metres between two points (haversine). */
export function distanceMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371000;
  const rad = (d: number): number => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

export function formatDistance(m: number): string {
  if (m < 1000) return `${Math.max(1, Math.round(m / 10) * 10)} m`;
  return `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`;
}

/** Check-ins further than this from the shop's saved pin are flagged for the manager. */
export const FAR_FROM_SHOP_M = 300;

/**
 * A Google Maps link that draws the day's route through the check-in points, in order.
 * Maps links allow at most 9 stops between start and end, so longer days show the first ones.
 */
export function routeUrl(points: { lat: number; lng: number }[]): string | null {
  if (!points.length) return null;
  const fmt = (p: { lat: number; lng: number }): string => `${p.lat},${p.lng}`;
  const first = points[0] as { lat: number; lng: number };
  if (points.length === 1) return `https://www.google.com/maps/search/?api=1&query=${fmt(first)}`;
  const last = points[points.length - 1] as { lat: number; lng: number };
  const middle = points.slice(1, -1).slice(0, 9).map(fmt);
  const waypoints = middle.length ? `&waypoints=${encodeURIComponent(middle.join('|'))}` : '';
  return `https://www.google.com/maps/dir/?api=1&origin=${fmt(first)}&destination=${fmt(last)}${waypoints}&travelmode=driving`;
}
