import type { TeamMember } from '../team/team.service';

import type { Lead } from './leads.service';
import {
  followUpState,
  friendlyLeadError,
  ownerChoices,
  pipelineValue,
  sortLeads,
  stageProblem,
} from './leads.service';

const lead = (over: Partial<Lead>): Lead => ({
  id: 'x',
  name: 'X',
  business: null,
  phone: null,
  email: null,
  city: null,
  source: null,
  notes: null,
  status: 'new',
  ownerId: null,
  ownerName: null,
  dealValue: null,
  expectedClose: null,
  nextFollowUp: null,
  lostReason: null,
  customerId: null,
  custom: {},
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
  ...over,
});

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

describe('leads', () => {
  it('sorts by follow-up date first, leads with no date last, then most recently changed', () => {
    const sorted = sortLeads([
      lead({ id: 'none-old', updatedAt: '2026-11-01T00:00:00Z' }),
      lead({ id: 'later', nextFollowUp: '2026-12-09' }),
      lead({ id: 'none-new', updatedAt: '2026-12-01T00:00:00Z' }),
      lead({ id: 'overdue', nextFollowUp: '2026-11-30' }),
    ]);
    expect(sorted.map((l) => l.id)).toEqual(['overdue', 'later', 'none-new', 'none-old']);
  });

  it('flags follow-ups due today or overdue, only on open leads', () => {
    expect(followUpState(lead({ nextFollowUp: '2026-12-01' }), '2026-12-02')).toBe('overdue');
    expect(followUpState(lead({ nextFollowUp: '2026-12-02' }), '2026-12-02')).toBe('today');
    expect(followUpState(lead({ nextFollowUp: '2026-12-03' }), '2026-12-02')).toBeNull();
    expect(followUpState(lead({ nextFollowUp: '2026-12-01', status: 'lost' }), '2026-12-02')).toBeNull();
  });

  it('adds up deal values of open leads only', () => {
    expect(
      pipelineValue([
        lead({ dealValue: 1000 }),
        lead({ dealValue: 2500, status: 'negotiation' }),
        lead({ dealValue: 9999, status: 'won' }),
        lead({ dealValue: 9999, status: 'lost' }),
        lead({}),
      ]),
    ).toBe(3500);
  });

  it('checks stage changes like the database does', () => {
    expect(stageProblem(lead({}), 'proposal')).toBe('Add the deal value first.');
    expect(stageProblem(lead({ dealValue: 10 }), 'proposal')).toBeNull();
    expect(stageProblem(lead({}), 'won')).toMatch(/Convert/);
    expect(stageProblem(lead({ status: 'won' }), 'new')).toMatch(/already a customer/);
    expect(stageProblem(lead({}), 'qualified')).toBeNull();
  });

  it('offers owners by role: admin anyone active, manager self and own reps, rep nobody', () => {
    const team = [
      member('admin', 'admin', null),
      member('m1', 'manager', null),
      member('r1', 'rep', 'm1'),
      member('r2', 'rep', 'm2'),
      member('gone', 'rep', 'm1', false),
    ];
    expect(ownerChoices('admin', 'admin', team).map((m) => m.userId)).toEqual(['admin', 'm1', 'r1', 'r2']);
    expect(ownerChoices('manager', 'm1', team).map((m) => m.userId)).toEqual(['m1', 'r1']);
    expect(ownerChoices('rep', 'r1', team)).toEqual([]);
  });

  it('turns server errors into plain messages', () => {
    expect(friendlyLeadError('the lead "Kumar" already has this phone number')).toBe(
      'Kumar is already a lead with this phone number.',
    );
    expect(friendlyLeadError('"Sharma Stores" is already a customer with this phone number')).toBe(
      'Sharma Stores is already a customer with this phone number.',
    );
    expect(friendlyLeadError('another rep already has a lead with this phone number')).toMatch(/Ask your manager/);
    expect(friendlyLeadError('TypeError: Failed to fetch')).toMatch(/internet/);
    expect(friendlyLeadError('follow-up date is in the past')).toBe('Pick today or a later date.');
  });
});
