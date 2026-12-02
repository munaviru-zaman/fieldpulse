import { distanceMeters, formatDistance, routeUrl } from './geo';
import { dayRange, duration, friendlyVisitError } from './visits.service';

describe('distance', () => {
  it('measures short and long distances', () => {
    expect(distanceMeters({ lat: 9.9312, lng: 76.2673 }, { lat: 9.9312, lng: 76.2673 })).toBe(0);
    // Kochi to Thrissur is roughly 70 km in a straight line.
    const km = distanceMeters({ lat: 9.9312, lng: 76.2673 }, { lat: 10.5276, lng: 76.2144 }) / 1000;
    expect(km).toBeGreaterThan(65);
    expect(km).toBeLessThan(70);
  });

  it('formats metres and kilometres for people', () => {
    expect(formatDistance(3)).toBe('1 m');
    expect(formatDistance(146)).toBe('150 m');
    expect(formatDistance(2340)).toBe('2.3 km');
    expect(formatDistance(41200)).toBe('41 km');
  });
});

describe('routeUrl', () => {
  const p = (lat: number, lng: number): { lat: number; lng: number } => ({ lat, lng });

  it('draws the day through the check-in points in order', () => {
    expect(routeUrl([])).toBeNull();
    expect(routeUrl([p(1, 2)])).toBe('https://www.google.com/maps/search/?api=1&query=1,2');
    const url = routeUrl([p(1, 1), p(2, 2), p(3, 3), p(4, 4)]) ?? '';
    expect(url).toContain('origin=1,1&destination=4,4');
    expect(decodeURIComponent(url)).toContain('waypoints=2,2|3,3');
  });

  it('keeps within the 9 stops a Maps link allows', () => {
    const many = Array.from({ length: 15 }, (_, i) => p(i, i));
    const waypoints = decodeURIComponent(/waypoints=([^&]+)/.exec(routeUrl(many) ?? '')?.[1] ?? '').split('|');
    expect(waypoints).toHaveLength(9);
  });
});

describe('visit helpers', () => {
  it('turns a local day into a UTC range', () => {
    const { from, to } = dayRange('2026-12-03');
    expect(new Date(to).getTime() - new Date(from).getTime()).toBe(24 * 3600 * 1000);
    expect(new Date(from).getDate()).toBe(3);
  });

  it('writes durations', () => {
    expect(duration('2026-12-03T04:00:00Z', '2026-12-03T04:12:00Z')).toBe('12 min');
    expect(duration('2026-12-03T04:00:00Z', '2026-12-03T05:05:00Z')).toBe('1 h 5 min');
  });

  it('explains refusals', () => {
    expect(friendlyVisitError('already checked in at Sharma Stores')).toBe(
      'You are still checked in at Sharma Stores. Check out there first.',
    );
    expect(friendlyVisitError('customer not found')).toBe(
      'You can only check in at your own customers or shops on your plan.',
    );
  });
});
