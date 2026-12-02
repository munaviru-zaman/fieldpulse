import { expect, test } from '@playwright/test';

import { openModal, pickOption, shot, signIn } from './helpers';
import type { FakeLead, SupabaseMock } from './supabase-mock';
import { mockSupabase, USERS } from './supabase-mock';

let mock: SupabaseMock;

function seedLead(name: string, extra: Partial<FakeLead> = {}): FakeLead {
  const now = new Date().toISOString();
  const l: FakeLead = {
    id: `b0000000-0000-4000-8000-00000000000${mock.leads().length + 1}`,
    companyName: 'Acme Traders',
    name,
    business: null,
    phone: null,
    email: null,
    city: null,
    source: null,
    notes: null,
    status: 'new',
    owner_id: null,
    deal_value: null,
    expected_close: null,
    next_follow_up: null,
    lost_reason: null,
    converted_customer_id: null,
    created_at: now,
    updated_at: now,
    ...extra,
  };
  mock.leads().push(l);
  mock.leadActivities().push({
    id: `e0000000-0000-4000-8000-00000000000${mock.leadActivities().length + 1}`,
    lead_id: l.id,
    actor_id: USERS.admin.id,
    kind: 'created',
    body: null,
    from_status: null,
    to_status: 'new',
    created_at: now,
  });
  return l;
}

const isoIn = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

test.beforeEach(async ({ page }) => {
  mock = await mockSupabase(page);
});

