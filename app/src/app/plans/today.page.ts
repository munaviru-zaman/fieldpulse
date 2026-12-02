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
import { callOutline, navigateOutline } from 'ionicons/icons';

import { AuthService } from '../core/auth.service';
import { directionsUrl } from '../customers/customers.service';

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

  readonly profile = this.auth.profile;
  readonly date = signal(today());
  readonly plan = signal<VisitPlan | null>(null);
  readonly upcoming = signal<VisitPlan | null>(null);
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
    addIcons({ callOutline, navigateOutline });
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
      const plan = await this.plans.get(me, this.date());
      this.plan.set(plan);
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
