import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  AlertController,
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonInput,
  IonMenuButton,
  IonSegment,
  IonSegmentButton,
  IonSpinner,
  IonTitle,
  IonToggle,
  IonToolbar,
  ToastController,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import { arrowDownOutline, arrowUpOutline, closeOutline, sparklesOutline } from 'ionicons/icons';

import { AuthService } from '../core/auth.service';
import { addDays, dayLabel, today } from '../plans/dates';

import type { AgentOverview, AgentRun, AuditEntry, BeatPlan, Followup, PlanStop } from './agents.service';
import { AgentsService } from './agents.service';

type View = 'plans' | 'followups' | 'activity' | 'setup';

const AGENT_NAME: Record<string, string> = {
  visit_followup: 'Visit follow-up',
  beat_planner: 'Visit planner',
  ai_wording: 'AI wording',
};

const ACTION_TEXT: Record<string, string> = {
  assistant_settings_changed: 'changed assistant settings',
  followup_drafted: 'drafted a visit follow-up',
  followup_sent: 'sent a follow-up message',
  followup_rejected: 'skipped a follow-up message',
  followup_ai_reworded: 'reworded a follow-up with AI',
  beat_planner_run: 'suggested visit plans',
  plan_approved: 'approved a visit plan',
  plan_rejected: 'rejected a visit plan',
};

/** Moves one stop up or down in a list (pure, for tests). */
export function moveStop(stops: PlanStop[], index: number, delta: -1 | 1): PlanStop[] {
  const to = index + delta;
  if (to < 0 || to >= stops.length) return stops;
  const next = [...stops];
  [next[index], next[to]] = [next[to] as PlanStop, next[index] as PlanStop];
  return next;
}

/** Managers and admins: approve tomorrow's suggested plans, see follow-ups and what the assistants did. */
@Component({
  selector: 'app-assistant',
  templateUrl: 'assistant.page.html',
  styleUrls: ['assistant.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    IonHeader,
    IonToolbar,
    IonButtons,
    IonMenuButton,
    IonTitle,
    IonContent,
    IonSegment,
    IonSegmentButton,
    IonButton,
    IonIcon,
    IonSpinner,
    IonToggle,
    IonInput,
  ],
})
export class AssistantPage {
  private readonly auth = inject(AuthService);
  private readonly agents = inject(AgentsService);
  private readonly alerts = inject(AlertController);
  private readonly toasts = inject(ToastController);

  readonly isAdmin = computed(() => this.auth.role() === 'admin');
  readonly view = signal<View>('plans');
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly busy = signal<string | null>(null);

  readonly plans = signal<BeatPlan[]>([]);
  /** Edited stop lists by plan id (the manager's changes before approving). */
  readonly edits = signal<Record<string, PlanStop[]>>({});
  readonly followups = signal<Followup[]>([]);
  readonly runs = signal<AgentRun[]>([]);
  readonly audit = signal<AuditEntry[]>([]);
  readonly overview = signal<AgentOverview | null>(null);

  readonly pending = computed(() => this.plans().filter((p) => p.status === 'pending'));
  readonly decided = computed(() =>
    this.plans()
      .filter((p) => p.status !== 'pending')
      .slice(0, 10),
  );
  readonly todayIso = today();
  readonly tomorrow = addDays(this.todayIso, 1);
  readonly agentName = AGENT_NAME;

  constructor() {
    addIcons({ arrowUpOutline, arrowDownOutline, closeOutline, sparklesOutline });
  }

  ionViewWillEnter(): void {
    void this.load();
  }