test('a rep adds a lead, follows up, adds a deal and converts it to a customer', async ({ page }) => {
  await signIn(page, USERS.rep, /\/app\/rep$/);
  await page.goto('/app/leads');
  await expect(page.getByText('No open leads')).toBeVisible();

  await page.getByRole('button', { name: 'New lead' }).click();
  const form = openModal(page);
  await form.getByLabel("Person's name").fill('Anil Menon');
  await form.getByLabel('Shop or business (optional)').fill('Menon Traders');
  // Same phone as an existing customer: refused with the customer's name.
  await form.getByLabel('Phone').fill('98450 11111');
  await form.getByLabel('City').fill('Aluva');
  await pickOption(page, 'Where did this lead come from?', 'Referral');
  await form.getByRole('button', { name: 'Add lead' }).click();
  await expect(form.getByRole('alert')).toHaveText('Sharma Stores is already a customer with this phone number.');
  await expect(form.locator('ion-select[label="Owner"]')).toHaveCount(0); // a rep's lead is always theirs

  await form.getByLabel('Phone').fill('98470 55555');
  await form.getByLabel('What do they need?').fill('Opening a second shop, wants a supplier for FMCG.');
  await form.getByRole('button', { name: 'Add lead' }).click();
  await expect(page).toHaveURL(/\/app\/leads\/b/);
  const lead = mock.leads()[0]!;
  expect(lead).toMatchObject({ name: 'Anil Menon', owner_id: USERS.rep.id, source: 'Referral', status: 'new' });

  // Lead 360: call and WhatsApp links, the stage, and the timeline.
  const who = page.getByRole('region', { name: 'Lead' });
  await expect(who.getByRole('link', { name: 'Call' })).toHaveAttribute('href', 'tel:98470 55555');
  await expect(who.getByRole('link', { name: 'WhatsApp' })).toHaveAttribute('href', 'https://wa.me/919847055555');

  // Log a call with a follow-up: a new lead becomes "Contacted".
  await page.getByRole('radio', { name: 'Call' }).click();
  await page.getByLabel('What was said?').fill('Wants the price list for 5 kg packs.');
  await page.getByRole('radio', { name: 'In 3 days' }).click();
  await page.getByRole('button', { name: 'Save to timeline' }).click();
  await expect(page.getByRole('radio', { name: 'Contacted' })).toHaveAttribute('aria-checked', 'true');
  expect(lead.next_follow_up).toBe(isoIn(3));
  const timeline = page.getByRole('list', { name: 'Timeline' });
  await expect(timeline.getByText('Ravi Kumar called')).toBeVisible();
  await expect(timeline.getByText('Wants the price list for 5 kg packs.')).toBeVisible();
  await expect(timeline.getByText('Ravi Kumar moved it from New to Contacted')).toBeVisible();

  // The deal step needs a value before "Proposal sent".
  await page.getByRole('radio', { name: 'Proposal sent' }).click();
  await expect(page.getByRole('alert')).toHaveText('Add the deal value first.');
  await page.getByLabel('Deal value (₹)').fill('125000');
  await page.getByLabel('Expected to close by').fill(isoIn(20));
  await page.getByRole('button', { name: 'Save deal' }).click();
  await expect(page.getByRole('region', { name: 'Deal' }).getByText('₹1,25,000')).toBeVisible();
  await page.getByRole('radio', { name: 'Proposal sent' }).click();
  await expect(page.getByRole('radio', { name: 'Proposal sent' })).toHaveAttribute('aria-checked', 'true');
  expect(lead).toMatchObject({ status: 'proposal', deal_value: 125000, expected_close: isoIn(20) });
  await shot(page, 'leads-detail');

  await page.goto('/app/leads');
  const list = page.getByRole('list', { name: 'Lead list' });
  await expect(list.getByRole('link', { name: /Anil Menon/ })).toContainText('Proposal sent');
  await expect(page.getByRole('region', { name: 'Pipeline' })).toContainText('₹1,25,000');
  await list.getByRole('link', { name: /Anil Menon/ }).click();

  // Convert: the business becomes a customer with the person as its contact.
  await page.getByRole('button', { name: 'Convert to customer' }).click();
  await page.locator('ion-alert').getByRole('button', { name: 'Convert' }).click();
  await expect(page).toHaveURL(/\/app\/customers\/c/);
  await expect(page.getByRole('heading', { name: 'Menon Traders' })).toBeVisible();
  const customer = mock.customers().find((c) => c.name === 'Menon Traders')!;
  expect(customer).toMatchObject({ assigned_to: USERS.rep.id, phone: '98470 55555', city: 'Aluva' });
  expect(mock.contacts().find((k) => k.customer_id === customer.id)?.name).toBe('Anil Menon');
  expect(lead).toMatchObject({ status: 'won', converted_customer_id: customer.id, next_follow_up: null });

  await page.goto(`/app/leads/${lead.id}`);
  await expect(page.getByRole('region', { name: 'Converted' })).toContainText('now a customer');
  await expect(page.getByRole('button', { name: 'Convert to customer' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Edit lead' })).toHaveCount(0);
});

test("a manager sees the team's leads, assigns one, and marks one lost then reopens it", async ({ page }) => {
  seedLead('Walk-in Joseph', { phone: '90000 11111', next_follow_up: isoIn(-1) });
  const repLead = seedLead('Fatima', {
    business: 'Fatima Bakery',
    owner_id: USERS.rep.id,
    status: 'qualified',
    deal_value: 40000,
  });
  seedLead('Admin own', { owner_id: USERS.admin.id });
  await signIn(page, USERS.manager, /\/app\/manager$/);
  await page.goto('/app/leads');

  const list = page.getByRole('list', { name: 'Lead list' });
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await expect(list.getByRole('listitem').first()).toContainText('Walk-in Joseph');
  await expect(list.getByRole('listitem').first()).toContainText('Follow-up overdue');
  await expect(list.getByRole('listitem').first()).toContainText('Not assigned');
  await expect(list.getByRole('link', { name: /Fatima/ })).toContainText('Ravi Kumar');
  await expect(page.getByRole('region', { name: 'Pipeline' })).toContainText('₹40,000');
  await expect(page.getByRole('region', { name: 'Pipeline' })).toContainText('1 follow-up due');
  await shot(page, 'leads-list');

  // Assign the walk-in to Ravi.
  await list.getByRole('link', { name: /Walk-in Joseph/ }).click();
  await page.getByRole('button', { name: 'Edit lead' }).click();
  await pickOption(page, 'Owner', 'Ravi Kumar');
  await openModal(page).getByRole('button', { name: 'Save changes' }).click();
  await expect(
    page.getByRole('list', { name: 'Timeline' }).getByText('Manu Nair gave the lead to Ravi Kumar'),
  ).toBeVisible();
  expect(mock.leads()[0]!.owner_id).toBe(USERS.rep.id);

  // Mark Fatima lost, with a reason; then reopen.
  await page.goto(`/app/leads/${repLead.id}`);
  await page.getByRole('button', { name: 'Mark lost' }).click();
  const alert = page.locator('ion-alert');
  await alert.getByLabel('Reason').fill('Chose a cheaper local supplier');
  await alert.getByRole('button', { name: 'Mark lost' }).click();
  await expect(page.getByRole('region', { name: 'Lost' })).toContainText('Chose a cheaper local supplier');
  expect(repLead).toMatchObject({ status: 'lost', lost_reason: 'Chose a cheaper local supplier' });

  await page.getByRole('button', { name: 'Reopen' }).click();
  await expect(page.getByRole('radio', { name: 'Contacted' })).toHaveAttribute('aria-checked', 'true');
  expect(repLead).toMatchObject({ status: 'contacted', lost_reason: null });

  await page.goto('/app/leads');
  await page.locator('ion-segment-button[value="lost"]').click();
  await expect(page.getByText('No lost leads yet.')).toBeVisible();
});

test('a rep only sees their own leads and gets a plain message for a duplicate', async ({ page }) => {
  seedLead('Someone else', { phone: '91234 56789', owner_id: USERS.admin.id });
  seedLead('Mine', { owner_id: USERS.rep.id });
  await signIn(page, USERS.rep, /\/app\/rep$/);
  await page.goto('/app/leads');
  const list = page.getByRole('list', { name: 'Lead list' });
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(list).toContainText('Mine');

  await page.getByRole('button', { name: 'New lead' }).click();
  const form = openModal(page);
  await form.getByLabel("Person's name").fill('Copy');
  await form.getByLabel('Phone').fill('+91 91234 56789');
  await form.getByRole('button', { name: 'Add lead' }).click();
  await expect(form.getByRole('alert')).toHaveText(
    'Another rep already has a lead with this phone number. Ask your manager.',
  );
  expect(mock.leads()).toHaveLength(2);
});
