import type { AppRole } from './auth.service';
import type { ModuleKey } from './settings';

export interface NavItem {
  label: string;
  icon: string;
  /** Null until the module is built; shown as "Soon". */
  path: string | null;
  /** Shown in the phone's bottom tab bar (at most three per role; "More" opens the rest). */
  tab?: boolean;
  /** Hidden when the company switches this module off in Settings. */
  module?: ModuleKey;
}

const soon = (label: string, icon: string): NavItem => ({ label, icon, path: null });

export const NAV: Record<AppRole, NavItem[]> = {
  admin: [
    { label: 'Dashboard', icon: 'grid-outline', path: '/app/admin', tab: true },
    { label: 'Team', icon: 'people-outline', path: '/app/team' },
    { label: 'Customers', icon: 'storefront-outline', path: '/app/customers', tab: true },
    { label: 'Products', icon: 'cube-outline', path: '/app/products' },
    { label: 'Visit plans', icon: 'map-outline', path: '/app/plans' },
    { label: 'Visits', icon: 'location-outline', path: '/app/visits' },
    { label: 'Orders', icon: 'cart-outline', path: '/app/orders', tab: true, module: 'orders' },
    { label: 'Collections', icon: 'wallet-outline', path: '/app/collections', module: 'collections' },
    { label: 'Leads', icon: 'funnel-outline', path: '/app/leads', module: 'leads' },
    soon('Reports', 'bar-chart-outline'),
    { label: 'Settings', icon: 'settings-outline', path: '/app/settings' },
  ],
  manager: [
    { label: 'Dashboard', icon: 'grid-outline', path: '/app/manager', tab: true },
    { label: 'Visit plans', icon: 'map-outline', path: '/app/plans', tab: true },
    { label: 'Visits', icon: 'location-outline', path: '/app/visits' },
    { label: 'Team', icon: 'people-outline', path: '/app/team' },
    { label: 'Customers', icon: 'storefront-outline', path: '/app/customers' },
    { label: 'Products', icon: 'cube-outline', path: '/app/products' },
    { label: 'Orders', icon: 'cart-outline', path: '/app/orders', tab: true, module: 'orders' },
    { label: 'Collections', icon: 'wallet-outline', path: '/app/collections', module: 'collections' },
    { label: 'Leads', icon: 'funnel-outline', path: '/app/leads', module: 'leads' },
    soon('Reports', 'bar-chart-outline'),
  ],
  rep: [
    { label: 'Today', icon: 'today-outline', path: '/app/rep', tab: true },
    { label: 'My route', icon: 'location-outline', path: '/app/route' },
    { label: 'Customers', icon: 'storefront-outline', path: '/app/customers', tab: true },
    { label: 'Products', icon: 'cube-outline', path: '/app/products' },
    { label: 'Orders', icon: 'cart-outline', path: '/app/orders', tab: true, module: 'orders' },
    { label: 'Collections', icon: 'wallet-outline', path: '/app/collections', module: 'collections' },
    { label: 'Leads', icon: 'funnel-outline', path: '/app/leads', module: 'leads' },
  ],
};
