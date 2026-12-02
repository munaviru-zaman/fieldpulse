import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonInput, IonSelect, IonSelectOption } from '@ionic/angular';

import type { CustomField, CustomValues } from './settings';
import { customLines } from './settings';

/** Inputs for a company's custom fields; emits the whole value object on every change. */
@Component({
  selector: 'app-custom-fields',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, IonInput, IonSelect, IonSelectOption],
  styles: `
    :host {
      display: grid;
      gap: 14px;
    }
    :host(:empty) {
      display: none;
    }
  `,
  template: `
    @for (f of fields(); track f.key) {
      @if (f.type === 'dropdown') {
        <ion-select
          [label]="label(f)"
          labelPlacement="floating"
          fill="outline"
          interface="popover"
          [value]="values()[f.key] ?? ''"
          (ionChange)="set(f.key, $event.detail.value)"
        >
          @if (!f.required) {
            <ion-select-option value="">Not set</ion-select-option>
          }
          @for (o of f.options ?? []; track o) {
            <ion-select-option [value]="o">{{ o }}</ion-select-option>
          }
        </ion-select>
      } @else {
        <ion-input
          [label]="label(f)"
          labelPlacement="floating"
          fill="outline"
          [type]="f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'"
          [attr.inputmode]="f.type === 'number' ? 'decimal' : null"
          [maxlength]="500"
          [ngModel]="values()[f.key] ?? ''"
          (ngModelChange)="set(f.key, $event)"
        ></ion-input>
      }
    }
  `,
})
export class CustomFieldsComponent {
  readonly fields = input.required<CustomField[]>();
  readonly values = input<CustomValues>({});
  readonly valuesChange = output<CustomValues>();

  label(f: CustomField): string {
    return f.required ? `${f.label} *` : f.label;
  }

  set(key: string, value: string | number | null | undefined): void {
    const next = { ...this.values() };
    if (value === null || value === undefined || String(value) === '') delete next[key];
    else next[key] = value;
    this.valuesChange.emit(next);
  }
}

/** Read-only custom values, as a definition list. Shows nothing when there are none. */
@Component({
  selector: 'app-custom-values',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    dl {
      display: grid;
      grid-template-columns: max-content 1fr;
      gap: 4px 14px;
      margin: 0;
      font-size: 0.92rem;
    }
    dt {
      color: var(--fp-muted);
    }
    dd {
      margin: 0;
      font-weight: 600;
    }
  `,
  template: `
    @if (lines().length) {
      <dl [attr.aria-label]="title()">
        @for (l of lines(); track l.label) {
          <dt>{{ l.label }}</dt>
          <dd>{{ l.value }}</dd>
        }
      </dl>
    }
  `,
})
export class CustomValuesComponent {
  readonly fields = input.required<CustomField[]>();
  readonly values = input<CustomValues | null>(null);
  readonly title = input('More details');

  lines(): { label: string; value: string }[] {
    return customLines(this.fields(), this.values());
  }
}
