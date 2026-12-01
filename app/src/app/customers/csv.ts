// CSV parsing and mapping for the customer import. Pure functions, so they are easy to test.

import type { TeamMember } from '../team/team.service';

/** One row as sent to the import_customers database function. */
export interface ImportRow {
  name: string;
  category: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  pincode: string | null;
  gstin: string | null;
  lat: number | null;
  lng: number | null;
  assigned_to: string | null;
  contact_name: string | null;
  contact_designation: string | null;
  contact_phone: string | null;
  contact_email: string | null;
}

export interface ImportProblem {
  /** Line number in the file, counting the header as line 1. */
  line: number;
  message: string;
}

export interface ImportPlan {
  rows: ImportRow[];
  problems: ImportProblem[];
  /** Columns we could not use, so the user knows they were ignored. */
  ignoredColumns: string[];
}

export const MAX_IMPORT_ROWS = 5000;

export const CSV_TEMPLATE =
  'Name,Category,Phone,Email,Address,City,Pincode,GSTIN,Latitude,Longitude,Rep email,Contact name,Designation,Contact phone\n' +
  'Sharma Stores,Retailer,98450 11111,sharma@example.com,"12 MG Road, Near Bus Stand",Kochi,682001,32ABCDE1234F1Z5,9.9312,76.2673,ravi@yourcompany.com,Rakesh Sharma,Owner,98450 22222\n';

type Field = Exclude<keyof ImportRow, 'assigned_to'> | 'rep';

const ALIASES: Record<Field, string[]> = {
  name: [
    'name',
    'customername',
    'customer',
    'shopname',
    'firmname',
    'outlet',
    'outletname',
    'businessname',
    'partyname',
  ],
  category: ['category', 'type', 'customertype', 'class', 'segment'],
  phone: ['phone', 'mobile', 'phoneno', 'mobileno', 'phonenumber', 'mobilenumber', 'contactno', 'contactnumber'],
  email: ['email', 'emailid', 'emailaddress', 'mail'],
  address: ['address', 'addr', 'streetaddress', 'fulladdress'],
  city: ['city', 'town', 'district', 'location'],
  pincode: ['pincode', 'pin', 'zip', 'zipcode', 'postalcode', 'postcode'],
  gstin: ['gstin', 'gst', 'gstno', 'gstnumber', 'taxid'],
  lat: ['lat', 'latitude'],
  lng: ['lng', 'long', 'lon', 'longitude'],
  rep: ['rep', 'repemail', 'repname', 'assignedto', 'salesman', 'salesrep', 'fieldrep', 'salesperson'],
  contact_name: ['contactname', 'contactperson', 'poc', 'pocname', 'owner', 'ownername'],
  contact_designation: ['designation', 'contactdesignation', 'pocdesignation'],
  contact_phone: ['contactphone', 'contactmobile', 'pocphone', 'pocmobile', 'ownerphone', 'ownermobile'],
  contact_email: ['contactemail', 'pocemail', 'owneremail'],
};

const LIMITS: Partial<Record<Field, number>> = {
  name: 160,
  category: 60,
  phone: 30,
  email: 160,
  address: 500,
  city: 80,
  pincode: 12,
  gstin: 15,
  contact_name: 120,
  contact_designation: 80,
  contact_phone: 30,
  contact_email: 160,
};

const LABEL: Partial<Record<Field, string>> = {
  name: 'Name',
  category: 'Category',
  phone: 'Phone',
  email: 'Email',
  address: 'Address',
  city: 'City',
  pincode: 'Pincode',
  gstin: 'GSTIN',
  contact_name: 'Contact name',
  contact_designation: 'Designation',
  contact_phone: 'Contact phone',
  contact_email: 'Contact email',
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const key = (header: string) => header.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Parses CSV text (RFC 4180 quoting; comma or semicolon separated) into rows of cells. */
export function parseCsv(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text; // Excel adds a byte-order mark
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"' && cell === '') {
      quoted = true;
    } else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

/** Turns parsed CSV into rows ready to import, plus a list of rows that cannot be imported and why. */
export function planImport(cells: string[][], team: TeamMember[]): ImportPlan {
  const [header, ...body] = cells;
  if (!header) return { rows: [], problems: [{ line: 1, message: 'The file is empty.' }], ignoredColumns: [] };

  const columns = new Map<Field, number>();
  const ignoredColumns: string[] = [];
  header.forEach((h, idx) => {
    const k = key(h);
    const field = (Object.keys(ALIASES) as Field[]).find((f) => ALIASES[f].includes(k));
    if (field && !columns.has(field)) columns.set(field, idx);
    else if (h.trim()) ignoredColumns.push(h.trim());
  });

  if (!columns.has('name')) {
    return {
      rows: [],
      problems: [{ line: 1, message: 'No "Name" column found. Download the template to see the expected columns.' }],
      ignoredColumns,
    };
  }
  if (body.length > MAX_IMPORT_ROWS) {
    return {
      rows: [],
      problems: [
        { line: 1, message: `The file has ${body.length} rows. Import at most ${MAX_IMPORT_ROWS} at a time.` },
      ],
      ignoredColumns,
    };
  }

  const reps = team.filter((m) => m.active);
  const rows: ImportRow[] = [];
  const problems: ImportProblem[] = [];

  for (const [idx, cellsOfRow] of body.entries()) {
    const get = (f: Field) => {
      const col = columns.get(f);
      const v = col === undefined ? '' : (cellsOfRow[col] ?? '').trim();
      return v === '' ? null : v;
    };
    const row = readRow(get, reps);
    if (typeof row === 'string') problems.push({ line: idx + 2, message: row });
    else rows.push(row);
  }

  return { rows, problems, ignoredColumns };
}

/** Validates one CSV row. Returns the row to import, or the reason it cannot be imported. */
function readRow(get: (f: Field) => string | null, reps: TeamMember[]): ImportRow | string {
  const name = get('name');
  if (!name) return 'Name is missing.';

  for (const [f, max] of Object.entries(LIMITS) as [Field, number][]) {
    const v = get(f);
    if (v && v.length > max) return `${LABEL[f]} is longer than ${max} characters.`;
  }
  const email = get('email')?.toLowerCase() ?? null;
  if (email && !EMAIL.test(email)) return `"${email}" is not a valid email.`;
  const contactEmail = get('contact_email')?.toLowerCase() ?? null;
  if (contactEmail && !EMAIL.test(contactEmail)) return `"${contactEmail}" is not a valid contact email.`;

  const latText = get('lat');
  const lngText = get('lng');
  let lat: number | null = null;
  let lng: number | null = null;
  if (latText || lngText) {
    lat = Number(latText);
    lng = Number(lngText);
    if (!latText || !lngText || Number.isNaN(lat) || Number.isNaN(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      return 'Latitude and longitude must both be valid numbers (e.g. 9.9312 and 76.2673).';
    }
  }

  let assignedTo: string | null = null;
  const rep = get('rep');
  if (rep) {
    const r = rep.toLowerCase();
    const match = reps.find((m) => m.email?.toLowerCase() === r || m.fullName.toLowerCase() === r);
    if (!match) return `No active team member called "${rep}".`;
    assignedTo = match.userId;
  }

  return {
    name,
    category: get('category'),
    phone: get('phone'),
    email,
    address: get('address'),
    city: get('city'),
    pincode: get('pincode'),
    gstin: get('gstin')?.toUpperCase() ?? null,
    lat,
    lng,
    assigned_to: assignedTo,
    contact_name: get('contact_name'),
    contact_designation: get('contact_designation'),
    contact_phone: get('contact_phone'),
    contact_email: contactEmail,
  };
}
