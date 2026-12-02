import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  AlertController,
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonMenuButton,
  IonSegment,
  IonSegmentButton,
  IonSpinner,
  IonTitle,
  IonToolbar,
  ToastController,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import { cloudUploadOutline, imageOutline } from 'ionicons/icons';

import { AuthService } from '../core/auth.service';
import { SettingsService } from '../core/settings.service';
import { today } from '../plans/dates';
import { formatPrice } from '../products/products.service';

import { CollectSheetComponent } from './collect-sheet.component';
import type { Bill, Collection, CollectionStatus } from './collections.service';
import {
  canReview,
  COLLECTION_PAGE_SIZE,
  COLLECTION_STATUS_LABEL,
  CollectionsService,
  daysOverdue,
  dueLeft,
} from './collections.service';

type View = 'dues' | CollectionStatus;

@Component({
  selector: 'app-collections',
  templateUrl: 'collections.page.html',
  styleUrls: ['collections.page.scss'],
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
    IonSpinner,
    CollectSheetComponent,
  ],
})
export class CollectionsPage {
  private readonly auth = inject(AuthService);
  private readonly collections = inject(CollectionsService);
  private readonly alerts = inject(AlertController);
  private readonly toasts = inject(ToastController);

  /** Reviewers start on what needs their approval; reps start on what is due. */
  private readonly settingsSvc = inject(SettingsService);
  readonly view = signal<View>(this.auth.role() === 'rep' ? 'dues' : 'pending');
  readonly bills = signal<Bill[]>([]);
  readonly items = signal<Collection[]>([]);
  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);
  readonly busyId = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly collecting = signal<Bill | null>(null);
  readonly proofs = signal<Record<string, string>>({});

  readonly isAdmin = computed(() => this.auth.role() === 'admin');
  readonly showRep = computed(() => this.auth.role() !== 'rep');
  readonly totalDue = computed(() => this.bills().reduce((s, b) => s + b.outstanding, 0));
  readonly totalShown = computed(() => this.items().reduce((s, c) => s + c.amount, 0));
  readonly pageSize = COLLECTION_PAGE_SIZE;
  readonly price = formatPrice;
  readonly left = dueLeft;
  readonly statusLabel = COLLECTION_STATUS_LABEL;
  private readonly todayIso = today();

  constructor() {
    addIcons({ cloudUploadOutline, imageOutline });
  }

  ionViewWillEnter(): void {
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.loadError.set(null);
    try {
      const v = this.view();
      if (v === 'dues') this.bills.set(await this.collections.openBills());
      else {
        this.items.set(await this.collections.list(v));
        void this.loadProofs();
      }
    } catch (e) {
      this.loadError.set(e instanceof Error ? e.message : 'Could not load collections.');
    } finally {
      this.loading.set(false);
    }
  }

  private async loadProofs(): Promise<void> {
    const out: Record<string, string> = {};
    for (const c of this.items()) {
      if (!c.attachmentPath) continue;
      const url = await this.collections.proofUrl(c.attachmentPath);
      if (url) out[c.id] = url;
    }
    this.proofs.set(out);
  }

  setView(value: unknown): void {
    this.view.set(value as View);
    this.error.set(null);
    void this.load();
  }

  overdue(b: Bill): number {
    return daysOverdue(b.dueDate, this.todayIso);
  }

  shortDate(iso: string): string {
    return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' }).format(new Date(iso));
  }

  when(iso: string): string {
    return new Intl.DateTimeFormat('en-IN', {
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(iso));
  }

  reviewLine(c: Collection): string {
    const line = `${COLLECTION_STATUS_LABEL[c.status]} by ${c.reviewerName ?? 'someone'}`;
    return c.reviewNote ? `${line}: “${c.reviewNote}”` : line;
  }

  mayReview(c: Collection): boolean {
    return c.status === 'pending' && canReview(this.auth.role(), c.repId === this.auth.profile()?.userId);
  }

  async approve(c: Collection): Promise<void> {
    await this.review(c, true, null);
  }

  async reject(c: Collection): Promise<void> {
    const alert = await this.alerts.create({
      header: 'Reject this collection?',
      message: `${formatPrice(c.amount)} from ${c.customerName}. ${c.repName ?? 'The rep'} will see your reason.`,
      inputs: [{ name: 'reason', type: 'text', placeholder: 'Reason', attributes: { 'aria-label': 'Reason' } }],
      buttons: [
        { text: 'Keep it', role: 'cancel' },
        { text: 'Reject', role: 'destructive' },
      ],
    });
    await alert.present();
    const { role, data } = await alert.onDidDismiss<{ values: { reason?: string } }>();
    if (role !== 'destructive') return;
    const note = data?.values.reason?.trim() || null;
    if (!note) {
      this.error.set('Give a reason for rejecting.');
      return;
    }
    await this.review(c, false, note);
  }

  private async review(c: Collection, approve: boolean, note: string | null): Promise<void> {
    this.busyId.set(c.id);
    this.error.set(null);
    const error = await this.collections.review(c.id, approve, note);
    this.busyId.set(null);
    if (error) {
      this.error.set(error);
      return;
    }
    await this.toast(approve ? `Approved ${formatPrice(c.amount)}` : 'Collection rejected');
    await this.load();
  }

  async onSaved(e: { amount: number }): Promise<void> {
    this.collecting.set(null);
    await this.toast(
      `Collected ${formatPrice(e.amount)}. ${this.settingsSvc.settings().rules.collectionsNeedApproval ? 'Waiting for approval.' : 'Bill updated.'}`,
    );
    await this.load();
  }

  private async toast(message: string): Promise<void> {
    const t = await this.toasts.create({ message, duration: 2500, color: 'dark' });
    await t.present();
  }
}
