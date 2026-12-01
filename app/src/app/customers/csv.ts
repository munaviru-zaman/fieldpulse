// Maps a customer CSV to rows for the import_customers database function.

import type { CellReader, ImportPlan } from '../core/csv';
import { planRows, tooLong } from '../core/csv';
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

const LIMITS: Partial<Record<Field, [string, number]>> = {
  name: ['Name', 160],
  category: ['Category', 60],
  phone: ['Phone', 30],
  email: ['Email', 160],
  address: ['Address', 500],
  city: ['City', 80],
  pincode: ['Pincode', 12],
  gstin: ['GSTIN', 15],
  contact_name: ['Contact name', 120],
  contact_designation: ['Designation', 80],
  contact_phone: ['Contact phone', 30],
  contact_email: ['Contact email', 160],
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Turns parsed CSV into customer rows ready to import, plus the rows that cannot be imported and why. */
export function planImport(cells: string[][], team: TeamMember[]): ImportPlan<ImportRow> {
  const reps = team.filter((m) => m.active);
  return planRows(cells, ALIASES, (get) => readRow(get, reps));
}

function readRow(get: CellReader<Field>, reps: TeamMember[]): ImportRow | string {
  const name = get('name');
  if (!name) return 'Name is missing.';
  const long = tooLong(get, LIMITS);
  if (long) return long;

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
