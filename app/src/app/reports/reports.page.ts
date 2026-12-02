import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonInput,
  IonMenuButton,
  IonSegment,
  IonSegmentButton,
  IonSelect,
  IonSelectOption,
  IonSpinner,
  IonTitle,
  IonToolbar,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import { downloadOutline } from 'ionicons/icons';

import { AuthService } from '../core/auth.service';
import { SettingsService } from '../core/settings.service';
import { isIsoDate, today } from '../plans/dates';
import { formatPrice } from '../products/products.service';
import type { TeamMember } from '../team/team.service';
import { TeamService } from '../team/team.service';

import type { RangeKey, Report } from './reports.service';
import { dayCsv, downloadCsv, hoursMinutes, rangeFor, ReportsService, repCsv, totals } from './reports.service';

type ExportKind = 'reps' | 'days' | 'visits' | 'orders' | 'collections';

/** Visits, orders and collections by rep and by day, for a date range, with CSV downloads. */
@Component({
  selector: 'app-reports',
  templateUrl: 'reports.page.html',
  styleUrls: ['reports.page.scss'],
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
    IonInput,
    IonSelect,
    IonSelectOption,
    IonButton,
    IonIcon,
    IonSpinner,
  ],
})
export class ReportsPage {
  private readonly auth = inject(AuthService);
  private readonly reports = inject(ReportsService);
  private readonly teamService = inject(TeamService);
  readonly settings = inject(SettingsService).settings;

  readonly todayIso = today();
  readonly range = signal<RangeKey>('today');
  readonly from = signal(this.todayIso);
  readonly to = signal(this.todayIso);
  readonly repId = signal<string>('');
  readonly team = signal<TeamMember[]>([]);
  readonly report = signal<Report | null>(null);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly exporting = signal<ExportKind | null>(null);
  readonly exportError = signal<string | null>(null);

  readonly canPickRep = computed(() => this.auth.role() !== 'rep');
  /** Admins pick anyone; managers themselves and their reps (the database narrows it again). */
  readonly people = computed(() => {
    const me = this.auth.profile()?.userId;
    const all = this.team().filter((m) => m.active);
    return this.auth.role() === 'admin' ? all : all.filter((m) => m.userId === me || m.managerId === me);
  });
  readonly total = computed(() => totals(this.report()?.byRep ?? []));
  readonly multiDay = computed(() => (this.report()?.byDay.length ?? 0) > 1);
  /** Tallest day, so bars are scaled against it; at least 1 to avoid dividing by zero. */
  /** Label every few days so a 30-day axis stays readable on a phone. */
  readonly labelEvery = computed(() => Math.max(1, Math.ceil((this.report()?.byDay.length ?? 1) / 7)));
  readonly peak = computed(() => Math.max(1, ...(this.report()?.byDay ?? []).map((d) => d.orderValue)));

  readonly price = (v: number): string => formatPrice(v).replace(/\.00$/, '');
  readonly hm = hoursMinutes;

  constructor() {
    addIcons({ downloadOutline });
  }

  ionViewWillEnter(): void {
    void this.load();
    if (this.canPickRep() && !this.team().length) {
      void this.teamService
        .list()
        .then((t) => this.team.set(t))
        .catch(() => undefined);
    }
  }

  setRange(value: unknown): void {
    const key = value as RangeKey;
    this.range.set(key);
    if (key !== 'custom') {
      const r = rangeFor(key, this.todayIso);
      this.from.set(r.from);
      this.to.set(r.to);
      void this.load();
    }
  }

  setCustom(which: 'from' | 'to', value: string | null | undefined): void {
    if (!isIsoDate(value)) return;
    (which === 'from' ? this.from : this.to).set(value);
    void this.load();
  }

  setRep(value: string): void {
    this.repId.set(value ?? '');
    void this.load();
  }

  async load(): Promise<void> {
    if (this.to() < this.from()) {
      this.error.set('Pick a start date on or before the end date.');
      return;
    }
    this.loading.set(true);
    this.error.set(null);
    try {
      this.report.set(await this.reports.report(this.from(), this.to(), this.repId() || null));
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'Could not load the report.');
    } finally {
      this.loading.set(false);
    }
  }

  dayLabel(iso: string): string {
    return new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }).format(
      new Date(`${iso}T00:00:00`),
    );
  }

  shortDay(iso: string): string {
    return String(Number(iso.slice(8)));
  }

  rangeText(): string {
    return this.from() === this.to()
      ? this.dayLabel(this.from())
      : `${this.dayLabel(this.from())} – ${this.dayLabel(this.to())}`;
  }

  async export(kind: ExportKind): Promise<void> {
    const r = this.report();
    if (!r) return;
    this.exporting.set(kind);
    this.exportError.set(null);
    const rep = this.repId() || null;
    const name = (what: string) => `fieldpulse-${what}-${this.from()}-to-${this.to()}.csv`;
    try {
      if (kind === 'reps') downloadCsv(name('by-rep'), repCsv(r));
      if (kind === 'days') downloadCsv(name('by-day'), dayCsv(r));
      if (kind === 'visits') downloadCsv(name('visits'), await this.reports.visitsCsv(this.from(), this.to(), rep));
      if (kind === 'orders') downloadCsv(name('orders'), await this.reports.ordersCsv(this.from(), this.to(), rep));
      if (kind === 'collections')
        downloadCsv(name('collections'), await this.reports.collectionsCsv(this.from(), this.to(), rep));
    } catch (e) {
      this.exportError.set(e instanceof Error ? e.message : 'Could not export. Try again.');
    } finally {
      this.exporting.set(null);
    }
  }
}
