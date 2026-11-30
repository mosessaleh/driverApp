export type NavigationCoordinate = { lat: number; lon: number };

export type NavigationTarget =
  NavigationCoordinate | { address: string } | string | null | undefined;

export function isValidCoordinate(value: unknown): value is NavigationCoordinate {
  if (!value || typeof value !== 'object') return false;
  const { lat, lon } = value as { lat?: unknown; lon?: unknown };
  return (
    typeof lat === 'number' &&
    Number.isFinite(lat) &&
    typeof lon === 'number' &&
    Number.isFinite(lon)
  );
}

function encodeTarget(target: NavigationTarget): string | null {
  if (target == null) return null;

  if (typeof target === 'string') {
    const trimmed = target.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  if ('lat' in target && 'lon' in target) {
    return isValidCoordinate(target) ? `${target.lat},${target.lon}` : null;
  }

  if ('address' in target) {
    const trimmed = (target.address || '').trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  return null;
}

export type BuildNavigationUrlResult =
  { ok: true; url: string } | { ok: false; reason: 'missing_destination' };

export function buildGoogleMapsDirectionsUrl(
  destination: NavigationTarget,
  options: { origin?: NavigationTarget; waypoint?: NavigationTarget } = {},
): BuildNavigationUrlResult {
  const dest = encodeTarget(destination);
  if (!dest) return { ok: false, reason: 'missing_destination' };

  let url = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
    dest,
  )}&travelmode=driving`;

  const origin = encodeTarget(options.origin);
  if (origin) url += `&origin=${encodeURIComponent(origin)}`;

  const waypoint = encodeTarget(options.waypoint);
  if (waypoint) url += `&waypoints=${encodeURIComponent(waypoint)}`;

  return { ok: true, url };
}
