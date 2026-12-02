import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonMenuButton,
  IonSpinner,
  IonTitle,
  IonToolbar,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import { checkmarkCircle, chevronForwardOutline, ellipseOutline } from 'ionicons/icons';

import { AgentsService } from '../agents/agents.service';
import type { AppRole } from '../core/auth.service';
import { AuthService } from '../core/auth.service';
import type { CompanySettings, ModuleKey } from '../core/settings';
import { SettingsService } from '../core/settings.service';
import { formatPrice } from '../products/products.service';
import type { DashboardStats } from '../reports/reports.service';
import { ReportsService } from '../reports/reports.service';

export interface Kpi {
  label: string;
  value: string;
  hint: string;
  link: string | null;
  module?: ModuleKey;
}

export interface Task {
  text: string;
  link: string;
  module?: ModuleKey;
}

const rupees = (v: number): string => formatPrice(v).replace(/\.00$/, '');
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** The numbers each role sees first. Pure, so it is easy to test. */
export function kpisFor(role: AppRole, s: DashboardStats): Kpi[] {
  if (role === 'manager') {
    return [
      { label: 'Reps in the field', value: String(s.repsInField), hint: 'Checked in right now', link: '/app/visits' },
      {
        label: 'Visits today',
        value: String(s.visitsToday),
        hint: s.plannedToday ? `${s.plannedToday} planned` : 'No plans for today',
        link: '/app/visits',
      },
      {
        label: 'Orders today',
        value: rupees(s.orderValueToday),
        hint: plural(s.ordersToday, 'order', 'orders'),
        link: '/app/orders',
        module: 'orders',
      },
      {
        label: 'Collections to approve',
        value: String(s.collectionsToReview),
        hint: `${rupees(s.collectedToday)} collected today`,
        link: '/app/collections',
        module: 'collections',
      },
    ];
  }
  return [
    { label: 'Team members', value: String(s.teamMembers), hint: 'Managers and reps', link: '/app/team' },
    { label: 'Customers', value: String(s.customers), hint: 'Active accounts', link: '/app/customers' },
    {
      label: 'Orders this month',
      value: rupees(s.orderValueMonth),
      hint: `${plural(s.ordersMonth, 'order', 'orders')} · ${plural(s.ordersToday, 'order', 'orders')} today`,
      link: '/app/orders',
      module: 'orders',
    },
    {
      label: 'Collections to approve',
      value: String(s.collectionsToReview),
      hint: `${rupees(s.outstanding)} still due`,
      link: '/app/collections',
      module: 'collections',
    },
  ];
}

/** Things waiting on this person, most urgent first; only non-zero ones. */
export function tasksFor(role: AppRole, s: DashboardStats, plansToApprove = 0): Task[] {
  const t: (Task | false)[] = [
    plansToApprove > 0 && {
      text: `Approve ${plural(plansToApprove, 'suggested visit plan', 'suggested visit plans')}`,
      link: '/app/assistant',
    },
    s.collectionsToReview > 0 && {
      text: `Approve ${plural(s.collectionsToReview, 'collection', 'collections')}`,
      link: '/app/collections',
      module: 'collections',
    },
    s.ordersToConfirm > 0 && {
      text: `Confirm ${plural(s.ordersToConfirm, 'new order', 'new orders')}`,
      link: '/app/orders',
      module: 'orders',
    },
    s.overdueBills > 0 && {
      text: `${plural(s.overdueBills, 'bill is', 'bills are')} past the due date`,
      link: '/app/collections',
      module: 'collections',
    },
    s.followUpsDue > 0 && {
      text: `${plural(s.followUpsDue, 'lead needs', 'leads need')} a follow-up`,
      link: '/app/leads',
      module: 'leads',
    },
    role === 'manager' && s.plannedToday === 0 && { text: "Plan today's visits for your reps", link: '/app/plans' },
  ];
  return t.filter((x): x is Task => !!x);
}

/** First-run checklist for a new company's admin. */
export function setupFor(s: DashboardStats): { text: string; done: boolean; link: string }[] {
  return [
    { text: 'Invite your managers and field reps', done: s.teamMembers > 0, link: '/app/team' },
    { text: 'Import your customers from Excel', done: s.customers > 0, link: '/app/customers/import' },
    { text: 'Add your products and prices', done: s.products > 0, link: '/app/products' },
  ];
}

const onlyOn = <T extends { module?: ModuleKey }>(items: T[], s: CompanySettings): T[] =>
  items.filter((i) => !i.module || s.modules[i.module]);

@Component({
  selector: 'app-dashboard',
  templateUrl: 'dashboard.page.html',
  styleUrls: ['dashboard.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    IonHeader,
    IonToolbar,
    IonButtons,
    IonMenuButton,
    IonTitle,
    IonContent,
    IonButton,
    IonIcon,
    IonSpinner,
  ],
})
export class DashboardPage {
  private readonly auth = inject(AuthService);
  private readonly reports = inject(ReportsService);
  private readonly agents = inject(AgentsService);
  readonly plansToApprove = signal(0);
  private readonly settings = inject(SettingsService).settings;

  readonly profile = this.auth.profile;
  readonly stats = signal<DashboardStats | null>(null);
  readonly error = signal<string | null>(null);

  readonly role = computed<AppRole>(() => this.auth.role() ?? 'rep');
  readonly kpis = computed(() => {
    const s = this.stats();
    return s ? onlyOn(kpisFor(this.role(), s), this.settings()) : [];
  });
  readonly tasks = computed(() => {
    const s = this.stats();
    return s ? onlyOn(tasksFor(this.role(), s, this.plansToApprove()), this.settings()) : [];
  });
  readonly setup = computed(() => {
    const s = this.stats();
    if (!s || this.role() !== 'admin') return [];
    const steps = setupFor(s);
    return steps.every((x) => x.done) ? [] : steps;
  });
  readonly greeting = computed(() => {
    const first = (this.profile()?.fullName ?? '').trim().split(/\s+/)[0];
    return first ? `${timeOfDay()}, ${first}` : timeOfDay();
  });

  constructor() {
    addIcons({ checkmarkCircle, chevronForwardOutline, ellipseOutline });
  }

  ionViewWillEnter(): void {
    void this.load();
  }

  async load(): Promise<void> {
    this.error.set(null);
    try {
      const [stats, plans] = await Promise.all([this.reports.stats(), this.agents.plans('pending').catch(() => [])]);
      this.plansToApprove.set(plans.length);
      this.stats.set(stats);
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'Could not load the numbers.');
    }
  }
}

function timeOfDay(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}
