import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import {
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonMenuButton,
  IonModal,
  IonSearchbar,
  IonSegment,
  IonSegmentButton,
  IonSpinner,
  IonTitle,
  IonToolbar,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import { addOutline, closeOutline } from 'ionicons/icons';

import { AuthService } from '../core/auth.service';
import { SettingsService } from '../core/settings.service';
import { today } from '../plans/dates';
import { formatPrice } from '../products/products.service';
import type { TeamMember } from '../team/team.service';
import { TeamService } from '../team/team.service';

import { LeadFormComponent } from './lead-form.component';
import type { Lead, LeadFilter, LeadInput } from './leads.service';
import { followUpState, LEAD_PAGE_SIZE, LeadsService, ownerChoices, pipelineValue, stageLabels } from './leads.service';

@Component({
  selector: 'app-leads',
  templateUrl: 'leads.page.html',
  styleUrls: ['leads.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    IonHeader,
    IonToolbar,
    IonButtons,
    IonMenuButton,
    IonTitle,
    IonButton,
    IonIcon,
    IonContent,
    IonSegment,
    IonSegmentButton,
    IonSearchbar,
    IonSpinner,
    IonModal,
    LeadFormComponent,
  ],
})
export class LeadsPage {
  private readonly auth = inject(AuthService);
  private readonly leads = inject(LeadsService);
  private readonly teamService = inject(TeamService);
  private readonly router = inject(Router);

  readonly filter = signal<LeadFilter>('open');
  readonly items = signal<Lead[]>([]);
  readonly search = signal('');
  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);
  readonly team = signal<TeamMember[]>([]);

  readonly addOpen = signal(false);
  readonly addBusy = signal(false);
  readonly addError = signal<string | null>(null);
  private openAfterClose: string | null = null;

  readonly todayIso = today();
  readonly showOwner = computed(() => this.auth.role() !== 'rep');
  readonly myId = computed(() => this.auth.profile()?.userId ?? null);
  readonly owners = computed(() => ownerChoices(this.auth.role(), this.myId(), this.team()));
  readonly shown = computed(() => {
    const q = this.search().trim().toLowerCase();
    if (!q) return this.items();
    const digits = q.replace(/\D/g, '');
    return this.items().filter(
      (l) =>
        l.name.toLowerCase().includes(q) ||
        (l.business ?? '').toLowerCase().includes(q) ||
        (l.city ?? '').toLowerCase().includes(q) ||
        (digits.length >= 3 && (l.phone ?? '').replace(/\D/g, '').includes(digits)),
    );
  });
  readonly pipeline = computed(() => pipelineValue(this.items()));
  readonly dueCount = computed(() => this.items().filter((l) => followUpState(l, this.todayIso) !== null).length);
  readonly pageSize = LEAD_PAGE_SIZE;

  /** Deal values are usually whole rupees: no ".00". */
  readonly price = (n: number): string => formatPrice(n).replace(/\.00$/, '');
  private readonly settings = inject(SettingsService).settings;
  readonly stageLabel = computed(() => stageLabels(this.settings().lists.leadStageNames));

  constructor() {
    addIcons({ addOutline, closeOutline });
  }

  ionViewWillEnter(): void {
    void this.load();
    if (this.showOwner() && !this.team().length) {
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
      this.items.set(await this.leads.list(this.filter()));
    } catch (e) {
      this.loadError.set(e instanceof Error ? e.message : 'Could not load leads.');
    } finally {
      this.loading.set(false);
    }
  }

  setFilter(value: unknown): void {
    this.filter.set(value as LeadFilter);
    this.items.set([]);
    void this.load();
  }

  openAdd(): void {
    this.addError.set(null);
    this.addOpen.set(true);
  }

  async add(input: LeadInput): Promise<void> {
    this.addBusy.set(true);
    this.addError.set(null);
    const r = await this.leads.save(null, input);
    this.addBusy.set(false);
    if ('error' in r) {
      this.addError.set(r.error);
      return;
    }
    // Open the new lead only once the modal has closed: a page that is navigated away from
    // stops updating, which would leave the modal on screen.
    this.openAfterClose = r.id;
    this.addOpen.set(false);
  }

  onAddClosed(): void {
    this.addOpen.set(false);
    const id = this.openAfterClose;
    this.openAfterClose = null;
    if (id) void this.router.navigate(['/app/leads', id]);
  }

  followUp(l: Lead): 'overdue' | 'today' | null {
    return followUpState(l, this.todayIso);
  }

  shortDate(iso: string): string {
    return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' }).format(new Date(iso));
  }
}
