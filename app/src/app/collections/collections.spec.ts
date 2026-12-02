import { parseCsv } from '../core/csv';

import { parseIndianDate, planBillImport } from './bill-csv';
import { canReview, collectionProblem, daysOverdue, dueLeft, friendlyCollectionError } from './collections.service';

describe('dues', () => {
  it('leaves out money already collected but not yet approved', () => {
    expect(dueLeft({ outstanding: 700, pending: 500 })).toBe(200);
    expect(dueLeft({ outstanding: 100, pending: 150 })).toBe(0);
    expect(dueLeft({ outstanding: 0.3, pending: 0.1 })).toBe(0.2);
  });

  it('counts days overdue', () => {
    expect(daysOverdue('2026-11-30', '2026-12-02')).toBe(2);
    expect(daysOverdue('2026-12-02', '2026-12-02')).toBe(0);
    expect(daysOverdue(null, '2026-12-02')).toBe(0);
  });

  it('lets admins and other people’s managers review', () => {
    expect(canReview('admin', true)).toBe(true);
    expect(canReview('manager', false)).toBe(true);
    expect(canReview('manager', true)).toBe(false);
    expect(canReview('rep', false)).toBe(false);
  });
});

describe('collectionProblem', () => {
  const ok = { amount: 100, method: 'Cash' as const, reference: '' };
  it('checks amount, method and reference', () => {
    expect(collectionProblem(ok, 200)).toBeNull();
    expect(collectionProblem({ ...ok, amount: null }, 200)).toBe('Enter the amount collected.');
    expect(collectionProblem({ ...ok, amount: 0 }, 200)).toBe('Enter the amount collected.');
    expect(collectionProblem({ ...ok, amount: 250 }, 200)).toBe('Only ₹200.00 is still due on this bill.');
    expect(collectionProblem({ ...ok, method: null }, 200)).toBe('Choose how the customer paid.');
    expect(collectionProblem({ ...ok, method: 'Cheque' }, 200)).toBe('Add the cheque number.');
    expect(collectionProblem({ ...ok, method: 'UPI', reference: ' ' }, 200)).toMatch(/payment reference/);
    expect(collectionProblem({ ...ok, method: 'UPI', reference: '4321' }, 200)).toBeNull();
  });

  it('explains refusals from the database', () => {
    expect(friendlyCollectionError('only 200.00 is still due on this bill')).toBe(
      'Only ₹200.00 is still due on this bill. Someone may have collected part of it.',
    );
    expect(friendlyCollectionError('only 0.00 is still due on this bill')).toBe(
      'Nothing is left to collect on this bill.',
    );
    expect(friendlyCollectionError("only an admin or the rep's manager can approve this")).toBe(
      "You can't approve your own collection. Ask an admin.",
    );
  });
});

describe('bill import', () => {
  it('reads Indian date formats, day first', () => {
    expect(parseIndianDate('01-11-2026')).toBe('2026-11-01');
    expect(parseIndianDate('5/12/26')).toBe('2026-12-05');
    expect(parseIndianDate('01-Nov-2026')).toBe('2026-11-01');
    expect(parseIndianDate('1 November 2026')).toBe('2026-11-01');
    expect(parseIndianDate('2026-11-01')).toBe('2026-11-01');
    expect(parseIndianDate('31-02-2026')).toBeNull();
    expect(parseIndianDate('11/31/2026')).toBeNull();
    expect(parseIndianDate('soon')).toBeNull();
  });

  it('maps a Tally-style export and reports bad lines', () => {
    const plan = planBillImport(
      parseCsv(
        'Party Name,Voucher No,Date,Due on,Bill Amount,Pending Amount\n' +
          'Sharma Stores,INV-1,01-11-2026,30-11-2026,"12,400.00","4,400.00"\n' +
          'Gupta Medicals,INV-2,05-11-2026,,8600,\n' +
          'Gupta Medicals,INV-2,05-11-2026,,8600,\n' +
          'Patel,INV-3,next week,,10,\n' +
          'Patel,INV-4,01-11-2026,,10,20\n',
      ),
    );
    expect(plan.rows).toEqual([
      {
        line: 2,
        customer: 'Sharma Stores',
        gstin: null,
        bill_no: 'INV-1',
        bill_date: '2026-11-01',
        due_date: '2026-11-30',
        amount: 12400,
        outstanding: 4400,
      },
      {
        line: 3,
        customer: 'Gupta Medicals',
        gstin: null,
        bill_no: 'INV-2',
        bill_date: '2026-11-05',
        due_date: null,
        amount: 8600,
        outstanding: null,
      },
    ]);
    expect(plan.problems).toEqual([
      { line: 4, message: 'Bill "INV-2" is already on an earlier line.' },
      { line: 5, message: 'Bill date "next week" is not a date (use DD-MM-YYYY).' },
      { line: 6, message: 'Outstanding is more than the bill amount.' },
    ]);
  });
});
