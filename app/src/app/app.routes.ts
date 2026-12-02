import type { Routes } from '@angular/router';

import { BillImporter } from './collections/bill-importer';
import { authGuard, guestGuard, moduleGuard, roleGuard, roleHomeGuard } from './core/guards';
import { CustomerImporter } from './customers/customer-importer';
import { ProductImporter } from './products/product-importer';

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
    // Opened from the invite email; the page itself checks the link's session.
    path: 'set-password',
    loadComponent: () => import('./auth/set-password.page').then((m) => m.SetPasswordPage),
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
        loadComponent: () => import('./plans/today.page').then((m) => m.TodayPage),
      },
      {
        path: 'team',
        canActivate: [roleGuard('admin', 'manager')],
        loadComponent: () => import('./team/team.page').then((m) => m.TeamPage),
      },
      {
        path: 'customers',
        loadComponent: () => import('./customers/customers.page').then((m) => m.CustomersPage),
      },
      {
        path: 'customers/import',
        canActivate: [roleGuard('admin', 'manager')],
        data: { importer: CustomerImporter },
        loadComponent: () => import('./import/import.page').then((m) => m.ImportPage),
      },
      {
        path: 'customers/:id',
        loadComponent: () => import('./customers/customer-detail.page').then((m) => m.CustomerDetailPage),
      },
      {
        path: 'collections',
        canActivate: [moduleGuard('collections')],
        loadComponent: () => import('./collections/collections.page').then((m) => m.CollectionsPage),
      },
      {
        path: 'collections/import',
        canActivate: [roleGuard('admin'), moduleGuard('collections')],
        data: { importer: BillImporter },
        loadComponent: () => import('./import/import.page').then((m) => m.ImportPage),
      },
      {
        path: 'leads',
        canActivate: [moduleGuard('leads')],
        loadComponent: () => import('./leads/leads.page').then((m) => m.LeadsPage),
      },
      {
        path: 'leads/:id',
        canActivate: [moduleGuard('leads')],
        loadComponent: () => import('./leads/lead-detail.page').then((m) => m.LeadDetailPage),
      },
      {
        path: 'assistant',
        canActivate: [roleGuard('admin', 'manager')],
        loadComponent: () => import('./agents/assistant.page').then((m) => m.AssistantPage),
      },
      {
        path: 'reports',
        loadComponent: () => import('./reports/reports.page').then((m) => m.ReportsPage),
      },
      {
        path: 'settings',
        canActivate: [roleGuard('admin')],
        loadComponent: () => import('./settings/settings.page').then((m) => m.SettingsPage),
      },
      {
        path: 'products',
        loadComponent: () => import('./products/products.page').then((m) => m.ProductsPage),
      },
      {
        path: 'products/import',
        canActivate: [roleGuard('admin', 'manager')],
        data: { importer: ProductImporter },
        loadComponent: () => import('./import/import.page').then((m) => m.ImportPage),
      },
      {
        path: 'plans',
        canActivate: [roleGuard('admin', 'manager')],
        loadComponent: () => import('./plans/plans.page').then((m) => m.PlansPage),
      },
      {
        path: 'plans/:repId/:date',
        canActivate: [roleGuard('admin', 'manager')],
        loadComponent: () => import('./plans/plan-editor.page').then((m) => m.PlanEditorPage),
      },
      {
        path: 'visits',
        canActivate: [roleGuard('admin', 'manager')],
        loadComponent: () => import('./visits/visits.page').then((m) => m.VisitsPage),
      },
      {
        path: 'visits/:repId/:date',
        canActivate: [roleGuard('admin', 'manager')],
        loadComponent: () => import('./visits/route.page').then((m) => m.RoutePage),
      },
      {
        path: 'route',
        loadComponent: () => import('./visits/route.page').then((m) => m.RoutePage),
      },
      {
        path: 'orders',
        canActivate: [moduleGuard('orders')],
        loadComponent: () => import('./orders/orders.page').then((m) => m.OrdersPage),
      },
      {
        path: 'orders/new',
        canActivate: [moduleGuard('orders')],
        loadComponent: () => import('./orders/new-order.page').then((m) => m.NewOrderPage),
      },
      {
        path: 'orders/:id',
        canActivate: [moduleGuard('orders')],
        loadComponent: () => import('./orders/order-detail.page').then((m) => m.OrderDetailPage),
      },
      { path: '', pathMatch: 'full', canActivate: [roleHomeGuard], children: [] },
    ],
  },
  { path: '', pathMatch: 'full', redirectTo: 'app' },
  { path: '**', redirectTo: 'app' },
];
