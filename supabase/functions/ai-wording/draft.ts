// Pure helpers for the ai-wording function: the prompt, reading the reply, and the safety checks.
// No Deno or network APIs here, so they run under Node's test runner too (supabase/tests/ai-wording.test.mjs).

export interface FollowupFacts {
  summary: string;
  message: string;
  customer_name: string;
  contact_name: string | null;
  outcome: string | null;
  order_no: number | null;
  order_total: number | null;
  collected: number | null;
  due: number | null;
}

export interface AiInput {
  company: string;
  rep: string;
  facts: FollowupFacts;
}

export interface Draft {
  summary: string;
  message: string;
}

export const MODEL = 'claude-opus-5-5';
/** USD per million tokens for MODEL (input, output); see docs/agents-setup.md. */
export const PRICE_PER_MTOK = { input: 4, output: 20 };

export const SYSTEM_PROMPT = `You rewrite two short texts for a field sales rep of an Indian distributor.

You get the facts of one shop visit and two template texts written from those facts:
1. "summary": a note for the rep's manager.
2. "message": a WhatsApp message the rep may send to the shop owner.

Rewrite both so they read naturally, in polite Indian English.
- Use only the facts given. Do not add products, discounts, delivery dates, promises or amounts that are not in the facts.
- Keep every rupee amount, order number and name exactly as written in the templates.
- summary: plain and factual, at most 400 characters.
- message: warm and brief, at most 600 characters, no emojis, end with the same sign-off line as the template.
Reply with JSON only: {"summary": "...", "message": "..."}.`;

export const DRAFT_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    message: { type: 'string' },
  },
  required: ['summary', 'message'],
  additionalProperties: false,
} as const;

/** The user turn: the facts as JSON. The shop's phone number is never included (the database leaves it out). */
export function userPrompt(input: AiInput): string {
  return JSON.stringify({ company: input.company, rep: input.rep, facts: input.facts });
}

/** Reads the model's JSON reply; null when it is not two non-empty strings of sane length. */
export function parseDraft(text: string): Draft | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const summary = typeof r['summary'] === 'string' ? r['summary'].trim() : '';
  const message = typeof r['message'] === 'string' ? r['message'].trim() : '';
  if (!summary || !message || summary.length > 1500 || message.length > 1500) return null;
  return { summary, message };
}

const AMOUNTS = /₹\s?[\d,]+(?:\.\d+)?/g;
const ORDER_NOS = /#\d+/g;
const norm = (s: string) => s.replace(/\s/g, '');

/**
 * True when the draft introduces no rupee amount or order number that the templates don't contain,
 * and keeps every one the template message had. A draft that fails is thrown away.
 */
export function factsKept(facts: FollowupFacts, draft: Draft): boolean {
  const known = new Set([...`${facts.summary} ${facts.message}`.matchAll(AMOUNTS)].map((m) => norm(m[0])));
  const knownOrders = new Set([...`${facts.summary} ${facts.message}`.matchAll(ORDER_NOS)].map((m) => m[0]));
  for (const text of [draft.summary, draft.message]) {
    for (const m of text.matchAll(AMOUNTS)) if (!known.has(norm(m[0]))) return false;
    for (const m of text.matchAll(ORDER_NOS)) if (!knownOrders.has(m[0])) return false;
  }
  for (const m of facts.message.matchAll(AMOUNTS)) if (!norm(draft.message).includes(norm(m[0]))) return false;
  return true;
}

/** Cost of one call in rupees, rounded to paise. */
export function costInr(inputTokens: number, outputTokens: number, usdToInr: number): number {
  const usd = (inputTokens * PRICE_PER_MTOK.input + outputTokens * PRICE_PER_MTOK.output) / 1_000_000;
  return Math.round(usd * usdToInr * 100) / 100;
}
