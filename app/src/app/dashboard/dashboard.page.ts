import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { IonButtons, IonContent, IonHeader, IonMenuButton, IonTitle, IonToolbar } from '@ionic/angular';

import type { AppRole } from '../core/auth.service';
import { AuthService } from '../core/auth.service';

interface Kpi {
  label: string;
  hint: string;
}

interface DashboardContent {
  title: string;
  kpis: Kpi[];
  next: string[];
}

/** Placeholder content per role; real numbers arrive with each module's step. */
export const DASHBOARD: Record<AppRole, DashboardContent> = {
  admin: {
    title: 'Dashboard',
    kpis: [
      { label: 'Team members', hint: 'Managers and reps' },
      { label: 'Customers', hint: 'Active accounts' },
      { label: 'Orders this month', hint: 'All reps' },
      { label: 'Collections to approve', hint: 'Waiting for you' },
    ],
    next: ['Invite your managers and field reps', 'Import your customers from Excel', 'Add your products and prices'],
  },
  manager: {
    title: 'Dashboard',
    kpis: [
      { label: 'Reps in the field', hint: 'Checked in today' },
      { label: 'Visits done today', hint: 'Across your team' },
      { label: 'Orders today', hint: 'Your team' },
      { label: 'Collections to approve', hint: 'From your team' },
    ],
    next: ["Plan tomorrow's visits for each rep", 'Review visits and orders as they come in', 'Approve collections'],
  },
  rep: {
    title: 'Today',
    kpis: [
      { label: 'Visits planned', hint: 'On your route today' },
      { label: 'Visits done', hint: 'Checked in and out' },
      { label: 'Orders taken', hint: 'Today' },
      { label: 'Collected', hint: 'Today' },
    ],
    next: ["See today's route from your manager", 'Check in at each shop', 'Take orders and record payments'],
  },
};

@Component({
  selector: 'app-dashboard',
  templateUrl: 'dashboard.page.html',
  styleUrls: ['dashboard.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonHeader, IonToolbar, IonButtons, IonMenuButton, IonTitle, IonContent],
})
export class DashboardPage {
  private readonly auth = inject(AuthService);

  readonly profile = this.auth.profile;
  readonly content = computed(() => DASHBOARD[this.auth.role() ?? 'rep']);
  readonly greeting = computed(() => {
    const first = (this.profile()?.fullName ?? '').trim().split(/\s+/)[0];
    return first ? `${timeOfDay()}, ${first}` : timeOfDay();
  });
}

function timeOfDay(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}
