import { inject } from '@angular/core';
import type { CanActivateFn } from '@angular/router';
import { Router } from '@angular/router';

import type { AppRole } from './auth.service';
import { AuthService } from './auth.service';
import type { ModuleKey } from './settings';

/** Only signed-in users with an active profile get in; others go to /login. */
export const authGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  await auth.ready();
  return auth.profile() ? true : router.parseUrl('/login');
};

/** Login and sign-up pages: signed-in users go straight to their home page. */
export const guestGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  await auth.ready();
  return auth.profile() ? router.parseUrl(auth.homePath()) : true;
};

/**
 * Hides pages from roles that should not see them. This is for navigation only:
 * the real permission checks are the database RLS policies.
 */
export function roleGuard(...roles: AppRole[]): CanActivateFn {
  return async () => {
    const auth = inject(AuthService);
    const router = inject(Router);
    await auth.ready();
    const role = auth.role();
    if (role && roles.includes(role)) return true;
    return router.parseUrl(auth.homePath());
  };
}

/** Sends /app to the signed-in user's own dashboard. */
export const roleHomeGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  await auth.ready();
  return router.parseUrl(auth.homePath());
};

/** Pages of a module the company switched off send people home. The database refuses new records too. */
export function moduleGuard(key: ModuleKey): CanActivateFn {
  return async () => {
    const auth = inject(AuthService);
    const router = inject(Router);
    await auth.ready();
    return auth.profile()?.settings.modules[key] === false ? router.parseUrl(auth.homePath()) : true;
  };
}
