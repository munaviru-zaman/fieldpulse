// Maps an outstanding-bills CSV (as exported from Tally or Excel) to rows for import_bills.

import type { CellReader, ImportPlan } from '../core/csv';
import { parseAmount, planRows, tooLong } from '../core/csv';

import type { BillImportRow } from './collections.service';

export const BILL_TEMPLATE =
  'Customer,GSTIN,Bill No,Bill Date,Due Date,Amount,Outstanding\n' +
  'Sharma Stores,,INV-1041,01-11-2026,30-11-2026,"12,400.00","4,400.00"\n' +
  'Gupta Medicals,32ABCDE1234F1Z5,INV-1052,05-11-2026,05-12-2026,8600,8600\n';

type Field = 'name' | 'gstin' | 'bill_no' | 'bill_date' | 'due_date' | 'amount' | 'outstanding';

const ALIASES: Record<Field, string[]> = {
  name: ['customer', 'customername', 'party', 'partyname', 'name', 'account', 'ledger', 'ledgername', 'shop'],
  gstin: ['gstin', 'gst', 'gstno', 'gstnumber', 'gstinuin'],
  bill_no: ['billno', 'bill', 'billnumber', 'invoice', 'invoiceno', 'invoicenumber', 'voucherno', 'refno', 'ref'],
  bill_date: ['billdate', 'date', 'invoicedate', 'voucherdate'],
  due_date: ['duedate', 'due', 'dueon'],
  amount: ['amount', 'billamount', 'invoiceamount', 'total', 'grandtotal', 'value', 'openingamount'],
  outstanding: ['outstanding', 'pending', 'pendingamount', 'balance', 'balancedue', 'dueamount', 'closingbalance'],
};

const LIMITS: Partial<Record<Field, [string, number]>> = {
  name: ['Customer', 160],
  gstin: ['GSTIN', 15],
  bill_no: ['Bill No', 40],
};

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/**
 * Reads dates the way Indian accounts files write them: 01-11-2026, 1/11/26, 01-Nov-2026, 2026-11-01.
 * Day comes before month. Returns YYYY-MM-DD, or null when it isn't a real date.
 */
export function parseIndianDate(text: string | null): string | null {
  if (!text) return null;
  const t = text.trim();
  let y: number, m: number, d: number;
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (match) {
    [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  } else if ((match = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/.exec(t))) {
    [d, m, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
  } else if ((match = /^(\d{1,2})[-/ ]([a-z]{3})[a-z]*[-/ ,]+(\d{2}|\d{4})$/i.exec(t))) {
    d = Number(match[1]);
    m = MONTHS.indexOf((match[2] ?? '').toLowerCase()) + 1;
    y = Number(match[3]);
  } else {
    return null;
  }
  if (y < 100) y += 2000;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (m < 1 || m > 12 || date.getUTCDate() !== d || date.getUTCMonth() !== m - 1) return null;
  return date.toISOString().slice(0, 10);
}

export function planBillImport(cells: string[][]): ImportPlan<BillImportRow> {
  const seen = new Set<string>();
  let line = 1;
  return planRows(cells, ALIASES, (get) => {
    line++;
    const row = readRow(get, line);
    if (typeof row === 'string') return row;
    const k = row.bill_no.toLowerCase();
    if (seen.has(k)) return `Bill "${row.bill_no}" is already on an earlier line.`;
    seen.add(k);
    return row;
  });
}

function readRow(get: CellReader<Field>, line: number): BillImportRow | string {
  const customer = get('name');
  if (!customer) return 'Customer is missing.';
  const billNo = get('bill_no');
  if (!billNo) return 'Bill No is missing.';
  const long = tooLong(get, LIMITS);
  if (long) return long;

  const billDate = parseIndianDate(get('bill_date'));
  if (!billDate)
    return get('bill_date')
      ? `Bill date "${get('bill_date')}" is not a date (use DD-MM-YYYY).`
      : 'Bill date is missing.';
  const due = get('due_date');
  const dueDate = parseIndianDate(due);
  if (due && !dueDate) return `Due date "${due}" is not a date (use DD-MM-YYYY).`;
  if (dueDate && dueDate < billDate) return 'Due date is before the bill date.';

  const amount = parseAmount(get('amount'));
  if (amount === null) return 'Amount is missing.';
  if (amount === 'invalid' || amount <= 0) return `Amount "${get('amount')}" is not a valid amount.`;
  const outstanding = parseAmount(get('outstanding'));
  if (outstanding === 'invalid' || (outstanding !== null && outstanding < 0)) {
    return `Outstanding "${get('outstanding')}" is not a valid amount.`;
  }
  if (outstanding !== null && outstanding > amount) return 'Outstanding is more than the bill amount.';

  return {
    line,
    customer,
    gstin: get('gstin'),
    bill_no: billNo,
    bill_date: billDate,
    due_date: dueDate,
    amount,
    outstanding,
  };
}
