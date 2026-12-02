import type { PlanStop } from './agents.service';
import { friendlyAgentError, whatsappLink } from './agents.service';
import { moveStop } from './assistant.page';

const stop = (name: string): PlanStop => ({ customerId: name, name, reasons: [], score: 1, lat: null, lng: null });

describe('assistants', () => {
  it('builds a WhatsApp link with the message, for Indian numbers', () => {
    expect(whatsappLink('98450 11111', 'Hi & thanks')).toBe('https://wa.me/919845011111?text=Hi%20%26%20thanks');
    expect(whatsappLink('098450 11111', 'x')).toBe('https://wa.me/919845011111?text=x');
    expect(whatsappLink('+91 98450 11111', 'x')).toBe('https://wa.me/919845011111?text=x');
    expect(whatsappLink('12345', 'x')).toBeNull();
    expect(whatsappLink(null, 'x')).toBeNull();
  });

  it('moves stops up and down without falling off the ends', () => {
    const s = [stop('a'), stop('b'), stop('c')];
    expect(moveStop(s, 0, 1).map((x) => x.name)).toEqual(['b', 'a', 'c']);
    expect(moveStop(s, 2, -1).map((x) => x.name)).toEqual(['a', 'c', 'b']);
    expect(moveStop(s, 0, -1)).toBe(s);
    expect(moveStop(s, 2, 1)).toBe(s);
  });

  it('turns server errors into plain messages', () => {
    expect(friendlyAgentError('this follow-up was already sent')).toBe('Someone already dealt with this. Refresh.');
    expect(friendlyAgentError('keep at least one shop in the plan')).toBe('Keep at least one shop in the plan.');
    expect(friendlyAgentError('plan not found')).toBe('This is not yours to decide, or it was removed.');
  });
});
