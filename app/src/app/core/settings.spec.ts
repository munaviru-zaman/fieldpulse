import { stageLabels } from '../leads/leads.service';

import type { CustomField } from './settings';
import {
  cleanCustom,
  customLines,
  customProblem,
  DEFAULT_SETTINGS,
  fieldKey,
  listAddProblem,
  readSettings,
  writeSettings,
} from './settings';

const FIELDS: CustomField[] = [
  { key: 'size', label: 'Shop size', type: 'dropdown', options: ['Small', 'Large'], required: true },
  { key: 'buy', label: 'Monthly purchase', type: 'number', required: false },
  { key: 'since', label: 'Customer since', type: 'date', required: false },
];

describe('company settings', () => {
  it('fills in defaults for a company that never saved settings', () => {
    expect(readSettings({}, null)).toEqual(DEFAULT_SETTINGS);
    expect(readSettings(null, 'VAT').taxLabel).toBe('VAT');
  });

  it('reads what the database stored and writes it back the same way', () => {
    const stored = {
      modules: { leads: false, orders: true, collections: true },
      rules: { collections_need_approval: false, visit_photo_required: true },
      lists: {
        customer_categories: ['Kirana'],
        lead_sources: ['Walk-in'],
        visit_outcomes: ['Order taken'],
        payment_methods: ['Cash', 'Bitcoin'],
        lead_stage_names: { new: 'Fresh' },
      },
      custom_fields: { customers: FIELDS, leads: [], visits: [] },
    };
    const s = readSettings(stored, 'GST');
    expect(s.modules.leads).toBe(false);
    expect(s.rules).toEqual({ collectionsNeedApproval: false, visitPhotoRequired: true });
    expect(s.lists.paymentMethods).toEqual(['Cash']); // unknown methods dropped
    const back = writeSettings(s) as { custom_fields: { customers: { options?: string[] }[] } };
    expect(back.custom_fields.customers[0]?.options).toEqual(['Small', 'Large']);
    expect('options' in (back.custom_fields.customers[1] ?? {})).toBe(false);
  });

  it('makes stable, unique field keys from names', () => {
    expect(fieldKey('Shop size', [])).toBe('shop_size');
    expect(fieldKey('Shop size!', ['shop_size'])).toBe('shop_size_2');
    expect(fieldKey('2nd phone', [])).toBe('f_2nd_phone');
    expect(fieldKey('दुकान', [])).toBe('f');
  });

  it('refuses empty, duplicate and over-long list items', () => {
    expect(listAddProblem(['Retailer'], '  ')).toMatch(/Type a name/);
    expect(listAddProblem(['Retailer'], ' retailer ')).toMatch(/already in the list/);
    expect(listAddProblem([], 'x'.repeat(61))).toMatch(/60 characters/);
    expect(listAddProblem(['Retailer'], 'Pharmacy')).toBeNull();
  });

  it('checks custom values: required, numbers, choices', () => {
    expect(customProblem(FIELDS, {})).toBe('Fill in "Shop size".');
    expect(customProblem(FIELDS, { size: 'Huge' })).toBe('Pick a choice for "Shop size".');
    expect(customProblem(FIELDS, { size: 'Small', buy: '12k' })).toBe('"Monthly purchase" must be a number.');
    expect(customProblem(FIELDS, { size: 'Small', buy: '12000' })).toBeNull();
  });

  it('cleans values before saving and keeps values of removed fields', () => {
    expect(
      cleanCustom(FIELDS, { size: 'Small', buy: ' 1200 ', since: '', junk: 'x' }, { old: 'kept', size: 'Large' }),
    ).toEqual({
      old: 'kept',
      size: 'Small',
      buy: 1200,
    });
  });

  it('shows custom values as label and value lines', () => {
    expect(customLines(FIELDS, { size: 'Large', buy: 125000, since: '2026-01-15', gone: 'x' })).toEqual([
      { label: 'Shop size', value: 'Large' },
      { label: 'Monthly purchase', value: '1,25,000' },
      { label: 'Customer since', value: '15 Jan 2026' },
    ]);
  });

  it('uses the company names for lead stages', () => {
    const names = stageLabels({ new: 'Fresh', lost: '  ' });
    expect(names.new).toBe('Fresh');
    expect(names.lost).toBe('Lost');
    expect(names.proposal).toBe('Proposal sent');
  });
});
