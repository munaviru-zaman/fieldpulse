import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { ActivatedRouteSnapshot, CanActivateFn, RouterStateSnapshot } from '@angular/router';
import { provideRouter, UrlTree } from '@angular/router';

import type { AppRole } from './auth.service';
import { AuthService } from './auth.service';
import { authGuard, guestGuard, roleGuard, roleHomeGuard } from './guards';

const HOME: Record<AppRole, string> = { admin: '/app/admin', manager: '/app/manager', rep: '/app/rep' };

function withRole(role: AppRole | null) {
  const profile = signal(role ? { role } : null);
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      {
        provide: AuthService,
        useValue: {
          ready: async () => undefined,
          profile,
          role: () => role,
          homePath: () => (role ? HOME[role] : '/login'),
        },
      },
    ],
  });
}

async function run(guard: CanActivateFn): Promise<string | true> {
  const result = await TestBed.runInInjectionContext(() =>
    guard({} as ActivatedRouteSnapshot, {} as RouterStateSnapshot),
  );
  if (result === true) return true;
  if (result instanceof UrlTree) return result.toString();
  throw new Error(`unexpected guard result: ${String(result)}`);
}

describe('guards', () => {
  it('authGuard sends signed-out users to /login', async () => {
    withRole(null);
    expect(await run(authGuard)).toBe('/login');
  });

  it('authGuard lets signed-in users in', async () => {
    withRole('rep');
    expect(await run(authGuard)).toBe(true);
  });

  it('guestGuard sends signed-in users to their home page', async () => {
    withRole('manager');
    expect(await run(guestGuard)).toBe('/app/manager');
  });

  it('roleGuard blocks other roles and redirects them home', async () => {
    withRole('rep');
    expect(await run(roleGuard('admin'))).toBe('/app/rep');
    expect(await run(roleGuard('rep'))).toBe(true);
  });

  it('roleHomeGuard picks the dashboard for the role', async () => {
    withRole('admin');
    expect(await run(roleHomeGuard)).toBe('/app/admin');
  });
});
