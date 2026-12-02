import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import type { OnInit } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  AlertController,
  IonBackButton,
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonSpinner,
  IonTitle,
  IonToolbar,
  ToastController,
} from '@ionic/angular';

import { AuthService } from '../core/auth.service';
import { SettingsService } from '../core/settings.service';
import { formatPrice } from '../products/products.service';

import type { Order, OrderStatus } from './orders.service';
import { nextStatuses, OrdersService, STATUS_LABEL } from './orders.service';

const ACTION_LABEL: Record<OrderStatus, string> = {
  placed: 'Placed',
  confirmed: 'Confirm order',
  dispatched: 'Mark dispatched',
  delivered: 'Mark delivered',
  cancelled: 'Cancel order',
};

@Component({
  selector: 'app-order-detail',
  templateUrl: 'order-detail.page.html',
  styleUrls: ['order-detail.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, IonHeader, IonToolbar, IonButtons, IonBackButton, IonTitle, IonContent, IonButton, IonSpinner],
})
export class OrderDetailPage implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly orders = inject(OrdersService);
  private readonly alerts = inject(AlertController);
  private readonly toasts = inject(ToastController);
  private readonly id = inject(ActivatedRoute).snapshot.paramMap.get('id') ?? '';

  readonly order = signal<Order | null>(null);
  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);

  readonly actions = computed(() => {
    const o = this.order();
    if (!o) return [];
    return nextStatuses(o.status, this.auth.role(), o.repId === this.auth.profile()?.userId).map((s) => ({
      status: s,
      label: ACTION_LABEL[s],
      danger: s === 'cancelled',
    }));
  });

  readonly price = formatPrice;
  private readonly settingsSvc = inject(SettingsService);
  /** The company's tax name, e.g. GST or VAT. */
  readonly tax = computed(() => this.settingsSvc.settings().taxLabel);
  readonly label = STATUS_LABEL;

  ngOnInit(): void {
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.loadError.set(null);
    try {
      this.order.set(await this.orders.get(this.id));
    } catch (e) {
      this.loadError.set(e instanceof Error ? e.message : 'Could not load this order.');
    } finally {
      this.loading.set(false);
    }
  }

  when(at: string): string {
    return new Intl.DateTimeFormat('en-IN', {
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(at));
  }

  qty(n: number): string {
    return Number.isInteger(n) ? String(n) : n.toFixed(3).replace(/0+$/, '');
  }

  async change(status: OrderStatus): Promise<void> {
    let note: string | null = null;
    if (status === 'cancelled') {
      const alert = await this.alerts.create({
        header: 'Cancel this order?',
        message: 'The office will see your reason.',
        inputs: [{ name: 'reason', type: 'text', placeholder: 'Reason', attributes: { 'aria-label': 'Reason' } }],
        buttons: [
          { text: 'Keep order', role: 'cancel' },
          { text: 'Cancel order', role: 'destructive' },
        ],
      });
      await alert.present();
      const { role, data } = await alert.onDidDismiss<{ values: { reason?: string } }>();
      if (role !== 'destructive') return;
      note = data?.values.reason?.trim() || null;
      if (!note) {
        this.error.set('Give a reason for cancelling.');
        return;
      }
    }
    this.busy.set(true);
    this.error.set(null);
    const error = await this.orders.setStatus(this.id, status, note);
    this.busy.set(false);
    if (error) {
      this.error.set(error);
      return;
    }
    const t = await this.toasts.create({
      message: `Order ${STATUS_LABEL[status].toLowerCase()}`,
      duration: 2000,
      color: 'dark',
    });
    await t.present();
    await this.load();
  }
}
