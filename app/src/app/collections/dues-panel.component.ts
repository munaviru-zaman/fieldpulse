import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import type { OnInit } from '@angular/core';
import { IonButton, IonSpinner, ToastController } from '@ionic/angular';

import { SettingsService } from '../core/settings.service';
import type { Customer } from '../customers/customers.service';
import { today } from '../plans/dates';
import { formatPrice } from '../products/products.service';
import { VisitsService } from '../visits/visits.service';

import { CollectSheetComponent } from './collect-sheet.component';
import type { Bill, Collection } from './collections.service';
import { COLLECTION_STATUS_LABEL, CollectionsService, daysOverdue, dueLeft } from './collections.service';

/** Outstanding bills for one customer, with "Collect", and the latest collections. Sits on the customer page. */
@Component({
  selector: 'app-dues-panel',
  templateUrl: 'dues-panel.component.html',
  styleUrls: ['dues-panel.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonButton, IonSpinner, CollectSheetComponent],
})
export class DuesPanelComponent implements OnInit {
  private readonly collections = inject(CollectionsService);
  private readonly visits = inject(VisitsService);
  private readonly toasts = inject(ToastController);

  private readonly settingsSvc = inject(SettingsService);
  readonly customer = input.required<Customer>();

  readonly bills = signal<Bill[]>([]);
  readonly recent = signal<Collection[]>([]);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly collecting = signal<Bill | null>(null);
  /** The visit in progress at this shop, so the collection is linked to it. */
  readonly visitId = signal<string | null>(null);

  readonly totalDue = computed(() => this.bills().reduce((s, b) => s + b.outstanding, 0));
  readonly price = formatPrice;
  readonly left = dueLeft;
  readonly statusLabel = COLLECTION_STATUS_LABEL;
  private readonly todayIso = today();

  ngOnInit(): void {
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      const id = this.customer().id;
      const [bills, recent] = await Promise.all([this.collections.openBills(id), this.collections.list('all', id)]);
      this.bills.set(bills);
      this.recent.set(recent.slice(0, 5));
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'Could not load bills.');
    } finally {
      this.loading.set(false);
    }
  }

  /** Opens the sheet; links the collection to the visit in progress here, if any (checked now, not at page load). */
  async collect(b: Bill): Promise<void> {
    const open = await this.visits.current().catch(() => null);
    this.visitId.set(open && open.customerId === this.customer().id ? open.id : null);
    this.collecting.set(b);
  }

  overdue(b: Bill): number {
    return daysOverdue(b.dueDate, this.todayIso);
  }

  shortDate(iso: string): string {
    return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' }).format(new Date(iso));
  }

  async onSaved(e: { amount: number }): Promise<void> {
    this.collecting.set(null);
    const t = await this.toasts.create({
      message: `Collected ${formatPrice(e.amount)}. ${this.settingsSvc.settings().rules.collectionsNeedApproval ? 'Waiting for approval.' : 'Bill updated.'}`,
      duration: 2500,
      color: 'dark',
    });
    await t.present();
    await this.load();
  }
}
