import { parseCsv } from '../core/csv';
import type { TeamMember } from '../team/team.service';

import { CSV_TEMPLATE, planImport } from './csv';
import { directionsUrl, friendly, searchTerm, whatsappNumber } from './customers.service';

const ravi: TeamMember = {
  userId: 'rep-1',
  fullName: 'Ravi Kumar',
  email: 'ravi@acme.test',
  phone: null,
  role: 'rep',
  managerId: null,
  active: true,
  invitedAt: null,
  joinedAt: '2026-12-01T00:00:00Z',
};

describe('parseCsv', () => {
  it('handles quotes, escaped quotes, CRLF, a BOM and blank lines', () => {
    const text =
      String.fromCharCode(0xfeff) + 'Name,Address\r\n"Sharma, Stores","12 ""MG"" Road\nKochi"\r\n\r\nGupta,\n';
    expect(parseCsv(text)).toEqual([
      ['Name', 'Address'],
      ['Sharma, Stores', '12 "MG" Road\nKochi'],
      ['Gupta', ''],
    ]);
  });

  it('detects semicolon-separated files', () => {
    expect(parseCsv('Name;City\nA;Kochi')).toEqual([
      ['Name', 'City'],
      ['A', 'Kochi'],
    ]);
  });
});

describe('planImport', () => {
  it('reads the template, matching the rep by email', () => {
    const plan = planImport(parseCsv(CSV_TEMPLATE.replace('ravi@yourcompany.com', 'RAVI@acme.test')), [ravi]);
    expect(plan.problems).toEqual([]);
    expect(plan.ignoredColumns).toEqual([]);
    expect(plan.rows[0]).toEqual(
      expect.objectContaining({
        name: 'Sharma Stores',
        address: '12 MG Road, Near Bus Stand',
        gstin: '32ABCDE1234F1Z5',
        lat: 9.9312,
        lng: 76.2673,
        assigned_to: 'rep-1',
        contact_name: 'Rakesh Sharma',
        contact_designation: 'Owner',
      }),
    );
  });

  it('understands common header names and lists unknown ones', () => {
    const plan = planImport(parseCsv('Shop Name,Mobile No,Town,Credit Limit\nA1 Stores,98450 11111,Kochi,5000'), []);
    expect(plan.rows[0]).toEqual(expect.objectContaining({ name: 'A1 Stores', phone: '98450 11111', city: 'Kochi' }));
    expect(plan.ignoredColumns).toEqual(['Credit Limit']);
  });

  it('reports bad rows by line number and keeps the good ones', () => {
    const csv = [
      'Name,Email,Latitude,Longitude,Rep',
      'Good,,,,',
      ',x@y.com,,,',
      'Bad mail,not-an-email,,,',
      'Half pin,,9.9,,',
      'Ghost rep,,,,Nobody',
    ].join('\n');
    const plan = planImport(parseCsv(csv), [ravi]);
    expect(plan.rows.map((r) => r.name)).toEqual(['Good']);
    expect(plan.problems.map((p) => p.line)).toEqual([3, 4, 5, 6]);
    expect(plan.problems[0]?.message).toBe('Name is missing.');
    expect(plan.problems[3]?.message).toContain('Nobody');
  });

  it('needs a Name column', () => {
    const plan = planImport(parseCsv('Phone\n123'), []);
    expect(plan.rows).toEqual([]);
    expect(plan.problems[0]?.message).toContain('No "Name" column');
  });
});

describe('customer helpers', () => {
  it('builds WhatsApp numbers with the India code', () => {
    expect(whatsappNumber('98450 11111')).toBe('919845011111');
    expect(whatsappNumber('098450 11111')).toBe('919845011111');
    expect(whatsappNumber('+971 50 123 4567')).toBe('971501234567');
    expect(whatsappNumber('12345')).toBeNull();
    expect(whatsappNumber(null)).toBeNull();
  });

  it('builds directions from the pin, else the address', () => {
    expect(directionsUrl({ name: 'A', lat: 9.9, lng: 76.2, address: null, city: null })).toContain(
      'destination=9.9,76.2',
    );
    expect(directionsUrl({ name: 'A', lat: null, lng: null, address: '12 MG Road', city: 'Kochi' })).toContain(
      encodeURIComponent('A, 12 MG Road, Kochi'),
    );
    expect(directionsUrl({ name: 'A', lat: null, lng: null, address: null, city: null })).toBeNull();
  });

  it('strips filter syntax from search text and explains database errors', () => {
    expect(searchTerm(' ab,c(d)* ')).toBe('ab c d');
    expect(friendly('new row violates row-level security policy')).toContain('permission');
  });
});
