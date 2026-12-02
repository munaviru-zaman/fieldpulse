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
import type { TeamMember } from '../team/team.service';
import { TeamService } from '../team/team.service';

import { isIsoDate, today } from './dates';
import { DayStepperComponent } from './day-stepper.component';
import type { DayCounts } from './visit-plans.service';
import { VisitPlansService } from './visit-plans.service';

/** Reps this person plans for: every active rep for an admin, their own team for a manager. */
export function plannableReps(team: TeamMember[], role: string | null, myId: string | null): TeamMember[] {
  return team.filter(
    (m) => m.active && m.role === 'rep' && (role === 'admin' || (role === 'manager' && m.managerId === myId)),
  );
}

@Component({
  selector: 'app-plans',
  templateUrl: 'plans.page.html',
  styleUrls: ['plans.page.scss'],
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
export class PlansPage {
  private readonly auth = inject(AuthService);
  private readonly plans = inject(VisitPlansService);
  private readonly teamService = inject(TeamService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  readonly date = signal(today());
  readonly team = signal<TeamMember[]>([]);
  readonly counts = signal<DayCounts>({});
  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);

  readonly isAdmin = computed(() => this.auth.role() === 'admin');
  readonly reps = computed(() => plannableReps(this.team(), this.auth.role(), this.auth.profile()?.userId ?? null));
  readonly planned = computed(() => this.reps().filter((r) => this.counts()[r.userId]).length);

  constructor() {
    const fromUrl = this.route.snapshot.queryParamMap.get('date');
    if (isIsoDate(fromUrl)) this.date.set(fromUrl);
  }

  /** Ionic keeps this page alive under the editor, so refresh the counts each time it is shown. */
  ionViewWillEnter(): void {
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.loadError.set(null);
    try {
      const [team, counts] = await Promise.all([this.teamService.list(), this.plans.countsFor(this.date())]);
      this.team.set(team);
      this.counts.set(counts);
    } catch (e) {
      this.loadError.set(e instanceof Error ? e.message : 'Could not load visit plans.');
    } finally {
      this.loading.set(false);
    }
  }

  changeDate(date: string): void {
    this.date.set(date);
    void this.router.navigate([], { queryParams: { date }, replaceUrl: true });
    void this.load();
  }

  managerName(id: string | null): string | null {
    const m = this.team().find((t) => t.userId === id);
    return m ? m.fullName || m.email : null;
  }

  stops(repId: string): number {
    return this.counts()[repId] ?? 0;
  }
}
