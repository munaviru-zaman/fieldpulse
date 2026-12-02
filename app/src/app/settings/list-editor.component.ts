import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IonButton, IonIcon, IonInput } from '@ionic/angular';
import { addIcons } from 'ionicons';
import { closeOutline } from 'ionicons/icons';

import { listAddProblem } from '../core/settings';

/** An editable list of short names (visit outcomes, lead sources, categories): add and remove. */
@Component({
  selector: 'app-list-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, IonInput, IonButton, IonIcon],
  styles: `
    :host {
      display: grid;
      gap: 8px;
    }
    h3 {
      margin: 0;
      font-size: 0.95rem;
    }
    p {
      margin: 0;
      color: var(--fp-muted);
      font-size: 0.85rem;
    }
    ul {
      list-style: none;
      margin: 0;
      padding: 0;
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    li {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      padding-left: 12px;
      border-radius: 999px;
      background: var(--fp-tint);
      color: var(--fp-pressed);
      font-weight: 600;
      font-size: 0.88rem;
    }
    li button {
      display: grid;
      place-items: center;
      width: 32px;
      height: 32px;
      border: 0;
      border-radius: 50%;
      background: transparent;
      color: inherit;
    }
    .add {
      display: flex;
      align-items: flex-end;
      gap: 8px;
    }
    .add ion-input {
      flex: 1;
    }
    .error {
      color: var(--fp-bad);
    }
  `,
  template: `
    <h3 [id]="id() + '-h'">{{ title() }}</h3>
    @if (hint()) {
      <p>{{ hint() }}</p>
    }
    <ul [attr.aria-labelledby]="id() + '-h'">
      @for (item of items(); track item) {
        <li>
          {{ item }}
          <button type="button" [attr.aria-label]="'Remove ' + item" (click)="remove(item)">
            <ion-icon name="close-outline" aria-hidden="true"></ion-icon>
          </button>
        </li>
      }
    </ul>
    <div class="add">
      <ion-input
        [label]="addLabel()"
        labelPlacement="stacked"
        fill="outline"
        [maxlength]="60"
        [ngModel]="text()"
        (ngModelChange)="text.set($event ?? ''); error.set(null)"
        (keyup.enter)="add()"
      ></ion-input>
      <ion-button fill="outline" (click)="add()">Add</ion-button>
    </div>
    @if (error(); as message) {
      <p class="error" role="alert">{{ message }}</p>
    }
  `,
})
export class ListEditorComponent {
  readonly id = input.required<string>();
  readonly title = input.required<string>();
  readonly hint = input<string>('');
  readonly addLabel = input('New item');
  readonly items = input.required<string[]>();
  /** Fewest items the list may keep (the database checks this too). */
  readonly min = input(0);
  readonly itemsChange = output<string[]>();

  readonly text = signal('');
  readonly error = signal<string | null>(null);

  constructor() {
    addIcons({ closeOutline });
  }

  add(): void {
    const problem = listAddProblem(this.items(), this.text());
    if (problem) {
      this.error.set(problem);
      return;
    }
    this.itemsChange.emit([...this.items(), this.text().trim().replace(/\s+/g, ' ')]);
    this.text.set('');
  }

  remove(item: string): void {
    if (this.items().length <= this.min()) {
      this.error.set(`Keep at least ${this.min()} in this list.`);
      return;
    }
    this.error.set(null);
    this.itemsChange.emit(this.items().filter((i) => i !== item));
  }
}
