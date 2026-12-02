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
import { callOutline, checkmark, navigateOutline } from 'ionicons/icons';

import { AuthService } from '../core/auth.service';
import { directionsUrl } from '../customers/customers.service';
import type { Visit } from '../visits/visits.service';
import { clockTime, VisitsService } from '../visits/visits.service';

import { dayLabel, shortDate, today } from './dates';
import { DayStepperComponent } from './day-stepper.component';
import type { PlanStop, VisitPlan } from './visit-plans.service';
import { VisitPlansService } from './visit-plans.service';

/** The rep's home screen: the shops to visit on a day, in order. */
@Component({
  selector: 'app-today',
  templateUrl: 'today.page.html',
  styleUrls: ['today.page.scss'],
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
    DayStepperComponent,
  ],
})
export class TodayPage {
  private readonly auth = inject(AuthService);
  private readonly plans = inject(VisitPlansService);
  private readonly visits = inject(VisitsService);

  readonly profile = this.auth.profile;
  readonly date = signal(today());
  readonly plan = signal<VisitPlan | null>(null);
  readonly upcoming = signal<VisitPlan | null>(null);
  /** This day's visits, to mark shops done; and the visit in progress, wherever it is. */
  readonly dayVisits = signal<Visit[]>([]);
  readonly open = signal<Visit | null>(null);
  readonly clock = clockTime;
  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);

  readonly isToday = computed(() => this.date() === today());
  readonly greeting = computed(() => {
    const first = (this.profile()?.fullName ?? '').trim().split(/\s+/)[0];
    return first ? `${timeOfDay()}, ${first}` : timeOfDay();
  });
  readonly summary = computed(() => {
    const n = this.plan()?.stops.length ?? 0;
    const label = dayLabel(this.date());
    const when = label === shortDate(this.date()) ? `for ${label}` : label.toLowerCase();
    if (!n) return `No visits planned ${when}`;
    return `${n} ${n === 1 ? 'visit' : 'visits'} planned ${when}`;
  });

  constructor() {
    addIcons({ callOutline, navigateOutline, checkmark });
  }

  /** Refresh whenever the rep comes back to this screen; the manager may have changed the plan. */
  ionViewWillEnter(): void {
    void this.load();
  }

  async load(): Promise<void> {
    const me = this.profile()?.userId;
    if (!me) return;
    this.loading.set(true);
    this.loadError.set(null);
    try {
      const [plan, dayVisits, open] = await Promise.all([
        this.plans.get(me, this.date()),
        this.visits.forRepDay(me, this.date()),
        this.visits.current(),
      ]);
      this.plan.set(plan);
      this.dayVisits.set(dayVisits);
      this.open.set(open);
      this.upcoming.set(plan ? null : await this.plans.nearest(me, this.date(), 1));
    } catch (e) {
      this.loadError.set(e instanceof Error ? e.message : 'Could not load your plan.');
    } finally {
      this.loading.set(false);
    }
  }

  changeDate(date: string): void {
    this.date.set(date);
    void this.load();
  }

  /** 'here' while checked in at the shop, 'done' after a visit on this day, else null. */
  status(s: PlanStop): 'here' | 'done' | null {
    const mine = this.dayVisits().filter((v) => v.customerId === s.customerId);
    if (mine.some((v) => !v.checkOutAt)) return 'here';
    return mine.length ? 'done' : null;
  }

  readonly doneCount = computed(() => (this.plan()?.stops ?? []).filter((s) => this.status(s) === 'done').length);

  readonly progress = computed(() => {
    const n = this.plan()?.stops.length ?? 0;
    return n ? Math.round((this.doneCount() / n) * 100) : 0;
  });

  readonly initials = computed(() =>
    (this.profile()?.fullName || this.profile()?.email || '?')
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() ?? '')
      .join(''),
  );

  upcomingLabel(p: VisitPlan): string {
    return `${dayLabel(p.date)} · ${p.stops.length} ${p.stops.length === 1 ? 'visit' : 'visits'}`;
  }

  place(s: PlanStop): string {
    return [s.address, s.city].filter(Boolean).join(', ');
  }

  phoneHref(s: PlanStop): string | null {
    return s.phone ? `tel:${s.phone.replace(/[^\d+]/g, '')}` : null;
  }

  mapHref(s: PlanStop): string | null {
    return directionsUrl(s);
  }
}

function timeOfDay(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}