  setView(v: unknown): void {
    this.view.set(v as View);
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      switch (this.view()) {
        case 'plans':
          this.plans.set(await this.agents.plans('all'));
          this.edits.set({});
          break;
        case 'followups':
          this.followups.set(await this.agents.recentFollowups());
          break;
        case 'activity': {
          const [runs, audit] = await Promise.all([
            this.agents.runs(),
            this.isAdmin() ? this.agents.audit() : Promise.resolve([]),
          ]);
          this.runs.set(runs);
          this.audit.set(audit);
          break;
        }
        case 'setup':
          this.overview.set(await this.agents.overview());
          break;
      }
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'Could not load.');
    } finally {
      this.loading.set(false);
    }
  }

  // ---------------------------------------------------------------- plans
  stopsOf(p: BeatPlan): PlanStop[] {
    return this.edits()[p.id] ?? p.stops;
  }

  move(p: BeatPlan, i: number, delta: -1 | 1): void {
    this.edits.update((e) => ({ ...e, [p.id]: moveStop(this.stopsOf(p), i, delta) }));
  }

  remove(p: BeatPlan, i: number): void {
    this.edits.update((e) => ({ ...e, [p.id]: this.stopsOf(p).filter((_, k) => k !== i) }));
  }

  dayText(iso: string): string {
    return dayLabel(iso, this.todayIso);
  }

  async suggest(): Promise<void> {
    this.busy.set('run');
    this.error.set(null);
    const r = await this.agents.runPlanner(this.tomorrow);
    this.busy.set(null);
    if ('error' in r) {
      this.error.set(r.error);
      return;
    }
    await this.toast(
      r.created
        ? `${r.created} ${r.created === 1 ? 'plan' : 'plans'} suggested for tomorrow.`
        : 'No shops need a visit tomorrow.',
    );
    await this.load();
  }

  async approve(p: BeatPlan): Promise<void> {
    const stops = this.stopsOf(p);
    if (!stops.length) {
      this.error.set('Keep at least one shop in the plan.');
      return;
    }
    this.busy.set(p.id);
    this.error.set(null);
    const edited = this.edits()[p.id] !== undefined;
    const err = await this.agents.decidePlan(p.id, true, edited ? stops.map((s) => s.customerId) : null, null);
    this.busy.set(null);
    if (err) {
      this.error.set(err);
      return;
    }
    await this.toast(`${p.repName}'s plan for ${this.dayText(p.forDate).toLowerCase()} is set.`);
    await this.load();
  }

  async reject(p: BeatPlan): Promise<void> {
    const alert = await this.alerts.create({
      header: `Reject ${p.repName}'s suggested plan?`,
      message: 'Their current plan stays as it is.',
      inputs: [{ name: 'note', type: 'text', placeholder: 'Why? (optional)', attributes: { 'aria-label': 'Reason' } }],
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        { text: 'Reject', role: 'destructive' },
      ],
    });
    await alert.present();
    const { role, data } = await alert.onDidDismiss<{ values: { note?: string } }>();
    if (role !== 'destructive') return;
    this.busy.set(p.id);
    const err = await this.agents.decidePlan(p.id, false, null, data?.values.note?.trim() || null);
    this.busy.set(null);
    if (err) {
      this.error.set(err);
      return;
    }
    await this.load();
  }

  statusText(p: BeatPlan): string {
    return { approved: 'Approved', rejected: 'Rejected', expired: 'Expired', sent: 'Sent', pending: 'Waiting' }[
      p.status
    ];
  }

  // ---------------------------------------------------------------- follow-ups / activity
  followupText(f: Followup): string {
    return f.status === 'sent' ? 'Message sent' : f.status === 'rejected' ? 'No message' : 'Not sent yet';
  }

  when(iso: string): string {
    return new Intl.DateTimeFormat('en-IN', {
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(iso));
  }

  actionText(a: AuditEntry): string {
    return ACTION_TEXT[a.action] ?? a.action.replace(/_/g, ' ');
  }

  rupees(n: number): string {
    return `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
  }

  // ---------------------------------------------------------------- setup (admin)
  async toggle(agent: 'visit_followup' | 'beat_planner' | 'ai_wording', enabled: boolean): Promise<void> {
    const o = this.overview();
    if (!o) return;
    await this.save(agent, enabled, o[agent].options);
  }

  async setOption(
    agent: 'beat_planner' | 'ai_wording',
    key: string,
    value: string | number | null | undefined,
  ): Promise<void> {
    const o = this.overview();
    const n = Number(value);
    if (!o || !Number.isFinite(n)) return;
    await this.save(agent, o[agent].enabled, { ...o[agent].options, [key]: n });
  }

  private async save(
    agent: 'visit_followup' | 'beat_planner' | 'ai_wording',
    enabled: boolean,
    options: Record<string, number>,
  ): Promise<void> {
    this.busy.set(agent);
    this.error.set(null);
    const err = await this.agents.saveSetting(agent, enabled, options);
    this.busy.set(null);
    if (err) this.error.set(err);
    this.overview.set(await this.agents.overview());
  }

  private async toast(message: string): Promise<void> {
    const t = await this.toasts.create({ message, duration: 2500, color: 'dark' });
    await t.present();
  }
}
