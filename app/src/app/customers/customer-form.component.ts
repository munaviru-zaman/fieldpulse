import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import {
  IonButton,
  IonIcon,
  IonInput,
  IonSelect,
  IonSelectOption,
  IonSpinner,
  IonText,
  IonToggle,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import { closeCircleOutline, locateOutline } from 'ionicons/icons';

import { CustomFieldsComponent } from '../core/custom-fields.component';
import type { CustomValues } from '../core/settings';
import { cleanCustom, customProblem } from '../core/settings';
import { SettingsService } from '../core/settings.service';
import type { TeamMember } from '../team/team.service';

import type { CustomerInput } from './customers.service';

const blank = (v: string) => (v.trim() === '' ? null : v.trim());

/** The add / edit customer form, shown inside a modal. */
@Component({
  selector: 'app-customer-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    IonInput,
    IonSelect,
    IonSelectOption,
    IonToggle,
    IonButton,
    IonIcon,
    IonSpinner,
    IonText,
    CustomFieldsComponent,
  ],
  styleUrls: ['customer-form.component.scss'],
  template: `
    <form class="sheet" [formGroup]="form" (ngSubmit)="submit()" novalidate>
      <ion-input
        formControlName="name"
        label="Customer name"
        labelPlacement="floating"
        fill="outline"
        errorText="Enter the shop or company name"
      ></ion-input>
      <ion-select
        formControlName="category"
        label="Category"
        labelPlacement="floating"
        fill="outline"
        interface="popover"
      >
        <ion-select-option value="">No category</ion-select-option>
        @for (c of categories(); track c) {
          <ion-select-option [value]="c">{{ c }}</ion-select-option>
        }
      </ion-select>
      <div class="two">
        <ion-input
          formControlName="phone"
          type="tel"
          inputmode="tel"
          label="Phone"
          labelPlacement="floating"
          fill="outline"
        ></ion-input>
        <ion-input
          formControlName="email"
          type="email"
          inputmode="email"
          label="Email"
          labelPlacement="floating"
          fill="outline"
          errorText="Enter a valid email"
        ></ion-input>
      </div>
      <ion-input formControlName="address" label="Address" labelPlacement="floating" fill="outline"></ion-input>
      <div class="two">
        <ion-input formControlName="city" label="City" labelPlacement="floating" fill="outline"></ion-input>
        <ion-input
          formControlName="pincode"
          inputmode="numeric"
          label="Pincode"
          labelPlacement="floating"
          fill="outline"
        ></ion-input>
      </div>
      <ion-input
        formControlName="gstin"
        label="GSTIN"
        labelPlacement="floating"
        fill="outline"
        errorText="GSTIN is 15 characters"
      ></ion-input>

      <div class="pin">
        @if (pin(); as p) {
          <span>📍 Pinned at {{ p.lat.toFixed(5) }}, {{ p.lng.toFixed(5) }}</span>
          <ion-button fill="clear" size="small" color="medium" (click)="pin.set(null)" aria-label="Remove location pin">
            <ion-icon slot="icon-only" name="close-circle-outline"></ion-icon>
          </ion-button>
        } @else {
          <ion-button fill="outline" size="small" (click)="locate()" [disabled]="locating()">
            <ion-icon slot="start" name="locate-outline"></ion-icon>
            {{ locating() ? 'Finding you…' : 'Pin my current location' }}
          </ion-button>
          <span class="muted">Use this while standing at the shop.</span>
        }
      </div>
      @if (locateError(); as m) {
        <ion-text color="danger"
          ><p class="error">{{ m }}</p></ion-text
        >
      }

      <app-custom-fields
        [fields]="customFields()"
        [values]="custom()"
        (valuesChange)="custom.set($event); customError.set(null)"
      ></app-custom-fields>

      @if (canAssign()) {
        <ion-select
          formControlName="assignedTo"
          label="Assigned rep"
          labelPlacement="floating"
          fill="outline"
          interface="popover"
        >
          <ion-select-option value="">Not assigned</ion-select-option>
          @for (m of team(); track m.userId) {
            <ion-select-option [value]="m.userId">{{ m.fullName || m.email }}</ion-select-option>
          }
        </ion-select>
        <ion-toggle formControlName="active" justify="space-between">Active customer</ion-toggle>
      }

      @if (customError() ?? error(); as message) {
        <ion-text color="danger"
          ><p class="error" role="alert">{{ message }}</p></ion-text
        >
      }
      <ion-button type="submit" expand="block" [disabled]="busy()">
        @if (busy()) {
          <ion-spinner name="crescent"></ion-spinner>
        } @else {
          {{ customer() ? 'Save changes' : 'Add customer' }}
        }
      </ion-button>
    </form>
  `,
})
export class CustomerFormComponent {
  private readonly fb = inject(NonNullableFormBuilder);

