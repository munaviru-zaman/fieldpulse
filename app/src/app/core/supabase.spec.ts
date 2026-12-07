import { describe, expect, it } from 'vitest';

import { readAuthLink } from './supabase';

describe('readAuthLink', () => {
  it('accepts an invite or password-reset link', () => {
    expect(readAuthLink('#access_token=t&refresh_token=r&type=invite')).toEqual({ kind: 'invite' });
    expect(readAuthLink('#access_token=t&refresh_token=r&type=recovery')).toEqual({ kind: 'invite' });
  });

  it('reports a failed or expired link', () => {
    const hash = '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired';
    expect(readAuthLink(hash)).toEqual({ kind: 'error', message: 'Email link is invalid or has expired' });
  });

  it('treats no link, or a link of another type, as none', () => {
    expect(readAuthLink('')).toEqual({ kind: 'none' });
    expect(readAuthLink('#access_token=t&type=signup')).toEqual({ kind: 'none' });
    expect(readAuthLink('#type=invite')).toEqual({ kind: 'none' });
  });
});
