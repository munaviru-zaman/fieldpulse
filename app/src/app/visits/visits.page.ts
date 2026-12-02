import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonItem,
  IonLabel,
  IonList,
  IonMenuButton,
  IonSpinner,
  IonTitle,
  IonToolbar,
} from '@ionic/angular';

import { AuthService } from '../core/auth.service';
import { isIsoDate, today } from '../plans/dates';
import { DayStepperComponent } from '../plans/day-stepper.component';
import { plannableReps } from '../plans/plans.page';
import type { DayCounts } from '../plans/visit-plans.service';
import { VisitPlansService } from '../plans/visit-plans.service';
import type { TeamMember } from '../team/team.service';
import { TeamService } from '../team/team.service';

import type { Visit } from './visits.service';
import { clockTime, VisitsService } from './visits.service';

/** Managers' view of the field for a day: who visited how many shops, against their plan. */
@Component({
  selector: 'app-visits',
  templateUrl: 'visits.page.html',
  styleUrls: ['../plans/plans.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    IonHeader,
    IonToolbar,
    IonButtons,
    IonMenuButton,
    IonTitle,
    IonContent,
    IonList,
    IonItem,
    IonLabel,
    IonSpinner,
    IonButton,
    DayStepperComponent,
  ],
})
export class VisitsPage {
  private readonly auth = inject(AuthService);
  private readonly visits = inject(VisitsService);
  private readonly plans = inject(VisitPlansService);
  private readonly teamService = inject(TeamService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  readonly date = signal(today());
  readonly team = signal<TeamMember[]>([]);
  readonly byRep = signal<Record<string, Visit[]>>({});
  readonly planned = signal<DayCounts>({});
  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);

  readonly reps = computed(() => plannableReps(this.team(), this.auth.role(), this.auth.profile()?.userId ?? null));
  readonly active = computed(() => this.reps().filter((r) => this.byRep()[r.userId]?.length).length);

  constructor() {
    const fromUrl = this.route.snapshot.queryParamMap.get('date');
    if (isIsoDate(fromUrl)) this.date.set(fromUrl);
  }

  ionViewWillEnter(): void {
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.loadError.set(null);
    try {
      const [team, byRep, planned] = await Promise.all([
        this.teamService.list(),
        this.visits.byRep(this.date()),
        this.plans.countsFor(this.date()),
      ]);
      this.team.set(team);
      this.byRep.set(byRep);
      this.planned.set(planned);
    } catch (e) {
      this.loadError.set(e instanceof Error ? e.message : 'Could not load visits.');
    } finally {
      this.loading.set(false);
    }
  }

  changeDate(date: string): void {
    this.date.set(date);
    void this.router.navigate([], { queryParams: { date }, replaceUrl: true });
    void this.load();
  }

  /** "3 of 5 planned · 9:40 am – 4:15 pm", or why there is nothing yet. */
  line(repId: string): string {
    const list = this.byRep()[repId] ?? [];
    const plan = this.planned()[repId];
    const done = list.filter((v) => v.planned).length;
    const parts: string[] = [];
    if (plan) parts.push(`${done} of ${plan} planned`);
    if (list.length) {
      const first = list[0] as Visit;
      const last = list[list.length - 1] as Visit;
      parts.push(`${clockTime(first.checkInAt)} – ${clockTime(last.checkOutAt ?? last.checkInAt)}`);
    }
    return parts.join(' · ') || 'No plan';
  }

  count(repId: string): number {
    return this.byRep()[repId]?.length ?? 0;
  }

  /** Someone is in a shop right now. */
  inShop(repId: string): boolean {
    return (this.byRep()[repId] ?? []).some((v) => !v.checkOutAt);
  }
}
