import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import {
  AlertController,
  IonBackButton,
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonInput,
  IonModal,
  IonSpinner,
  IonTextarea,
  IonTitle,
  IonToolbar,
  ToastController,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import {
  callOutline,
  checkmarkCircleOutline,
  chatbubbleEllipsesOutline,
  closeOutline,
  createOutline,
  documentTextOutline,
  flagOutline,
  logoWhatsapp,
  mailOutline,
  peopleOutline,
  personAddOutline,
  pricetagOutline,
  sparklesOutline,
  swapHorizontalOutline,
} from 'ionicons/icons';

import { AuthService } from '../core/auth.service';
import { CustomValuesComponent } from '../core/custom-fields.component';
import { SettingsService } from '../core/settings.service';
import { whatsappNumber } from '../customers/customers.service';
import { addDays, dayLabel, today } from '../plans/dates';
import { formatPrice } from '../products/products.service';
import type { TeamMember } from '../team/team.service';
import { TeamService } from '../team/team.service';

import { LeadFormComponent } from './lead-form.component';
import type { ActivityKind, Lead, LeadActivity, LeadInput, LeadStage, LoggableKind } from './leads.service';
import {
  DEAL_STAGES,
  LeadsService,
  LOG_KINDS,
  OPEN_STAGES,
  ownerChoices,
  stageLabels,
  stageProblem,
} from './leads.service';

const ICON: Record<ActivityKind, string> = {
  created: 'sparkles-outline',
  note: 'document-text-outline',
  call: 'call-outline',
  meeting: 'people-outline',
  whatsapp: 'logo-whatsapp',
  status: 'flag-outline',
  deal: 'pricetag-outline',
  assigned: 'swap-horizontal-outline',
  converted: 'checkmark-circle-outline',
};

/** Lead 360: who they are, where the deal stands, what happened so far, and what to do next. */
@Component({
  selector: 'app-lead-detail',
  templateUrl: 'lead-detail.page.html',
  styleUrls: ['lead-detail.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    RouterLink,
    IonHeader,
    IonToolbar,
    IonButtons,
    IonBackButton,
    IonTitle,
    IonButton,
    IonIcon,
    IonContent,
    IonInput,
    IonTextarea,
    IonSpinner,
    IonModal,
    LeadFormComponent,
    CustomValuesComponent,
  ],
})
export class LeadDetailPage {
  private readonly auth = inject(AuthService);
  private readonly leads = inject(LeadsService);
  private readonly teamService = inject(TeamService);
  private readonly alerts = inject(AlertController);
  private readonly toasts = inject(ToastController);
  private readonly router = inject(Router);

  readonly id = input.required<string>();

  readonly lead = signal<Lead | null>(null);
  readonly activities = signal<LeadActivity[]>([]);
  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);
  readonly busy = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly team = signal<TeamMember[]>([]);

  // Deal form
  readonly dealEditing = signal(false);
  readonly dealValue = signal<number | null>(null);
  readonly dealClose = signal('');
  readonly dealError = signal<string | null>(null);

  // Follow-up form
  readonly logKind = signal<LoggableKind>('call');
  readonly logText = signal('');
  readonly logNext = signal('');
  readonly logError = signal<string | null>(null);

  // Edit modal
  readonly editOpen = signal(false);
  readonly editBusy = signal(false);
  readonly editError = signal<string | null>(null);

  readonly todayIso = today();
  readonly stages = OPEN_STAGES;
  readonly settings = inject(SettingsService).settings;
  readonly stageLabel = computed(() => stageLabels(this.settings().lists.leadStageNames));
  readonly logKinds = LOG_KINDS;
  readonly quickDates = [
    { label: 'Tomorrow', days: 1 },
    { label: 'In 3 days', days: 3 },
    { label: 'Next week', days: 7 },
  ].map((q) => ({ label: q.label, iso: addDays(this.todayIso, q.days) }));
  /** Deal values are usually whole rupees: no ".00". */
  readonly price = (n: number): string => formatPrice(n).replace(/\.00$/, '');
  readonly day = dayLabel;

  readonly isOpen = computed(() => {
    const s = this.lead()?.status;
    return s !== undefined && s !== 'won' && s !== 'lost';
  });
  readonly owners = computed(() => ownerChoices(this.auth.role(), this.auth.profile()?.userId ?? null, this.team()));
  readonly wa = computed(() => whatsappNumber(this.lead()?.phone ?? null));
  readonly stageIndex = computed(() => OPEN_STAGES.indexOf(this.lead()?.status ?? 'new'));

  constructor() {
    addIcons({
      callOutline,
      checkmarkCircleOutline,
      chatbubbleEllipsesOutline,
      closeOutline,
      createOutline,
      documentTextOutline,
      flagOutline,
      logoWhatsapp,
      mailOutline,
      peopleOutline,
      personAddOutline,
      pricetagOutline,
      sparklesOutline,
      swapHorizontalOutline,
    });
  }

  ionViewWillEnter(): void {
    void this.load();
    if (this.auth.role() !== 'rep' && !this.team().length) {
      void this.teamService
        .list()
        .then((t) => this.team.set(t))
        .catch(() => undefined);
    }
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.loadError.set(null);
    try {
      const [lead, activities] = await Promise.all([this.leads.get(this.id()), this.leads.timeline(this.id())]);
      if (!lead) {
        this.loadError.set('This lead is not yours or was removed.');
        return;
      }
      this.lead.set(lead);
      this.activities.set(activities);
    } catch (e) {
      this.loadError.set(e instanceof Error ? e.message : 'Could not load this lead.');
    } finally {
      this.loading.set(false);
    }
  }

  icon(kind: ActivityKind): string {
    return ICON[kind];
  }

  /** One line describing a timeline entry. */
  describe(a: LeadActivity): string {
    const who = a.actorName ?? 'Someone';
    switch (a.kind) {
      case 'created':
        return `${who} added the lead`;
      case 'status':
        return a.fromStatus && a.toStatus
          ? `${who} moved it from ${this.stageLabel()[a.fromStatus]} to ${this.stageLabel()[a.toStatus]}`
          : `${who} changed the stage`;
      case 'deal':
        return `${who} set the deal`;
      case 'assigned':
        return `${who} gave the lead to ${a.body ?? 'nobody'}`;
      case 'converted':
        return `${who} converted it to a customer`;
      case 'call':
        return `${who} called`;
      case 'meeting':
        return `${who} met them`;
      case 'whatsapp':
        return `${who} chatted on WhatsApp`;
      default:
        return `${who} added a note`;
    }
  }

  /** The text under a timeline line, if any (the assignee is already in the line). */
  detail(a: LeadActivity): string | null {
    return a.kind === 'assigned' || a.kind === 'converted' ? null : a.body;
  }

  when(iso: string): string {
    return new Intl.DateTimeFormat('en-IN', {
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(iso));
  }

  closeDate(iso: string): string {
    return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso));
  }

  private async toast(message: string): Promise<void> {
    const t = await this.toasts.create({ message, duration: 2200, color: 'dark' });
    await t.present();
  }

  async setStage(stage: LeadStage): Promise<void> {
    const l = this.lead();
    if (!l || l.status === stage) return;
    const problem = stageProblem(l, stage);
    if (problem) {
      this.error.set(problem);
      if (DEAL_STAGES.includes(stage)) this.editDeal();
      return;
    }
    await this.run('stage', () => this.leads.setStage(l.id, stage, null));
  }

  async markLost(): Promise<void> {
    const l = this.lead();
    if (!l) return;
    const alert = await this.alerts.create({
      header: 'Mark this lead lost?',
      message: 'You can reopen it later.',
      inputs: [
        {
          name: 'reason',
          type: 'text',
          placeholder: 'Why? e.g. price too high',
          attributes: { 'aria-label': 'Reason' },
        },
      ],
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        { text: 'Mark lost', role: 'destructive' },
      ],
    });
    await alert.present();
    const { role, data } = await alert.onDidDismiss<{ values: { reason?: string } }>();
    if (role !== 'destructive') return;
    const reason = data?.values.reason?.trim() ?? '';
    if (!reason) {
      this.error.set('Say why the lead was lost.');
      return;
    }
    await this.run('lost', () => this.leads.setStage(l.id, 'lost', reason));
  }

  async reopen(): Promise<void> {
    const l = this.lead();
    if (l) await this.run('reopen', () => this.leads.setStage(l.id, 'contacted', 'Reopened'));
  }

  async convert(): Promise<void> {
    const l = this.lead();
    if (!l) return;
    const name = l.business ?? l.name;
    const alert = await this.alerts.create({
      header: `Make ${name} a customer?`,
      message: l.business
        ? `${name} is added to your customers, with ${l.name} as the contact person. The lead is marked won.`
        : `${name} is added to your customers and the lead is marked won.`,
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        { text: 'Convert', role: 'confirm' },
      ],
    });
    await alert.present();
    const { role } = await alert.onDidDismiss();
    if (role !== 'confirm') return;
    this.busy.set('convert');
    this.error.set(null);
    const r = await this.leads.convert(l.id);
    this.busy.set(null);
    if ('error' in r) {
      this.error.set(r.error);
      return;
    }
    await this.toast(`${name} is now a customer.`);
    await this.router.navigate(['/app/customers', r.customerId]);
  }

  editDeal(): void {
    const l = this.lead();
    this.dealValue.set(l?.dealValue ?? null);
    this.dealClose.set(l?.expectedClose ?? '');
    this.dealError.set(null);
    this.dealEditing.set(true);
  }

  setDealValue(value: string | number | null | undefined): void {
    if (value === '' || value === null || value === undefined) {
      this.dealValue.set(null);
      return;
    }
    const n = typeof value === 'number' ? value : Number(String(value).replace(/[₹,\s]/g, ''));
    this.dealValue.set(Number.isFinite(n) ? n : null);
    this.dealError.set(null);
  }

  async saveDeal(): Promise<void> {
    const l = this.lead();
    const value = this.dealValue();
    if (!l) return;
    if (value === null || value <= 0) {
      this.dealError.set('Enter a deal value more than 0.');
      return;
    }
    const close = this.dealClose() || null;
    if (close && close < this.todayIso) {
      this.dealError.set('Pick today or a later date.');
      return;
    }
    this.busy.set('deal');
    const err = await this.leads.setDeal(l.id, value, close);
    this.busy.set(null);
    if (err) {
      this.dealError.set(err);
      return;
    }
    this.dealEditing.set(false);
    this.error.set(null);
    await this.load();
  }

  async saveLog(): Promise<void> {
    const l = this.lead();
    if (!l) return;
    const text = this.logText().trim();
    if (this.logKind() === 'note' && !text) {
      this.logError.set('Write the note.');
      return;
    }
    const next = this.logNext() || null;
    if (next && next < this.todayIso) {
      this.logError.set('Pick today or a later date.');
      return;
    }
    this.busy.set('log');
    this.logError.set(null);
    const err = await this.leads.log(l.id, this.logKind(), text || null, next);
    this.busy.set(null);
    if (err) {
      this.logError.set(err);
      return;
    }
    this.logText.set('');
    this.logNext.set('');
    await this.toast(next ? `Saved. Next follow-up: ${dayLabel(next, this.todayIso)}.` : 'Saved to the timeline.');
    await this.load();
  }

  openEdit(): void {
    this.editError.set(null);
    this.editOpen.set(true);
  }

  async saveEdit(input: LeadInput): Promise<void> {
    const l = this.lead();
    if (!l) return;
    this.editBusy.set(true);
    this.editError.set(null);
    const r = await this.leads.save(l.id, input);
    this.editBusy.set(false);
    if ('error' in r) {
      this.editError.set(r.error);
      return;
    }
    this.editOpen.set(false);
    await this.load();
  }

  private async run(key: string, action: () => Promise<string | null>): Promise<void> {
    this.busy.set(key);
    this.error.set(null);
    const err = await action();
    this.busy.set(null);
    if (err) {
      this.error.set(err);
      return;
    }
    await this.load();
  }
}
