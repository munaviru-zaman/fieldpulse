import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import {
  AlertController,
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonInput,
  IonItem,
  IonLabel,
  IonList,
  IonMenuButton,
  IonModal,
  IonSearchbar,
  IonSpinner,
  IonText,
  IonTitle,
  IonToggle,
  IonToolbar,
  ToastController,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import { addOutline, closeOutline, cloudUploadOutline } from 'ionicons/icons';

import { AuthService } from '../core/auth.service';

import type { Product, ProductInput } from './products.service';
import { formatPrice, PRODUCT_PAGE_SIZE, ProductsService } from './products.service';

const blank = (v: string) => (v.trim() === '' ? null : v.trim());
const AMOUNT = /^\d+(\.\d{1,2})?$/;
const PERCENT = /^\d{1,3}(\.\d{1,2})?$/;

@Component({
  selector: 'app-products',
  templateUrl: 'products.page.html',
  styleUrls: ['products.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    RouterLink,
    IonHeader,
    IonToolbar,
    IonButtons,
    IonMenuButton,
    IonTitle,
    IonButton,
    IonIcon,
    IonContent,
    IonSearchbar,
    IonList,
    IonItem,
    IonLabel,
    IonSpinner,
    IonModal,
    IonInput,
    IonToggle,
    IonText,
  ],
})
export class ProductsPage {
  private readonly auth = inject(AuthService);
  private readonly products = inject(ProductsService);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly toasts = inject(ToastController);
  private readonly alerts = inject(AlertController);

  readonly canManage = computed(() => ['admin', 'manager'].includes(this.auth.role() ?? ''));
  readonly isAdmin = computed(() => this.auth.role() === 'admin');

  readonly items = signal<Product[]>([]);
  readonly search = signal('');
  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);
  readonly pageSize = PRODUCT_PAGE_SIZE;
  readonly price = formatPrice;

  readonly formOpen = signal(false);
  readonly editing = signal<Product | null>(null);
  readonly busy = signal(false);
  readonly formError = signal<string | null>(null);
  readonly form = this.fb.group({
    name: ['', [Validators.required, Validators.maxLength(160)]],
    sku: ['', Validators.maxLength(60)],
    category: ['', Validators.maxLength(60)],
    unit: ['pcs', [Validators.required, Validators.maxLength(20)]],
    price: ['', [Validators.required, Validators.pattern(AMOUNT)]],
    mrp: ['', Validators.pattern(AMOUNT)],
    taxRate: ['18', [Validators.required, Validators.pattern(PERCENT), Validators.max(100)]],
    hsn: ['', Validators.maxLength(10)],
    active: [true],
  });

  constructor() {
    addIcons({ addOutline, closeOutline, cloudUploadOutline });
  }

  /** Ionic keeps this page alive under the import page, so refresh each time it is shown. */
  ionViewWillEnter(): void {
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.loadError.set(null);
    try {
      this.items.set(await this.products.list(this.search(), this.canManage()));
    } catch (e) {
      this.loadError.set(e instanceof Error ? e.message : 'Could not load products.');
    } finally {
      this.loading.set(false);
    }
  }

  onSearch(value: string | null | undefined): void {
    this.search.set(value ?? '');
    void this.load();
  }

  details(p: Product): string {
    return [p.sku, `per ${p.unit}`, p.category].filter(Boolean).join(' · ');
  }

  open(p: Product | null): void {
    if (!this.canManage()) return;
    this.editing.set(p);
    this.form.reset({
      name: p?.name ?? '',
      sku: p?.sku ?? '',
      category: p?.category ?? '',
      unit: p?.unit ?? 'pcs',
      price: p ? String(p.price) : '',
      mrp: p?.mrp != null ? String(p.mrp) : '',
      taxRate: p ? String(p.taxRate) : '18',
      hsn: p?.hsn ?? '',
      active: p?.active ?? true,
    });
    this.formError.set(null);
    this.formOpen.set(true);
  }

  async save(): Promise<void> {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const v = this.form.getRawValue();
    const input: ProductInput = {
      name: v.name.trim(),
      sku: blank(v.sku),
      category: blank(v.category),
      unit: v.unit.trim(),
      price: Number(v.price),
      mrp: blank(v.mrp) === null ? null : Number(v.mrp),
      taxRate: Number(v.taxRate),
      hsn: blank(v.hsn),
      active: v.active,
    };
    const current = this.editing();
    this.busy.set(true);
    this.formError.set(null);
    const error = current ? await this.products.update(current.id, input) : await this.products.create(input);
    this.busy.set(false);
    if (error) {
      this.formError.set(error);
      return;
    }
    this.formOpen.set(false);
    await this.toast(current ? `Saved ${input.name}` : `Added ${input.name}`);
    await this.load();
  }

  async remove(): Promise<void> {
    const p = this.editing();
    if (!p) return;
    const alert = await this.alerts.create({
      header: `Delete ${p.name}?`,
      message: 'This cannot be undone. To stop selling it but keep history, switch it to inactive instead.',
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        { text: 'Delete', role: 'destructive' },
      ],
    });
    await alert.present();
    if ((await alert.onDidDismiss()).role !== 'destructive') return;
    const error = await this.products.remove(p.id);
    if (error) {
      this.formError.set(error);
      return;
    }
    this.formOpen.set(false);
    await this.toast(`Deleted ${p.name}`);
    await this.load();
  }

  private async toast(message: string): Promise<void> {
    const t = await this.toasts.create({ message, duration: 2500, color: 'dark' });
    await t.present();
  }
}
