import { TestBed } from '@angular/core/testing';

import { SUPABASE } from '../core/supabase';

import type { TeamMember } from './team.service';
import { managerOptions, memberStatus, TeamService } from './team.service';

const base: TeamMember = {
  userId: 'u',
  fullName: 'X',
  email: 'x@x.test',
  phone: null,
  role: 'rep',
  managerId: null,
  active: true,
  invitedAt: '2026-12-01T00:00:00Z',
  joinedAt: null,
};

describe('team helpers', () => {
  it('works out member status', () => {
    expect(memberStatus(base)).toBe('invited');
    expect(memberStatus({ ...base, joinedAt: '2026-12-02T00:00:00Z' })).toBe('active');
    expect(memberStatus({ ...base, joinedAt: '2026-12-02T00:00:00Z', active: false })).toBe('inactive');
  });

  it('offers only active admins and managers as managers', () => {
    const team: TeamMember[] = [
      { ...base, userId: 'a', role: 'admin' },
      { ...base, userId: 'm', role: 'manager' },
      { ...base, userId: 'm2', role: 'manager', active: false },
      { ...base, userId: 'r', role: 'rep' },
    ];
    expect(managerOptions(team).map((m) => m.userId)).toEqual(['a', 'm']);
  });
});

describe('TeamService.update', () => {
  function setup(rows: unknown[] | null, error: { message: string } | null = null) {
    const sent: Record<string, unknown>[] = [];
    const query = {
      update: (patch: Record<string, unknown>) => {
        sent.push(patch);
        return query;
      },
      eq: () => query,
      select: async () => ({ data: rows, error }),
    };
    TestBed.configureTestingModule({ providers: [{ provide: SUPABASE, useValue: { from: () => query } }] });
    return { service: TestBed.inject(TeamService), sent };
  }

  it('sends snake_case columns and succeeds when a row changed', async () => {
    const { service, sent } = setup([{ user_id: 'r' }]);
    expect(await service.update('r', { role: 'manager', managerId: null, active: false })).toBeNull();
    expect(sent[0]).toEqual({ role: 'manager', manager_id: null, active: false });
  });

  it('reports a permission problem when RLS blocked the change', async () => {
    const { service } = setup([]);
    expect(await service.update('r', { active: false })).toContain('permission');
  });
});

describe('TeamService.resendInvite', () => {
  it('asks invite-user to resend for that person', async () => {
    const calls: { name: string; body: unknown }[] = [];
    TestBed.configureTestingModule({
      providers: [
        {
          provide: SUPABASE,
          useValue: {
            functions: {
              invoke: (name: string, opts: { body: unknown }) => {
                calls.push({ name, body: opts.body });
                return Promise.resolve({ data: { sent: 'invite' }, error: null });
              },
            },
          },
        },
      ],
    });
    const error = await TestBed.inject(TeamService).resendInvite('user-1');
    expect(error).toBeNull();
    expect(calls).toEqual([{ name: 'invite-user', body: { resendTo: 'user-1' } }]);
  });
});
