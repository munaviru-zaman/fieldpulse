import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { IonButton, IonIcon } from '@ionic/angular';
import { addIcons } from 'ionicons';
import { chevronBackOutline, chevronForwardOutline } from 'ionicons/icons';

import { addDays, dayLabel, shortDate, today } from './dates';

/** "‹ Tomorrow ›": steps through days one at a time. */
@Component({
  selector: 'app-day-stepper',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonButton, IonIcon],
  template: `
    <div class="stepper" role="group" aria-label="Day">
      <ion-button fill="clear" (click)="dateChange.emit(shift(-1))" aria-label="Previous day">
        <ion-icon slot="icon-only" name="chevron-back-outline"></ion-icon>
      </ion-button>
      <div class="label" aria-live="polite">
        <strong>{{ label() }}</strong>
        @if (label() !== full()) {
          <span>{{ full() }}</span>
        }
      </div>
      <ion-button fill="clear" (click)="dateChange.emit(shift(1))" aria-label="Next day">
        <ion-icon slot="icon-only" name="chevron-forward-outline"></ion-icon>
      </ion-button>
    </div>
  `,
  styles: `
    .stepper {
      display: flex;
      align-items: center;
      justify-content: space-between;
      background: #fff;
      border: 1px solid var(--fp-line);
      border-radius: 14px;
      padding: 4px;
    }
    .label {
      display: flex;
      flex-direction: column;
      align-items: center;
      line-height: 1.25;
    }
    strong {
      font-size: 1.05rem;
    }
    span {
      font-size: 0.8rem;
      color: var(--fp-muted);
    }
  `,
})
export class DayStepperComponent {
  readonly date = input.required<string>();
  readonly dateChange = output<string>();

  readonly label = computed(() => dayLabel(this.date(), today()));
  readonly full = computed(() => shortDate(this.date()));

  constructor() {
    addIcons({ chevronBackOutline, chevronForwardOutline });
  }

  shift(by: number): string {
    return addDays(this.date(), by);
  }
}
