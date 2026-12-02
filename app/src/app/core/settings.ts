// Company settings: what each company switched on, its own lists, rules and custom fields.
// The database checks everything again in save_company_settings and the custom-field triggers.

export type ModuleKey = 'leads' | 'orders' | 'collections';
export type CustomEntity = 'customers' | 'leads' | 'visits';
export type FieldType = 'text' | 'number' | 'date' | 'dropdown';
export type PaymentMethod = 'Cash' | 'Cheque' | 'UPI' | 'Bank transfer';
export type StageKey = 'new' | 'contacted' | 'qualified' | 'proposal' | 'negotiation' | 'won' | 'lost';

export const ALL_PAYMENT_METHODS: PaymentMethod[] = ['Cash', 'Cheque', 'UPI', 'Bank transfer'];
export const FIELD_TYPE_LABEL: Record<FieldType, string> = {
  text: 'Text',
  number: 'Number',
  date: 'Date',
  dropdown: 'Choice list',
};

export interface CustomField {
  key: string;
  label: string;
  type: FieldType;
  options?: string[];
  required: boolean;
}

export type CustomValues = Record<string, string | number>;

export interface CompanySettings {
  modules: Record<ModuleKey, boolean>;
  rules: { collectionsNeedApproval: boolean; visitPhotoRequired: boolean };
  lists: {
    customerCategories: string[];
    leadSources: string[];
    visitOutcomes: string[];
    paymentMethods: PaymentMethod[];
    leadStageNames: Partial<Record<StageKey, string>>;
  };
  customFields: Record<CustomEntity, CustomField[]>;
  taxLabel: string;
}

export const DEFAULT_SETTINGS: CompanySettings = {
  modules: { leads: true, orders: true, collections: true },
  rules: { collectionsNeedApproval: true, visitPhotoRequired: false },
  lists: {
    customerCategories: ['Retailer', 'Wholesaler', 'Pharmacy', 'Supermarket'],
    leadSources: ['Walk-in', 'Referral', 'Phone call', 'WhatsApp', 'Website', 'Trade show', 'Other'],
    visitOutcomes: [
      'Order taken',
      'Payment collected',
      'Follow-up needed',
      'Owner not available',
      'Shop closed',
      'Not interested',
      'Other',
    ],
    paymentMethods: [...ALL_PAYMENT_METHODS],
    leadStageNames: {},
  },
  customFields: { customers: [], leads: [], visits: [] },
  taxLabel: 'GST',
};

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});
const strings = (v: unknown, fallback: string[]): string[] =>
  Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]) : fallback;
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);

function fields(v: unknown): CustomField[] {
  if (!Array.isArray(v)) return [];
  return v
    .map(obj)
    .filter((f) => typeof f['key'] === 'string' && typeof f['label'] === 'string')
    .map((f) => ({
      key: f['key'] as string,
      label: f['label'] as string,
      type: (['text', 'number', 'date', 'dropdown'].includes(f['type'] as string) ? f['type'] : 'text') as FieldType,
      options: strings(f['options'], []),
      required: bool(f['required'], false),
    }));
}

/** Reads companies.settings (snake_case, possibly partial) into settings with defaults filled in. */
export function readSettings(raw: unknown, taxLabel: string | null | undefined): CompanySettings {
  const s = obj(raw);
  const m = obj(s['modules']);
  const r = obj(s['rules']);
  const l = obj(s['lists']);
  const c = obj(s['custom_fields']);
  const d = DEFAULT_SETTINGS;
  return {
    modules: {
      leads: bool(m['leads'], true),
      orders: bool(m['orders'], true),
      collections: bool(m['collections'], true),
    },
    rules: {
      collectionsNeedApproval: bool(r['collections_need_approval'], true),
      visitPhotoRequired: bool(r['visit_photo_required'], false),
    },
    lists: {
      customerCategories: strings(l['customer_categories'], d.lists.customerCategories),
      leadSources: strings(l['lead_sources'], d.lists.leadSources),
      visitOutcomes: strings(l['visit_outcomes'], d.lists.visitOutcomes),
      paymentMethods: strings(l['payment_methods'], d.lists.paymentMethods).filter((p): p is PaymentMethod =>
        ALL_PAYMENT_METHODS.includes(p as PaymentMethod),
      ),
      leadStageNames: obj(l['lead_stage_names']) as Partial<Record<StageKey, string>>,
    },
    customFields: { customers: fields(c['customers']), leads: fields(c['leads']), visits: fields(c['visits']) },
    taxLabel: taxLabel || 'GST',
  };
}

