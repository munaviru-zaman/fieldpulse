import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import {
  IonBackButton,
  IonButton,
  IonButtons,
  IonCheckbox,
  IonContent,
  IonFooter,
  IonHeader,
  IonIcon,
  IonItem,
  IonList,
  IonModal,
  IonSearchbar,
  IonSegment,
  IonSegmentButton,
  IonSpinner,
  IonTextarea,
  IonTitle,
  IonToolbar,
  NavController,
  ToastController,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import { addOutline, arrowDownOutline, arrowUpOutline, closeOutline, copyOutline, trashOutline } from 'ionicons/icons';

import { AuthService } from '../core/auth.service';
import type { CustomerSummary } from '../customers/customers.service';
import { CustomersService } from '../customers/customers.service';
import type { TeamMember } from '../team/team.service';
import { TeamService } from '../team/team.service';

import { dayLabel, isIsoDate, shortDate, today } from './dates';
import { plannableReps } from './plans.page';
import type { PlanStop, VisitPlan } from './visit-plans.service';
import { move, VisitPlansService } from './visit-plans.service';

type PickFilter = 'mine' | 'all';

const asStop = (c: CustomerSummary): PlanStop => ({
  customerId: c.id,
  name: c.name,
  category: c.category,
  address: null,
  city: c.city,
  phone: c.phone,
  lat: null,
  lng: null,
});

@Component({
  selector: 'app-plan-editor',
  templateUrl: 'plan-editor.page.html',
  styleUrls: ['plan-editor.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    IonHeader,
    IonToolbar,
    IonButtons,
    IonBackButton,
    IonTitle,
    IonContent,
    IonFooter,
    IonList,
    IonItem,
    IonButton,
    IonIcon,
    IonSpinner,
    IonModal,
    IonSearchbar,
    IonSegment,
    IonSegmentButton,
    IonCheckbox,
    IonTextarea,
  ],
})
export class PlanEditorPage {
  private readonly auth = inject(AuthService);
  private readonly plans = inject(VisitPlansService);
  private readonly customers = inject(CustomersService);
  private readonly teamService = inject(TeamService);
  private readonly nav = inject(NavController);
  private readonly toasts = inject(ToastController);

  private readonly params = inject(ActivatedRoute).snapshot.paramMap;
  readonly repId = this.params.get('repId') ?? '';
  readonly date = isIsoDate(this.params.get('date')) ? (this.params.get('date') as string) : today();

  readonly backHref = `/app/plans?date=${this.date}`;
  readonly dayText = dayLabel(this.date, today());
  readonly fullDate = shortDate(this.date);

  readonly rep = signal<TeamMember | null>(null);
  readonly stops = signal<PlanStop[]>([]);
  readonly note = signal('');
  readonly saved = signal<VisitPlan | null>(null);
  readonly previous = signal<VisitPlan | null>(null);
  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);
  readonly saving = signal(false);
  readonly saveError = signal<string | null>(null);

  readonly repName = computed(() => {
    const r = this.rep();
    return r ? r.fullName || r.email || 'Rep' : 'Rep';
  });
  readonly dirty = computed(() => {
    const s = this.saved();
    const ids = this.stops().map((x) => x.customerId);
    const savedIds = s?.stops.map((x) => x.customerId) ?? [];
    return ids.join() !== savedIds.join() || this.note().trim() !== (s?.note ?? '');
  });
  readonly saveLabel = computed(() => (this.saved() && !this.stops().length ? 'Clear plan' : 'Save plan'));

  // Customer picker
  readonly pickOpen = signal(false);
  readonly pickFilter = signal<PickFilter>('mine');
  readonly pickSearch = signal('');
  readonly pickResults = signal<CustomerSummary[]>([]);
  readonly picked = signal<CustomerSummary[]>([]);
  readonly pickLoading = signal(false);
  readonly pickError = signal<string | null>(null);

  readonly pickList = computed(() => {
    const onRoute = new Set(this.stops().map((s) => s.customerId));
    return this.pickResults().filter(
      (c) => c.active && !onRoute.has(c.id) && (this.pickFilter() === 'all' || c.assignedTo === this.repId),
    );
  });

  constructor() {
    addIcons({ addOutline, arrowUpOutline, arrowDownOutline, trashOutline, closeOutline, copyOutline });
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.loadError.set(null);
    try {
      const team = await this.teamService.list();
      const me = this.auth.profile()?.userId ?? null;
      const rep = plannableReps(team, this.auth.role(), me).find((m) => m.userId === this.repId) ?? null;
      this.rep.set(rep);
      if (!rep) return;
      const [plan, previous] = await Promise.all([
        this.plans.get(this.repId, this.date),
        this.plans.nearest(this.repId, this.date, -1),
      ]);
      this.saved.set(plan);
      this.stops.set(plan?.stops ?? []);
      this.note.set(plan?.note ?? '');
      this.previous.set(previous);
    } catch (e) {
      this.loadError.set(e instanceof Error ? e.message : 'Could not load the visit plan.');
    } finally {
      this.loading.set(false);
    }
  }

  subtitle(s: PlanStop): string {
    return [s.category, s.city].filter(Boolean).join(' · ');
  }

  back(): void {
    void this.nav.navigateBack('/app/plans', { queryParams: { date: this.date } });
  }

  moveStop(index: number, by: -1 | 1): void {
    this.stops.set(move(this.stops(), index, by));
  }

  removeStop(index: number): void {
    this.stops.set(this.stops().filter((_, i) => i !== index));
  }

  copyPrevious(): void {
    const p = this.previous();
    if (!p) return;
    this.stops.set([...p.stops]);
    if (!this.note().trim()) this.note.set(p.note ?? '');
  }

  previousLabel(p: VisitPlan): string {
    return `${shortDate(p.date)} · ${p.stops.length} ${p.stops.length === 1 ? 'visit' : 'visits'}`;
  }

  openPicker(): void {
    this.picked.set([]);
    this.pickSearch.set('');
    this.pickOpen.set(true);
    void this.searchCustomers();
  }

  onPickSearch(value: string | null | undefined): void {
    this.pickSearch.set(value ?? '');
    void this.searchCustomers();
  }

  async searchCustomers(): Promise<void> {
    this.pickLoading.set(true);
    this.pickError.set(null);
    try {
      this.pickResults.set(await this.customers.list(this.pickSearch()));
    } catch (e) {
      this.pickError.set(e instanceof Error ? e.message : 'Could not load customers.');
    } finally {
      this.pickLoading.set(false);
    }
  }

  isPicked(id: string): boolean {
    return this.picked().some((c) => c.id === id);
  }

  togglePick(c: CustomerSummary, on: boolean): void {
    this.picked.set(
      on ? [...this.picked().filter((x) => x.id !== c.id), c] : this.picked().filter((x) => x.id !== c.id),
    );
  }

  addPicked(): void {
    this.stops.set([...this.stops(), ...this.picked().map(asStop)]);
    this.pickOpen.set(false);
  }

  async save(): Promise<void> {
    this.saving.set(true);
    this.saveError.set(null);
    const ids = this.stops().map((s) => s.customerId);
    const error = await this.plans.save(this.repId, this.date, ids, this.note().trim() || null);
    this.saving.set(false);
    if (error) {
      this.saveError.set(error);
      return;
    }
    const message = ids.length
      ? `Saved ${this.repName()}'s plan for ${this.fullDate}`
      : `Cleared ${this.repName()}'s plan for ${this.fullDate}`;
    const t = await this.toasts.create({ message, duration: 2500, color: 'dark' });
    await t.present();
    this.back();
  }
}
