// ai-wording: rewrites one pending visit follow-up (summary + WhatsApp draft) with Claude.
// Runs on Supabase Edge Functions (Deno). Holds ANTHROPIC_API_KEY and the service_role key; neither reaches the app.
// Flow: the rep's app calls this with their own login -> the database checks it is their follow-up, AI wording
// is on and the company is under its monthly limit (ai_followup_input) -> Claude rewrites the texts from the facts
// -> drafts that invent amounts or order numbers are thrown away -> set_ai_draft stores text, tokens and cost.
// Nothing is sent to the shop: the rep still reviews and sends the message from their own WhatsApp.
import Anthropic from 'npm:@anthropic-ai/sdk@0';
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';

import type { AiInput } from './draft.ts';
import { costInr, DRAFT_SCHEMA, factsKept, MODEL, parseDraft, SYSTEM_PROMPT, userPrompt } from './draft.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const ANTHROPIC_API_KEY = Deno.env.get('ANTHROPIC_API_KEY') ?? '';
const USD_INR = Number(Deno.env.get('USD_INR') ?? '88');

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return reply(405, { error: 'Method not allowed.' });
  if (!SUPABASE_URL || !ANON_KEY || !SERVICE_KEY) return reply(500, { error: 'Server is not configured.' });
  if (!ANTHROPIC_API_KEY) return reply(200, { done: false, reason: 'AI is not set up yet' });

  const body = (await req.json().catch(() => null)) as { suggestionId?: unknown } | null;
  const suggestionId = typeof body?.suggestionId === 'string' ? body.suggestionId : '';
  if (!/^[0-9a-f-]{36}$/i.test(suggestionId)) return reply(400, { error: 'Invalid request.' });

  // 1. As the caller: is this their follow-up, is AI on, is there budget left? (RLS + checks in the database.)
  const asCaller = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    auth: { persistSession: false },
  });
  const { data: gate, error: gateError } = await asCaller.rpc('ai_followup_input', { p_suggestion: suggestionId });
  if (gateError) return reply(403, { error: 'Not your follow-up.' });
  const g = gate as { allowed: boolean; reason?: string } & Partial<AiInput>;
  if (!g.allowed || !g.facts || !g.company || !g.rep) return reply(200, { done: false, reason: g.reason ?? 'not allowed' });
  const input: AiInput = { company: g.company, rep: g.rep, facts: g.facts };

  // 2. Ask Claude for the two texts as JSON. Low effort: this is a short rewrite, not a hard problem.
  const anthropic = new Anthropic({ apiKey: ANTHROPIC_API_KEY });
  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
  let message: Anthropic.Beta.BetaMessage;
  try {
    message = await anthropic.beta.messages.create({
      model: MODEL,
      max_tokens: 2000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: { type: 'json_schema', schema: DRAFT_SCHEMA } },
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content: userPrompt(input) }],
    });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return reply(200, { done: false, reason: 'AI is busy, template kept' });
    if (e instanceof Anthropic.APIError) return reply(200, { done: false, reason: `AI error ${e.status}, template kept` });
    return reply(200, { done: false, reason: 'AI unreachable, template kept' });
  }

  const cost = costInr(message.usage.input_tokens, message.usage.output_tokens, USD_INR);
  const text = message.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
  const draft = message.stop_reason === 'refusal' ? null : parseDraft(text);
  const keep = draft !== null && factsKept(input.facts, draft);

  // 3. Store the new texts (or only the cost, when the draft was thrown away).
  const { error: saveError } = await admin.rpc('set_ai_draft', {
    p_suggestion: suggestionId,
    p_summary: keep ? draft.summary : null,
    p_message: keep ? draft.message : null,
    p_input_tokens: message.usage.input_tokens,
    p_output_tokens: message.usage.output_tokens,
    p_cost_inr: cost,
  });
  if (saveError) return reply(200, { done: false, reason: 'Could not save the AI draft, template kept' });
  return reply(200, keep ? { done: true } : { done: false, reason: 'AI draft did not match the facts, template kept' });
});
