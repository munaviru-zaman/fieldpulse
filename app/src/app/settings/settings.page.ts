import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonInput,
  IonMenuButton,
  IonSegment,
  IonSegmentButton,
  IonSelect,
  IonSelectOption,
  IonSpinner,
  IonTitle,
  IonToggle,
  IonToolbar,
  ToastController,
} from '@ionic/angular';

import type {
  CompanySettings,
  CustomEntity,
  CustomField,
  FieldType,
  ModuleKey,
  PaymentMethod,
  StageKey,
} from '../core/settings';
import { ALL_PAYMENT_METHODS, FIELD_TYPE_LABEL, fieldKey } from '../core/settings';
import { SettingsService } from '../core/settings.service';
import { STAGE_LABEL } from '../leads/leads.service';

import { ListEditorComponent } from './list-editor.component';

const ENTITY_LABEL: Record<CustomEntity, string> = { customers: 'Customers', leads: 'Leads', visits: 'Visits' };

/** Admin settings: modules, rules, the company's own lists, and custom fields. */
@Component({
  selector: 'app-settings',
  templateUrl: 'settings.page.html',
  styleUrls: ['settings.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    IonHeader,
    IonToolbar,
    IonButtons,
    IonMenuButton,
    IonTitle,
    IonContent,
    IonButton,
    IonToggle,
    IonInput,
    IonSelect,
    IonSelectOption,
    IonSegment,
    IonSegmentButton,
    IonSpinner,
    ListEditorComponent,
  ],
})
export class SettingsPage {
  private readonly service = inject(SettingsService);
  private readonly toasts = inject(ToastController);

  /** The edited copy; nothing changes for the team until "Save settings". */
  readonly draft = signal<CompanySettings>(structuredClone(this.service.settings()));
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly dirty = computed(() => JSON.stringify(this.draft()) !== JSON.stringify(this.service.settings()));

  readonly entity = signal<CustomEntity>('customers');
  readonly newLabel = signal('');
  readonly newType = signal<FieldType>('text');
  readonly newOptions = signal('');
  readonly newRequired = signal(false);
  readonly fieldError = signal<string | null>(null);

  readonly modules: { key: ModuleKey; label: string; hint: string }[] = [
    { key: 'leads', label: 'Leads', hint: 'Track people who might buy, and turn them into customers.' },
    { key: 'orders', label: 'Orders', hint: 'Reps take orders during visits.' },
    { key: 'collections', label: 'Collections', hint: 'Outstanding bills and money collected by reps.' },
  ];
  readonly payMethods = ALL_PAYMENT_METHODS;
  readonly stages: StageKey[] = ['new', 'contacted', 'qualified', 'proposal', 'negotiation', 'won', 'lost'];
  readonly stageLabel = STAGE_LABEL;
  readonly entities: CustomEntity[] = ['customers', 'leads', 'visits'];
  readonly entityLabel = ENTITY_LABEL;
  readonly typeLabel = FIELD_TYPE_LABEL;
  readonly types: FieldType[] = ['text', 'number', 'date', 'dropdown'];
  readonly fields = computed(() => this.draft().customFields[this.entity()]);

  ionViewWillEnter(): void {
    if (!this.dirty()) this.draft.set(structuredClone(this.service.settings()));
  }

  /** Changes the draft through a copy, so signals see a new object. */
  private edit(change: (d: CompanySettings) => void): void {
    const d = structuredClone(this.draft());
    change(d);
    this.draft.set(d);
    this.error.set(null);
  }

  setModule(key: ModuleKey, on: boolean): void {
    this.edit((d) => (d.modules[key] = on));
  }

  setApproval(on: boolean): void {
    this.edit((d) => (d.rules.collectionsNeedApproval = on));
  }

  setPhotoRequired(on: boolean): void {
    this.edit((d) => (d.rules.visitPhotoRequired = on));
  }

  setTax(value: string | null | undefined): void {
    this.edit((d) => (d.taxLabel = (value ?? '').slice(0, 12)));
  }

  setList(list: 'customerCategories' | 'leadSources' | 'visitOutcomes', items: string[]): void {
    this.edit((d) => (d.lists[list] = items));
  }

  togglePay(m: PaymentMethod): void {
    const on = this.draft().lists.paymentMethods;
    if (on.includes(m) && on.length === 1) {
      this.error.set('Keep at least one payment method.');
      return;
    }
    this.edit((d) => {
      d.lists.paymentMethods = on.includes(m)
        ? on.filter((x) => x !== m)
        : ALL_PAYMENT_METHODS.filter((x) => x === m || on.includes(x));
    });
  }

  setStageName(stage: StageKey, value: string | null | undefined): void {
    this.edit((d) => {
      const v = (value ?? '').slice(0, 30);
      if (v.trim()) d.lists.leadStageNames[stage] = v;
      else delete d.lists.leadStageNames[stage];
    });
  }

  addField(): void {
    const label = this.newLabel().trim().replace(/\s+/g, ' ');
    const list = this.fields();
    const options = this.newOptions()
      .split(',')
      .map((o) => o.trim())
      .filter((o, i, all) => o && all.indexOf(o) === i);
    if (!label) return this.fieldError.set('Give the field a name.');
    if (label.length > 60) return this.fieldError.set('Keep the name to 60 characters.');
    if (list.some((f) => f.label.toLowerCase() === label.toLowerCase()))
      return this.fieldError.set(`There is already a field called "${label}".`);
    if (list.length >= 20) return this.fieldError.set('20 custom fields at most.');
    if (this.newType() === 'dropdown' && !options.length)
      return this.fieldError.set('Type the choices, separated by commas.');
    const field: CustomField = {
      key: fieldKey(
        label,
        list.map((f) => f.key),
      ),
      label,
      type: this.newType(),
      required: this.newRequired(),
      ...(this.newType() === 'dropdown' ? { options } : {}),
    };
    this.edit((d) => d.customFields[this.entity()].push(field));
    this.newLabel.set('');
    this.newOptions.set('');
    this.newRequired.set(false);
    this.newType.set('text');
    this.fieldError.set(null);
  }

  removeField(key: string): void {
    this.edit((d) => (d.customFields[this.entity()] = d.customFields[this.entity()].filter((f) => f.key !== key)));
  }

  toggleRequired(key: string): void {
    this.edit((d) => {
      const f = d.customFields[this.entity()].find((x) => x.key === key);
      if (f) f.required = !f.required;
    });
  }

  discard(): void {
    this.draft.set(structuredClone(this.service.settings()));
    this.error.set(null);
  }

  async save(): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    const err = await this.service.save(this.draft());
    this.busy.set(false);
    if (err) {
      this.error.set(err);
      return;
    }
    this.draft.set(structuredClone(this.service.settings()));
    const t = await this.toasts.create({ message: 'Settings saved for everyone.', duration: 2200, color: 'dark' });
    await t.present();
  }
}
