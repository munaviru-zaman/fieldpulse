import { kpisFor, setupFor, tasksFor } from '../dashboard/dashboard.page';

import type { DashboardStats, Report } from './reports.service';
import { csvCell, dayCsv, hoursMinutes, rangeFor, repCsv, toCsv, totals } from './reports.service';

const STATS: DashboardStats = {
  today: '2026-12-02',
  teamMembers: 4,
  customers: 120,
  products: 0,
  repsInField: 2,
  visitsToday: 7,
  plannedToday: 0,
  ordersToday: 3,
  orderValueToday: 12500,
  ordersMonth: 20,
  orderValueMonth: 250000,
  ordersToConfirm: 1,
  collectedToday: 4000,
  collectionsToReview: 2,
  outstanding: 90000,
  overdueBills: 0,
  openLeads: 5,
  followUpsDue: 1,
};

const REPORT: Report = {
  from: '2026-12-01',
  to: '2026-12-02',
  byRep: [
    {
      repId: 'a',
      repName: 'Ravi',
      planned: 4,
      plannedDone: 3,
      visits: 5,
      shops: 4,
      minutes: 125,
      orders: 2,
      orderValue: 1500,
      collected: 300,
      pending: 200,
    },
    {
      repId: 'b',
      repName: 'Rani, "R"',
      planned: 0,
      plannedDone: 0,
      visits: 1,
      shops: 1,
      minutes: 10,
      orders: 1,
      orderValue: 500,
      collected: 0,
      pending: 0,
    },
  ],
  byDay: [
    { day: '2026-12-01', visits: 4, orders: 2, orderValue: 1500, collected: 300 },
    { day: '2026-12-02', visits: 2, orders: 1, orderValue: 500, collected: 0 },
  ],
};

describe('reports', () => {
  it('works out preset date ranges, weeks starting Monday', () => {
    expect(rangeFor('today', '2026-12-02')).toEqual({ from: '2026-12-02', to: '2026-12-02' });
    expect(rangeFor('yesterday', '2026-12-01')).toEqual({ from: '2026-11-30', to: '2026-11-30' });
    expect(rangeFor('week', '2026-12-02')).toEqual({ from: '2026-11-30', to: '2026-12-02' }); // a Wednesday
    expect(rangeFor('week', '2026-12-06')).toEqual({ from: '2026-11-30', to: '2026-12-06' }); // a Sunday
    expect(rangeFor('month', '2026-12-02')).toEqual({ from: '2026-12-01', to: '2026-12-02' });
    expect(rangeFor('last30', '2026-12-02')).toEqual({ from: '2026-11-03', to: '2026-12-02' });
  });

  it('adds up the reps', () => {
    expect(totals(REPORT.byRep)).toMatchObject({
      visits: 6,
      minutes: 135,
      orderValue: 2000,
      collected: 300,
      pending: 200,
    });
  });

  it('shows time in shops as hours and minutes', () => {
    expect(hoursMinutes(45)).toBe('45 min');
    expect(hoursMinutes(125)).toBe('2 h 05 min');
  });

  it('writes CSV that Excel reads safely', () => {
    expect(csvCell('Rani, "R"')).toBe('"Rani, ""R"""');
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell(-200)).toBe('-200');
    expect(csvCell(null)).toBe('');
    expect(toCsv(['a', 'b'], [[1, 'x']])).toBe('a,b\r\n1,x\r\n');
    expect(repCsv(REPORT).split('\r\n')[2]).toBe('"Rani, ""R""",0,0,1,1,10,1,500,0,0');
    expect(dayCsv(REPORT).split('\r\n')[1]).toBe('2026-12-01,4,2,1500,300');
  });
});

describe('dashboard', () => {
  it('shows each role its own numbers', () => {
    expect(kpisFor('admin', STATS).map((k) => [k.label, k.value])).toEqual([
      ['Team members', '4'],
      ['Customers', '120'],
      ['Orders this month', '₹2,50,000'],
      ['Collections to approve', '2'],
    ]);
    expect(kpisFor('manager', STATS)[1]).toMatchObject({
      label: 'Visits today',
      value: '7',
      hint: 'No plans for today',
    });
  });

  it('lists only what is waiting, most urgent first', () => {
    expect(tasksFor('admin', STATS).map((t) => t.text)).toEqual([
      'Approve 2 collections',
      'Confirm 1 new order',
      '1 lead needs a follow-up',
    ]);
    expect(tasksFor('manager', STATS).at(-1)?.text).toBe("Plan today's visits for your reps");
    expect(tasksFor('manager', STATS, 2)[0]).toEqual({
      text: 'Approve 2 suggested visit plans',
      link: '/app/assistant',
    });
    expect(tasksFor('admin', { ...STATS, collectionsToReview: 0, ordersToConfirm: 0, followUpsDue: 0 })).toEqual([]);
  });

  it('ticks off first-run steps', () => {
    expect(setupFor(STATS).map((s) => s.done)).toEqual([true, true, false]);
  });
});
