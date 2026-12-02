import { inject, Injectable } from '@angular/core';

import { AuthService } from '../core/auth.service';
import type { AppRole } from '../core/auth.service';
import { SUPABASE } from '../core/supabase';

export const PAY_METHODS = ['Cash', 'Cheque', 'UPI', 'Bank transfer'] as const;
export type PayMethod = (typeof PAY_METHODS)[number];
export type CollectionStatus = 'pending' | 'approved' | 'rejected';

export const COLLECTION_STATUS_LABEL: Record<CollectionStatus, string> = {
  pending: 'Waiting for approval',
  approved: 'Approved',
  rejected: 'Rejected',
};

export interface Bill {
  id: string;
  customerId: string;
  customerName: string;
  billNo: string;
  billDate: string;
  dueDate: string | null;
  amount: number;
  outstanding: number;
  /** Sum of collections on this bill still waiting for approval. */
  pending: number;
}

export interface Collection {
  id: string;
  billId: string;
  billNo: string;
  customerId: string;
  customerName: string;
  repId: string;
  repName: string | null;
  amount: number;
  method: PayMethod;
  reference: string | null;
  notes: string | null;
  attachmentPath: string | null;
  status: CollectionStatus;
  reviewerName: string | null;
  reviewNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface NewCollection {
  billId: string;
  amount: number;
  method: PayMethod;
  reference: string | null;
  notes: string | null;
  photo: Blob | null;
  visitId: string | null;
}

/** One row as sent to import_bills; `line` is the file line, for error messages. */
export interface BillImportRow {
  line: number;
  customer: string;
  gstin: string | null;
  bill_no: string;
  bill_date: string;
  due_date: string | null;
  amount: number;
  outstanding: number | null;
}

interface BillRow {
  id: string;
  customer_id: string;
  bill_no: string;
  bill_date: string;
  due_date: string | null;
  amount: number | string;
  outstanding: number | string;
  customers: { name: string } | null;
  collections?: { amount: number | string; status: CollectionStatus }[];
}

interface CollectionRow {
  id: string;
  bill_id: string;
  customer_id: string;
  rep_id: string;
  amount: number | string;
  method: PayMethod;
  reference: string | null;
  notes: string | null;
  attachment_path: string | null;
  status: CollectionStatus;
  review_note: string | null;
  reviewed_at: string | null;
  created_at: string;
  bills: { bill_no: string } | null;
  customers: { name: string } | null;
  rep: { full_name: string } | null;
  reviewer: { full_name: string } | null;
}

const BUCKET = 'collection-proofs';
const OFFLINE = "Can't reach the server. Check your internet connection.";
const BILL_SELECT =
  'id, customer_id, bill_no, bill_date, due_date, amount, outstanding, customers(name), collections(amount, status)';
const COLLECTION_SELECT =
  'id, bill_id, customer_id, rep_id, amount, method, reference, notes, attachment_path, status, review_note, reviewed_at, created_at, bills(bill_no), customers(name), rep:profiles!collections_rep_id_fkey(full_name), reviewer:profiles!collections_reviewed_by_fkey(full_name)';
export const COLLECTION_PAGE_SIZE = 100;

const r2 = (n: number): number => Math.round(n * 100) / 100;

/** What can still be collected on a bill: outstanding minus collections waiting for approval. */
export function dueLeft(b: Pick<Bill, 'outstanding' | 'pending'>): number {
  return Math.max(0, r2(b.outstanding - b.pending));
}

/** Days past the due date (0 when not yet due or no due date). `today` is YYYY-MM-DD. */
export function daysOverdue(dueDate: string | null, today: string): number {
  if (!dueDate || dueDate >= today) return 0;
  return Math.round((Date.parse(today) - Date.parse(dueDate)) / 86_400_000);
}

/** May this person approve or reject the collection? The database enforces the same rule. */
export function canReview(role: AppRole | null, isOwn: boolean): boolean {
  return role === 'admin' || (role === 'manager' && !isOwn);
}

/** Checks the collect form before sending; returns the problem or null. */
export function collectionProblem(
  input: { amount: number | null; method: PayMethod | null; reference: string },
  left: number,
): string | null {
  if (input.amount === null || !Number.isFinite(input.amount) || input.amount <= 0)
    return 'Enter the amount collected.';
  if (r2(input.amount) > left)
    return `Only ₹${left.toLocaleString('en-IN', { minimumFractionDigits: 2 })} is still due on this bill.`;
  if (!input.method) return 'Choose how the customer paid.';
  if (input.method !== 'Cash' && !input.reference.trim()) {
    return input.method === 'Cheque' ? 'Add the cheque number.' : 'Add the payment reference (UTR / transaction ID).';
  }
  return null;
}

export function friendlyCollectionError(message: string): string {
  if (/failed to fetch|network/i.test(message)) return OFFLINE;
  const due = /only ([\d.]+) is still due/i.exec(message);
  if (due) {
    const n = Number(due[1]);
    return n > 0
      ? `Only ₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2 })} is still due on this bill. Someone may have collected part of it.`
      : 'Nothing is left to collect on this bill.';
  }
  if (/bill not found/i.test(message)) return 'This bill is not for one of your customers.';
  if (/payment reference/i.test(message)) return 'Add the cheque number or payment reference.';
  if (/reason for rejecting/i.test(message)) return 'Give a reason for rejecting.';
  if (/already (approved|rejected)/i.test(message))
    return 'Someone already reviewed this collection. Refresh to see it.';
  if (/only an admin or the rep's manager/i.test(message))
    return "You can't approve your own collection. Ask an admin.";
  if (/the bill now has only/i.test(message))
    return 'The bill has less outstanding than this collection now. Reject it or check the bill.';
  if (/only admins can import bills/i.test(message)) return 'Only an admin can import bills.';
  return message;
}

@Injectable({ providedIn: 'root' })
export class CollectionsService {
  private readonly supabase = inject(SUPABASE);
  private readonly auth = inject(AuthService);

  /** Bills with money still due that this person may see, oldest first. */
  async openBills(customerId?: string): Promise<Bill[]> {
    let q = this.supabase.from('bills').select(BILL_SELECT).gt('outstanding', 0).order('bill_date').limit(500);
    if (customerId) q = q.eq('customer_id', customerId);
    const { data, error } = await q.overrideTypes<BillRow[], { merge: false }>();
    if (error) throw new Error('Could not load bills. Check your connection and try again.');
    return (data ?? []).map((b) => ({
      id: b.id,
      customerId: b.customer_id,
      customerName: b.customers?.name ?? '',
      billNo: b.bill_no,
      billDate: b.bill_date,
      dueDate: b.due_date,
      amount: Number(b.amount),
      outstanding: Number(b.outstanding),
      pending: r2(
        (b.collections ?? []).filter((c) => c.status === 'pending').reduce((s, c) => s + Number(c.amount), 0),
      ),
    }));
  }

  async list(status: CollectionStatus | 'all' = 'all', customerId?: string): Promise<Collection[]> {
    let q = this.supabase
      .from('collections')
      .select(COLLECTION_SELECT)
      .order('created_at', { ascending: false })
      .limit(COLLECTION_PAGE_SIZE);
    if (status !== 'all') q = q.eq('status', status);
    if (customerId) q = q.eq('customer_id', customerId);
    const { data, error } = await q.overrideTypes<CollectionRow[], { merge: false }>();
    if (error) throw new Error('Could not load collections. Check your connection and try again.');
    return (data ?? []).map((c) => ({
      id: c.id,
      billId: c.bill_id,
      billNo: c.bills?.bill_no ?? '',
      customerId: c.customer_id,
      customerName: c.customers?.name ?? '',
      repId: c.rep_id,
      repName: c.rep?.full_name || null,
      amount: Number(c.amount),
      method: c.method,
      reference: c.reference,
      notes: c.notes,
      attachmentPath: c.attachment_path,
      status: c.status,
      reviewerName: c.reviewer?.full_name || null,
      reviewNote: c.review_note,
      reviewedAt: c.reviewed_at,
      createdAt: c.created_at,
    }));
  }

  /** Uploads the proof photo (if any) into the person's own folder, then records the collection. */
  async record(input: NewCollection): Promise<string | null> {
    const profile = this.auth.profile();
    if (!profile) return 'You are signed out. Sign in again.';
    let path: string | null = null;
    if (input.photo) {
      path = `${profile.companyId}/${profile.userId}/${crypto.randomUUID()}.jpg`;
      const { error } = await this.supabase.storage
        .from(BUCKET)
        .upload(path, input.photo, { contentType: 'image/jpeg', upsert: false });
      if (error) return /fetch|network/i.test(error.message) ? OFFLINE : 'The photo could not be uploaded. Try again.';
    }
    const { error } = await this.supabase.rpc('record_collection', {
      p_bill: input.billId,
      p_amount: input.amount,
      p_method: input.method,
      p_reference: input.reference,
      p_notes: input.notes,
      p_attachment_path: path,
      p_visit: input.visitId,
    });
    return error ? friendlyCollectionError(error.message) : null;
  }

  async review(id: string, approve: boolean, note: string | null): Promise<string | null> {
    const { error } = await this.supabase.rpc('review_collection', {
      p_collection: id,
      p_approve: approve,
      p_note: note,
    });
    return error ? friendlyCollectionError(error.message) : null;
  }

  async importBills(
    rows: BillImportRow[],
  ): Promise<{ added: number; updated: number; errors: { line: number; error: string }[] } | { error: string }> {
    const { data, error } = await this.supabase.rpc('import_bills', { p_rows: rows });
    if (error) return { error: friendlyCollectionError(error.message) };
    const r = data as { added: number; updated: number; errors: { row: number; error: string }[] };
    return {
      added: r.added,
      updated: r.updated,
      errors: r.errors.map((e) => ({ line: rows[e.row - 1]?.line ?? e.row, error: e.error })),
    };
  }

  async proofUrl(path: string): Promise<string | null> {
    const { data, error } = await this.supabase.storage.from(BUCKET).createSignedUrl(path, 3600);
    return error ? null : data.signedUrl;
  }
}
