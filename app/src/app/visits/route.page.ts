import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  IonBackButton,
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
import { mapOutline } from 'ionicons/icons';

import { AuthService } from '../core/auth.service';
import { isIsoDate, today } from '../plans/dates';
import { DayStepperComponent } from '../plans/day-stepper.component';
import { VisitPlansService } from '../plans/visit-plans.service';
import { TeamService } from '../team/team.service';

import { distanceMeters, FAR_FROM_SHOP_M, formatDistance, routeUrl } from './geo';
import type { Visit } from './visits.service';
import { clockTime, duration, VisitsService } from './visits.service';

/**
 * One person's day: every check-in in order, how far each was from the shop's pin,
 * and a Google Maps link drawing the route through the check-in points.
 * Reps open their own (no URL params); managers and admins open a rep's from Visits.
 */
@Component({
  selector: 'app-route',
  templateUrl: 'route.page.html',
  styleUrls: ['route.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    IonHeader,
    IonToolbar,
    IonButtons,
    IonBackButton,
    IonMenuButton,
    IonTitle,
    IonContent,
    IonButton,
    IonIcon,
    IonSpinner,
    DayStepperComponent,
  ],
})
export class RoutePage {
  private readonly auth = inject(AuthService);
  private readonly visits = inject(VisitsService);
  private readonly plans = inject(VisitPlansService);
  private readonly teamService = inject(TeamService);
  private readonly params = inject(ActivatedRoute).snapshot.paramMap;

  /** Opened from the Visits list (with a back button) or from the rep's own menu. */
  readonly fromList = this.params.has('repId');
  readonly repId = this.params.get('repId') ?? this.auth.profile()?.userId ?? '';
  readonly isMe = this.repId === this.auth.profile()?.userId;

  readonly date = signal(isIsoDate(this.params.get('date')) ? (this.params.get('date') as string) : today());
  readonly name = signal(this.isMe ? 'My route' : 'Route');
  readonly list = signal<Visit[]>([]);
  readonly plannedCount = signal(0);
  readonly photos = signal<Record<string, string>>({});
  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);

  readonly backHref = computed(() => `/app/visits?date=${this.date()}`);
  readonly mapLink = computed(() => routeUrl(this.list().flatMap((v) => (v.checkIn ? [v.checkIn] : []))));
  readonly summary = computed(() => {
    const l = this.list();
    if (!l.length) return null;
    const planned = l.filter((v) => v.planned).length;
    const first = l[0] as Visit;
    const last = l[l.length - 1] as Visit;
    return {
      visits: l.length,
      planned: this.plannedCount() ? `${planned} of ${this.plannedCount()}` : null,
      span: `${clockTime(first.checkInAt)} – ${last.checkOutAt ? clockTime(last.checkOutAt) : 'now'}`,
      far: l.filter((v) => this.distance(v)?.far).length,
      noGps: l.filter((v) => !v.checkIn).length,
    };
  });

  readonly clock = clockTime;
  readonly since = duration;

  constructor() {
    addIcons({ mapOutline });
    if (!this.isMe) void this.loadName();
  }

  ionViewWillEnter(): void {
    void this.load();
  }

  private async loadName(): Promise<void> {
    const team = await this.teamService.list().catch(() => []);
    const m = team.find((t) => t.userId === this.repId);
    if (m) this.name.set(m.fullName || m.email || 'Route');
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.loadError.set(null);
    try {
      const [list, plan] = await Promise.all([
        this.visits.forRepDay(this.repId, this.date()),
        this.plans.get(this.repId, this.date()),
      ]);
      this.list.set(list);
      this.plannedCount.set(plan?.stops.length ?? 0);
      void this.loadPhotos(list);
    } catch (e) {
      this.loadError.set(e instanceof Error ? e.message : 'Could not load the route.');
    } finally {
      this.loading.set(false);
    }
  }

  private async loadPhotos(list: Visit[]): Promise<void> {
    const out: Record<string, string> = {};
    for (const v of list) {
      if (!v.photoPath) continue;
      const url = await this.visits.photoUrl(v.photoPath);
      if (url) out[v.id] = url;
    }
    this.photos.set(out);
  }

  changeDate(date: string): void {
    this.date.set(date);
    void this.load();
  }

  distance(v: Visit): { text: string; far: boolean } | null {
    if (!v.checkIn || v.customerLat === null || v.customerLng === null) return null;
    const m = distanceMeters(v.checkIn, { lat: v.customerLat, lng: v.customerLng });
    return { text: formatDistance(m), far: m > FAR_FROM_SHOP_M };
  }
}
