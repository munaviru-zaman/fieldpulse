import type { TeamMember } from '../team/team.service';

import { addDays, dayLabel, isIsoDate, isoDate } from './dates';
import { plannableReps } from './plans.page';
import { friendlyPlanError, move } from './visit-plans.service';

describe('plan dates', () => {
  it('works in calendar days, across month and year ends', () => {
    expect(isoDate(new Date(2026, 11, 3, 23, 59))).toBe('2026-12-03');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
  });

  it('names nearby days and writes others short', () => {
    expect(dayLabel('2026-12-03', '2026-12-03')).toBe('Today');
    expect(dayLabel('2026-12-04', '2026-12-03')).toBe('Tomorrow');
    expect(dayLabel('2026-12-02', '2026-12-03')).toBe('Yesterday');
    expect(dayLabel('2026-12-10', '2026-12-03')).toBe('Thu, 10 Dec');
  });

  it('accepts only real dates from the URL', () => {
    expect(isIsoDate('2026-12-03')).toBe(true);
    expect(isIsoDate('2026-02-30')).toBe(false);
    expect(isIsoDate('tomorrow')).toBe(false);
    expect(isIsoDate(null)).toBe(false);
  });
});

describe('move', () => {
  it('swaps a stop with its neighbour and ignores moves off the ends', () => {
    expect(move(['a', 'b', 'c'], 2, -1)).toEqual(['a', 'c', 'b']);
    expect(move(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c']);
    expect(move(['a', 'b', 'c'], 0, -1)).toEqual(['a', 'b', 'c']);
    expect(move(['a', 'b', 'c'], 2, 1)).toEqual(['a', 'b', 'c']);
  });
});

describe('plannableReps', () => {
  const member = (userId: string, role: TeamMember['role'], managerId: string | null, active = true): TeamMember => ({
    userId,
    fullName: userId,
    email: null,
    phone: null,
    role,
    managerId,
    active,
    invitedAt: null,
    joinedAt: null,
  });
  const team = [
    member('boss', 'admin', null),
    member('manu', 'manager', null),
    member('ravi', 'rep', 'manu'),
    member('rani', 'rep', 'meera'),
    member('gone', 'rep', 'manu', false),
  ];

  it('gives admins every active rep and managers only their own', () => {
    expect(plannableReps(team, 'admin', 'boss').map((m) => m.userId)).toEqual(['ravi', 'rani']);
    expect(plannableReps(team, 'manager', 'manu').map((m) => m.userId)).toEqual(['ravi']);
    expect(plannableReps(team, 'rep', 'ravi')).toEqual([]);
  });
});

describe('friendlyPlanError', () => {
  it('explains database refusals in plain words', () => {
    expect(friendlyPlanError('you cannot plan visits for this person')).toBe(
      'You can only plan visits for reps in your team.',
    );
    expect(friendlyPlanError('TypeError: Failed to fetch')).toBe(
      "Can't reach the server. Check your internet connection.",
    );
  });
});