  /** The customer being edited, or null to add a new one. */
  readonly customer = input<CustomerInput | null>(null);
  /** People a customer can be assigned to. */
  readonly team = input<TeamMember[]>([]);
  /** Admins and managers assign customers; a rep's customers are always their own. */
  readonly canAssign = input(false);
  readonly myId = input<string | null>(null);
  readonly busy = input(false);
  readonly error = input<string | null>(null);
  readonly saved = output<CustomerInput>();

  private readonly settings = inject(SettingsService);
  readonly customFields = computed(() => this.settings.settings().customFields.customers);
  /** The company's categories, plus this customer's own if it was removed from the list. */
  readonly categories = computed(() => {
    const list = this.settings.settings().lists.customerCategories;
    const mine = this.customer()?.category;
    return mine && !list.includes(mine) ? [...list, mine] : list;
  });
  readonly custom = signal<CustomValues>({});
  readonly customError = signal<string | null>(null);
  readonly pin = signal<{ lat: number; lng: number } | null>(null);
  readonly locating = signal(false);
  readonly locateError = signal<string | null>(null);

  readonly form = this.fb.group({
    name: ['', [Validators.required, Validators.maxLength(160)]],
    category: ['', Validators.maxLength(60)],
    phone: ['', Validators.maxLength(30)],
    email: ['', [Validators.email, Validators.maxLength(160)]],
    address: ['', Validators.maxLength(500)],
    city: ['', Validators.maxLength(80)],
    pincode: ['', Validators.maxLength(12)],
    gstin: ['', [Validators.minLength(15), Validators.maxLength(15)]],
    assignedTo: [''],
    active: [true],
  });

  constructor() {
    addIcons({ locateOutline, closeCircleOutline });
    effect(() => {
      const c = this.customer();
      this.form.reset({
        name: c?.name ?? '',
        category: c?.category ?? '',
        phone: c?.phone ?? '',
        email: c?.email ?? '',
        address: c?.address ?? '',
        city: c?.city ?? '',
        pincode: c?.pincode ?? '',
        gstin: c?.gstin ?? '',
        assignedTo: c?.assignedTo ?? '',
        active: c?.active ?? true,
      });
      this.pin.set(c && c.lat !== null && c.lng !== null ? { lat: c.lat, lng: c.lng } : null);
      this.custom.set({ ...(c?.custom ?? {}) });
      this.customError.set(null);
    });
  }

  locate(): void {
    if (!('geolocation' in navigator)) {
      this.locateError.set('This device cannot share its location.');
      return;
    }
    this.locating.set(true);
    this.locateError.set(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        this.pin.set({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        this.locating.set(false);
      },
      () => {
        this.locateError.set('Could not get your location. Allow location access and try again.');
        this.locating.set(false);
      },
      { enableHighAccuracy: true, timeout: 15000 },
    );
  }

  submit(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const problem = customProblem(this.customFields(), this.custom());
    if (problem) {
      this.customError.set(problem);
      return;
    }
    const v = this.form.getRawValue();
    const existing = this.customer();
    const pin = this.pin();
    this.saved.emit({
      name: v.name.trim(),
      category: blank(v.category),
      phone: blank(v.phone),
      email: blank(v.email)?.toLowerCase() ?? null,
      address: blank(v.address),
      city: blank(v.city),
      pincode: blank(v.pincode),
      gstin: blank(v.gstin)?.toUpperCase() ?? null,
      lat: pin?.lat ?? null,
      lng: pin?.lng ?? null,
      assignedTo: this.canAssign() ? blank(v.assignedTo) : (existing?.assignedTo ?? this.myId()),
      active: this.canAssign() ? v.active : (existing?.active ?? true),
      custom: cleanCustom(this.customFields(), this.custom(), existing?.custom ?? {}),
    });
  }
}
