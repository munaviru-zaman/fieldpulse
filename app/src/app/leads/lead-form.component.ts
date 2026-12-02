import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { IonButton, IonInput, IonSelect, IonSelectOption, IonSpinner, IonText, IonTextarea } from '@ionic/angular';

import { CustomFieldsComponent } from '../core/custom-fields.component';
import type { CustomValues } from '../core/settings';
import { cleanCustom, customProblem } from '../core/settings';
import { SettingsService } from '../core/settings.service';
import type { TeamMember } from '../team/team.service';

import type { Lead, LeadInput } from './leads.service';

const blank = (v: string) => (v.trim() === '' ? null : v.trim());

/** The add / edit lead form, shown inside a modal. */
@Component({
  selector: 'app-lead-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CustomFieldsComponent,
    ReactiveFormsModule,
    IonInput,
    IonTextarea,
    IonSelect,
    IonSelectOption,
    IonButton,
    IonSpinner,
    IonText,
  ],
  styleUrls: ['../customers/customer-form.component.scss'],
  template: `
    <form class="sheet" [formGroup]="form" (ngSubmit)="submit()" novalidate>
      <ion-input
        formControlName="name"
        label="Person's name"
        labelPlacement="floating"
        fill="outline"
        errorText="Enter the person's name"
      ></ion-input>
      <ion-input
        formControlName="business"
        label="Shop or business (optional)"
        labelPlacement="floating"
        fill="outline"
      ></ion-input>
      <div class="two">
        <ion-input
          formControlName="phone"
          type="tel"
          inputmode="tel"
          label="Phone"
          labelPlacement="floating"
          fill="outline"
        ></ion-input>
        <ion-input formControlName="city" label="City" labelPlacement="floating" fill="outline"></ion-input>
      </div>
      <ion-input
        formControlName="email"
        type="email"
        inputmode="email"
        label="Email"
        labelPlacement="floating"
        fill="outline"
        errorText="Enter a valid email"
      ></ion-input>
      <ion-select
        formControlName="source"
        label="Where did this lead come from?"
        labelPlacement="floating"
        fill="outline"
        interface="popover"
      >
        <ion-select-option value="">Not known</ion-select-option>
        @for (s of sources(); track s) {
          <ion-select-option [value]="s">{{ s }}</ion-select-option>
        }
      </ion-select>
      <ion-textarea
        formControlName="notes"
        label="What do they need?"
        labelPlacement="floating"
        fill="outline"
        [autoGrow]="true"
        [maxlength]="1000"
      ></ion-textarea>

      <app-custom-fields
        [fields]="customFields()"
        [values]="custom()"
        (valuesChange)="custom.set($event); customError.set(null)"
      ></app-custom-fields>

      @if (owners().length) {
        <ion-select
          formControlName="ownerId"
          label="Owner"
          labelPlacement="floating"
          fill="outline"
          interface="popover"
        >
          <ion-select-option value="">Not assigned</ion-select-option>
          @for (m of owners(); track m.userId) {
            <ion-select-option [value]="m.userId">{{ m.fullName || m.email }}</ion-select-option>
          }
        </ion-select>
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
          {{ lead() ? 'Save changes' : 'Add lead' }}
        }
      </ion-button>
    </form>
  `,
})
export class LeadFormComponent {
  private readonly fb = inject(NonNullableFormBuilder);

  /** The lead being edited, or null to add a new one. */
  readonly lead = input<Lead | null>(null);
  /** People this person may give the lead to; empty for reps (their leads stay theirs). */
  readonly owners = input<TeamMember[]>([]);
  /** Owner picked for a new lead. */
  readonly defaultOwner = input<string | null>(null);
  readonly busy = input(false);
  readonly error = input<string | null>(null);
  readonly saved = output<LeadInput>();

  private readonly settings = inject(SettingsService).settings;
  readonly customFields = computed(() => this.settings().customFields.leads);
  /** The company's sources, plus this lead's own if it was removed from the list. */
  readonly sources = computed(() => {
    const list = this.settings().lists.leadSources;
    const mine = this.lead()?.source;
    return mine && !list.includes(mine) ? [...list, mine] : list;
  });
  readonly custom = signal<CustomValues>({});
  readonly customError = signal<string | null>(null);

  readonly form = this.fb.group({
    name: ['', [Validators.required, Validators.maxLength(120)]],
    business: ['', Validators.maxLength(160)],
    phone: ['', Validators.maxLength(30)],
    email: ['', [Validators.email, Validators.maxLength(160)]],
    city: ['', Validators.maxLength(80)],
    source: [''],
    notes: ['', Validators.maxLength(1000)],
    ownerId: [''],
  });

  constructor() {
    effect(() => {
      const l = this.lead();
      this.form.reset({
        name: l?.name ?? '',
        business: l?.business ?? '',
        phone: l?.phone ?? '',
        email: l?.email ?? '',
        city: l?.city ?? '',
        source: l?.source ?? '',
        notes: l?.notes ?? '',
        ownerId: (l ? l.ownerId : this.defaultOwner()) ?? '',
      });
      this.custom.set({ ...(l?.custom ?? {}) });
      this.customError.set(null);
    });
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
    const existing = this.lead();
    this.saved.emit({
      name: v.name.trim(),
      business: blank(v.business),
      phone: blank(v.phone),
      email: blank(v.email)?.toLowerCase() ?? null,
      city: blank(v.city),
      source: blank(v.source),
      notes: blank(v.notes),
      // Reps send no owner: a new lead becomes theirs, an edited one keeps its owner.
      ownerId: this.owners().length ? blank(v.ownerId) : (existing?.ownerId ?? null),
      custom: cleanCustom(this.customFields(), this.custom(), existing?.custom ?? {}),
    });
  }
}
