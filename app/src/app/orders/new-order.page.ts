import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import type { OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import {
  IonBackButton,
  IonButton,
  IonButtons,
  IonContent,
  IonFooter,
  IonHeader,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonSearchbar,
  IonSpinner,
  IonTextarea,
  IonTitle,
  IonToolbar,
  NavController,
  ToastController,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import { addOutline, removeOutline } from 'ionicons/icons';

import { SettingsService } from '../core/settings.service';
import type { CustomerSummary } from '../customers/customers.service';
import { CustomersService } from '../customers/customers.service';
import type { Product } from '../products/products.service';
import { formatPrice, ProductsService } from '../products/products.service';

import { cartTotals, OrdersService } from './orders.service';

/** Clamps a typed quantity to a sensible number (3 decimals for loose goods). */
export function cleanQty(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(100000, Math.round(n * 1000) / 1000);
}

@Component({
  selector: 'app-new-order',
  templateUrl: 'new-order.page.html',
  styleUrls: ['new-order.page.scss'],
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
    IonSearchbar,
    IonList,
    IonItem,
    IonLabel,
    IonButton,
    IonIcon,
    IonSpinner,
    IonTextarea,
  ],
})
export class NewOrderPage implements OnInit {
  private readonly customers = inject(CustomersService);
  private readonly products = inject(ProductsService);
  private readonly orders = inject(OrdersService);
  private readonly nav = inject(NavController);
  private readonly toasts = inject(ToastController);
  private readonly query = inject(ActivatedRoute).snapshot.queryParamMap;

  readonly visitId = this.query.get('visit');
  readonly backHref = this.query.get('customer') ? `/app/customers/${this.query.get('customer')}` : '/app/orders';

  readonly customer = signal<{ id: string; name: string } | null>(null);
  readonly customerResults = signal<CustomerSummary[]>([]);
  readonly catalogue = signal<Product[]>([]);
  /** Products in the cart, kept even when a new search hides them from the list. */
  readonly cart = signal<Map<string, { product: Product; qty: number }>>(new Map());
  readonly notes = signal('');
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);

  readonly lines = computed(() => [...this.cart().values()]);
  readonly totals = computed(() =>
    cartTotals(this.lines().map((l) => ({ qty: l.qty, price: l.product.price, taxRate: l.product.taxRate }))),
  );
  readonly price = formatPrice;
  private readonly settingsSvc = inject(SettingsService);
  /** The company's tax name, e.g. GST or VAT. */
  readonly tax = computed(() => this.settingsSvc.settings().taxLabel);

  constructor() {
    addIcons({ addOutline, removeOutline });
  }

  ngOnInit(): void {
    void this.init();
  }

  private async init(): Promise<void> {
    const id = this.query.get('customer');
    try {
      const [c, catalogue] = await Promise.all([
        id ? this.customers.get(id) : Promise.resolve(null),
        this.products.list(''),
      ]);
      if (c) this.customer.set({ id: c.id, name: c.name });
      else if (!id) this.customerResults.set(await this.customers.list(''));
      this.catalogue.set(catalogue);
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'Could not load.');
    } finally {
      this.loading.set(false);
    }
  }

  async searchCustomers(text: string | null | undefined): Promise<void> {
    this.customerResults.set(await this.customers.list(text ?? '').catch(() => []));
  }

  pickCustomer(c: CustomerSummary): void {
    this.customer.set({ id: c.id, name: c.name });
  }

  async searchProducts(text: string | null | undefined): Promise<void> {
    this.catalogue.set(await this.products.list(text ?? '').catch(() => []));
  }

  qty(id: string): number {
    return this.cart().get(id)?.qty ?? 0;
  }

  setQty(product: Product, value: unknown): void {
    const next = new Map(this.cart());
    const qty = cleanQty(value);
    if (qty) next.set(product.id, { product, qty });
    else next.delete(product.id);
    this.cart.set(next);
  }

  step(product: Product, by: 1 | -1): void {
    this.setQty(product, Math.max(0, Math.floor(this.qty(product.id)) + by));
  }

  async place(): Promise<void> {
    const c = this.customer();
    if (!c || !this.lines().length) return;
    this.busy.set(true);
    this.error.set(null);
    const result = await this.orders.place(
      c.id,
      this.lines().map((l) => ({ productId: l.product.id, qty: l.qty })),
      this.visitId,
      this.notes().trim() || null,
    );
    this.busy.set(false);
    if ('error' in result) {
      this.error.set(result.error);
      return;
    }
    const t = await this.toasts.create({ message: `Order placed for ${c.name}`, duration: 2500, color: 'dark' });
    await t.present();
    await this.nav.navigateForward(['/app/orders', result.id], { replaceUrl: true });
  }
}