/** The object sent to save_company_settings. */
export function writeSettings(s: CompanySettings): Json {
  const field = (f: CustomField) => ({
    key: f.key,
    label: f.label,
    type: f.type,
    required: f.required,
    ...(f.type === 'dropdown' ? { options: f.options ?? [] } : {}),
  });
  return {
    modules: { ...s.modules },
    rules: {
      collections_need_approval: s.rules.collectionsNeedApproval,
      visit_photo_required: s.rules.visitPhotoRequired,
    },
    lists: {
      customer_categories: s.lists.customerCategories,
      lead_sources: s.lists.leadSources,
      visit_outcomes: s.lists.visitOutcomes,
      payment_methods: s.lists.paymentMethods,
      lead_stage_names: s.lists.leadStageNames,
    },
    custom_fields: {
      customers: s.customFields.customers.map(field),
      leads: s.customFields.leads.map(field),
      visits: s.customFields.visits.map(field),
    },
  };
}

/** A stable key from a field's name, unique among `taken` ("Shop size" -> "shop_size", then "shop_size_2"). */
export function fieldKey(label: string, taken: string[]): string {
  let base = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 34);
  if (!/^[a-z]/.test(base)) base = `f_${base}`.replace(/_+$/, '');
  let key = base;
  for (let n = 2; taken.includes(key); n++) key = `${base}_${n}`;
  return key;
}

/** Adds an item to an editable list; returns the problem or null. */
export function listAddProblem(list: string[], item: string): string | null {
  const t = item.trim().replace(/\s+/g, ' ');
  if (!t) return 'Type a name first.';
  if (t.length > 60) return 'Keep it to 60 characters.';
  if (list.some((x) => x.toLowerCase() === t.toLowerCase())) return `"${t}" is already in the list.`;
  if (list.length >= 50) return 'A list can have 50 items at most.';
  return null;
}

/** Checks a form's custom values (required + types) before saving; returns the first problem or null. */
export function customProblem(defs: CustomField[], values: CustomValues): string | null {
  for (const f of defs) {
    const v = values[f.key];
    const empty = v === undefined || v === null || String(v).trim() === '';
    if (empty) {
      if (f.required) return `Fill in "${f.label}".`;
      continue;
    }
    if (f.type === 'number' && !/^-?\d+(\.\d+)?$/.test(String(v).trim())) return `"${f.label}" must be a number.`;
    if (f.type === 'dropdown' && !(f.options ?? []).includes(String(v))) return `Pick a choice for "${f.label}".`;
    if (f.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(String(v))) return `"${f.label}" must be a date.`;
    if (f.type === 'text' && String(v).trim().length > 500) return `"${f.label}" is too long (500 characters at most).`;
  }
  return null;
}

/** Keeps only defined fields with a value (numbers as numbers), plus `keep` values for removed fields. */
export function cleanCustom(defs: CustomField[], values: CustomValues, keep: CustomValues = {}): CustomValues {
  const out: CustomValues = {};
  const known = new Set(defs.map((f) => f.key));
  for (const [k, v] of Object.entries(keep)) if (!known.has(k)) out[k] = v;
  for (const f of defs) {
    const v = values[f.key];
    if (v === undefined || v === null || String(v).trim() === '') continue;
    out[f.key] = f.type === 'number' ? Number(String(v).trim()) : String(v).trim();
  }
  return out;
}

/** "Shop size: Large" style lines for showing custom values; only defined fields with a value. */
export function customLines(
  defs: CustomField[],
  values: CustomValues | null | undefined,
): { label: string; value: string }[] {
  const v = values ?? {};
  return defs
    .filter((f) => v[f.key] !== undefined && String(v[f.key]) !== '')
    .map((f) => ({
      label: f.label,
      value:
        f.type === 'number'
          ? Number(v[f.key]).toLocaleString('en-IN')
          : f.type === 'date'
            ? new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }).format(
                new Date(String(v[f.key])),
              )
            : String(v[f.key]),
    }));
}

export function friendlySettingsError(message: string): string {
  if (/failed to fetch|network/i.test(message)) return "Can't reach the server. Check your internet connection.";
  if (/only admins/i.test(message)) return 'Only an admin can change settings.';
  return `${message.charAt(0).toUpperCase()}${message.slice(1)}.`;
}
