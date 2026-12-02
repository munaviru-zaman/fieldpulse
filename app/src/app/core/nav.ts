import type { AppRole } from './auth.service';

export interface NavItem {
  label: string;
  icon: string;
  /** Null until the module is built; shown as "Soon". */
  path: string | null;
}

const soon = (label: string, icon: string): NavItem => ({ label, icon, path: null });

export const NAV: Record<AppRole, NavItem[]> = {
  admin: [
    { label: 'Dashboard', icon: 'grid-outline', path: '/app/admin' },
    { label: 'Team', icon: 'people-outline', path: '/app/team' },
    { label: 'Customers', icon: 'storefront-outline', path: '/app/customers' },
    { label: 'Products', icon: 'cube-outline', path: '/app/products' },
    { label: 'Visit plans', icon: 'map-outline', path: '/app/plans' },
    { label: 'Visits', icon: 'location-outline', path: '/app/visits' },
    { label: 'Orders', icon: 'cart-outline', path: '/app/orders' },
    soon('Collections', 'wallet-outline'),
    soon('Leads', 'funnel-outline'),
    soon('Reports', 'bar-chart-outline'),
    soon('Settings', 'settings-outline'),
  ],
  manager: [
    { label: 'Dashboard', icon: 'grid-outline', path: '/app/manager' },
    { label: 'Visit plans', icon: 'map-outline', path: '/app/plans' },
    { label: 'Visits', icon: 'location-outline', path: '/app/visits' },
    { label: 'Team', icon: 'people-outline', path: '/app/team' },
    { label: 'Customers', icon: 'storefront-outline', path: '/app/customers' },
    { label: 'Products', icon: 'cube-outline', path: '/app/products' },
    { label: 'Orders', icon: 'cart-outline', path: '/app/orders' },
    soon('Collections', 'wallet-outline'),
    soon('Leads', 'funnel-outline'),
    soon('Reports', 'bar-chart-outline'),
  ],
  rep: [
    { label: 'Today', icon: 'today-outline', path: '/app/rep' },
    { label: 'My route', icon: 'location-outline', path: '/app/route' },
    { label: 'Customers', icon: 'storefront-outline', path: '/app/customers' },
    { label: 'Products', icon: 'cube-outline', path: '/app/products' },
    { label: 'Orders', icon: 'cart-outline', path: '/app/orders' },
    soon('Collections', 'wallet-outline'),
    soon('Leads', 'funnel-outline'),
  ],
};
