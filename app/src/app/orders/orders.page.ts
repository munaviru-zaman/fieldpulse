import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonMenuButton,
  IonSegment,
  IonSegmentButton,
  IonSpinner,
  IonTitle,
  IonToolbar,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import { addOutline } from 'ionicons/icons';

import { AuthService } from '../core/auth.service';
import { formatPrice } from '../products/products.service';

import type { OrderStatus, OrderSummary } from './orders.service';
import { ORDER_PAGE_SIZE, OrdersService, STATUS_LABEL } from './orders.service';

type Filter = 'open' | 'delivered' | 'cancelled' | 'all';

@Component({
  selector: 'app-orders',
  templateUrl: 'orders.page.html',
  styleUrls: ['orders.page.scss'],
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
    IonList,
    IonItem,
    IonLabel,
    IonSpinner,
  ],
})
export class OrdersPage {
  private readonly auth = inject(AuthService);
  private readonly orders = inject(OrdersService);

  readonly filter = signal<Filter>('open');
  readonly items = signal<OrderSummary[]>([]);
  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);
  readonly showRep = computed(() => this.auth.role() !== 'rep');
  readonly pageSize = ORDER_PAGE_SIZE;
  readonly openTotal = computed(() =>
    this.items()
      .filter((o) => o.status !== 'cancelled')
      .reduce((sum, o) => sum + o.total, 0),
  );

  readonly price = formatPrice;
  readonly label = STATUS_LABEL;

  constructor() {
    addIcons({ addOutline });
  }

  ionViewWillEnter(): void {
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.loadError.set(null);
    try {
      this.items.set(await this.orders.list(this.filter()));
    } catch (e) {
      this.loadError.set(e instanceof Error ? e.message : 'Could not load orders.');
    } finally {
      this.loading.set(false);
    }
  }

  setFilter(value: unknown): void {
    this.filter.set(value as Filter);
    void this.load();
  }

  when(o: OrderSummary): string {
    return new Intl.DateTimeFormat('en-IN', {
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(o.createdAt));
  }

  statusClass(s: OrderStatus): string {
    return `chip s-${s}`;
  }
}
