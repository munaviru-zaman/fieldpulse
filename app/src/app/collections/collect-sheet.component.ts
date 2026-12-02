import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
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
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import { cameraOutline, closeOutline } from 'ionicons/icons';

import { SettingsService } from '../core/settings.service';
import { formatPrice } from '../products/products.service';
import { shrinkPhoto } from '../visits/visits.service';

import type { Bill, PayMethod } from './collections.service';
import { collectionProblem, CollectionsService, dueLeft } from './collections.service';

/** Bottom sheet to record money collected against one bill. Open it by setting `bill`. */
@Component({
  selector: 'app-collect-sheet',
  templateUrl: 'collect-sheet.component.html',
  styleUrls: ['collect-sheet.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    IonModal,
    IonHeader,
    IonToolbar,
    IonTitle,
    IonButtons,
    IonButton,
    IonIcon,
    IonContent,
    IonInput,
    IonTextarea,
    IonSpinner,
  ],
})
export class CollectSheetComponent {
  private readonly collections = inject(CollectionsService);

  readonly bill = input<Bill | null>(null);
  readonly visitId = input<string | null>(null);
  readonly closed = output();
  readonly saved = output<{ amount: number; method: PayMethod }>();

  private readonly settings = inject(SettingsService).settings;
  /** Only the payment methods the company accepts (Settings). */
  readonly methods = computed(() => this.settings().lists.paymentMethods);
  readonly needsApproval = computed(() => this.settings().rules.collectionsNeedApproval);
  readonly amount = signal<number | null>(null);
  readonly method = signal<PayMethod | null>(null);
  readonly reference = signal('');
  readonly notes = signal('');
  readonly photo = signal<Blob | null>(null);
  readonly photoPreview = signal<string | null>(null);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);

  readonly left = computed(() => {
    const b = this.bill();
    return b ? dueLeft(b) : 0;
  });
  readonly price = formatPrice;

  constructor() {
    addIcons({ cameraOutline, closeOutline });
    // Fresh form each time a bill is opened; the amount starts at what is still due.
    effect(() => {
      const b = this.bill();
      if (!b) return;
      // Only the bill should re-run this; resetting reads other signals.
      untracked(() => {
        this.amount.set(dueLeft(b));
        this.method.set(null);
        this.reference.set('');
        this.notes.set('');
        this.clearPhoto();
        this.error.set(null);
      });
    });
  }

  setAmount(value: string | number | null | undefined): void {
    if (value === '' || value === null || value === undefined) {
      this.amount.set(null);
      return;
    }
    const n = typeof value === 'number' ? value : Number(String(value).replace(/[₹,\s]/g, ''));
    this.amount.set(Number.isFinite(n) ? n : null);
  }

  async onPhoto(event: Event): Promise<void> {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    try {
      const small = await shrinkPhoto(file);
      this.clearPhoto();
      this.photo.set(small);
      this.photoPreview.set(URL.createObjectURL(small));
    } catch {
      this.error.set('That file is not a photo we can read. Take the photo again.');
    }
  }

  clearPhoto(): void {
    const url = this.photoPreview();
    if (url) URL.revokeObjectURL(url);
    this.photo.set(null);
    this.photoPreview.set(null);
  }

  async save(): Promise<void> {
    const b = this.bill();
    if (!b) return;
    const problem = collectionProblem(
      { amount: this.amount(), method: this.method(), reference: this.reference() },
      this.left(),
    );
    if (problem) {
      this.error.set(problem);
      return;
    }
    const amount = this.amount() ?? 0;
    const method = this.method() as PayMethod;
    this.busy.set(true);
    this.error.set(null);
    const error = await this.collections.record({
      billId: b.id,
      amount,
      method,
      reference: method === 'Cash' ? null : this.reference().trim(),
      notes: this.notes().trim() || null,
      photo: this.photo(),
      visitId: this.visitId(),
    });
    this.busy.set(false);
    if (error) {
      this.error.set(error);
      return;
    }
    this.clearPhoto();
    this.saved.emit({ amount, method });
  }
}
