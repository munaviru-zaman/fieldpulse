import type { Routes } from '@angular/router';

import { authGuard, guestGuard, roleGuard, roleHomeGuard } from './core/guards';

export const routes: Routes = [
  {
    path: 'login',
    canActivate: [guestGuard],
    loadComponent: () => import('./auth/login.page').then((m) => m.LoginPage),
  },
  {
    path: 'signup',
    canActivate: [guestGuard],
    loadComponent: () => import('./auth/signup.page').then((m) => m.SignupPage),
  },
  {
    path: 'app',
    canActivate: [authGuard],
    loadComponent: () => import('./shell/shell.page').then((m) => m.ShellPage),
    children: [
      {
        path: 'admin',
        canActivate: [roleGuard('admin')],
        loadComponent: () => import('./dashboard/dashboard.page').then((m) => m.DashboardPage),
      },
      {
        path: 'manager',
        canActivate: [roleGuard('manager')],
        loadComponent: () => import('./dashboard/dashboard.page').then((m) => m.DashboardPage),
      },
      {
        path: 'rep',
        canActivate: [roleGuard('rep')],
        loadComponent: () => import('./dashboard/dashboard.page').then((m) => m.DashboardPage),
      },
      { path: '', pathMatch: 'full', canActivate: [roleHomeGuard], children: [] },
    ],
  },
  { path: '', pathMatch: 'full', redirectTo: 'app' },
  { path: '**', redirectTo: 'app' },
];
