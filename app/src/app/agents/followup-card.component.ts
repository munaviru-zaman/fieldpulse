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
import { IonButton, IonIcon, IonSpinner, IonTextarea } from '@ionic/angular';
import { addIcons } from 'ionicons';
import { logoWhatsapp, sparklesOutline } from 'ionicons/icons';

import type { Followup } from './agents.service';
import { AgentsService, whatsappLink } from './agents.service';

/**
 * The rep's follow-up draft after a visit: edit the WhatsApp message, then send it from their own WhatsApp
 * or skip it. Nothing reaches the shop unless the rep taps Send.
 */
@Component({
  selector: 'app-followup-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, IonButton, IonIcon, IonSpinner, IonTextarea],
  styles: `
    :host {
      display: grid;
      gap: 10px;
      padding: 14px;
      border: 1px solid var(--fp-warn-line);
      border-radius: var(--fp-radius);
      background: var(--fp-warn-soft);
    }
    h3 {
      margin: 0;
      font-size: 0.98rem;
    }
    .ai {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      margin-left: 6px;
      padding: 1px 8px;
      border-radius: 999px;
      background: var(--fp-tint);
      color: var(--fp-pressed);
      font-size: 0.74rem;
      font-weight: 700;
    }
    p {
      margin: 0;
      font-size: 0.9rem;
    }
    .muted {
      color: var(--fp-muted);
      font-size: 0.84rem;
    }
    ion-textarea {
      --background: var(--fp-card);
    }
    .row {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      justify-content: flex-end;
    }
    .error {
      color: var(--fp-bad);
    }
  `,
  template: `
    <h3>
      Follow-up message
      @if (f().aiWritten) {
        <span class="ai"><ion-icon name="sparkles-outline" aria-hidden="true"></ion-icon>AI wording</span>
      }
    </h3>
    <p class="muted">Check it, change anything, then send it from your WhatsApp. It is not sent until you tap Send.</p>
    <ion-textarea
      label="Message to the shop"
      labelPlacement="stacked"
      fill="outline"
      [autoGrow]="true"
      [maxlength]="1500"
      [ngModel]="text()"
      (ngModelChange)="text.set($event ?? ''); error.set(null)"
    ></ion-textarea>
    @if (error(); as message) {
      <p class="error" role="alert">{{ message }}</p>
    }
    <div class="row">
      <ion-button fill="clear" color="medium" [disabled]="busy()" (click)="skip()">Skip</ion-button>
      @if (link(); as href) {
        <ion-button color="success" [disabled]="busy()" (click)="send(href)">
          <ion-icon slot="start" name="logo-whatsapp"></ion-icon>Send on WhatsApp
        </ion-button>
      } @else {
        <ion-button [disabled]="busy()" (click)="copyAndMark()">Copy and mark sent</ion-button>
      }
      @if (busy()) {
        <ion-spinner name="dots"></ion-spinner>
      }
    </div>
    @if (!f().phone) {
      <p class="muted">This shop has no mobile number saved, so WhatsApp can't open directly.</p>
    }
  `,
})
export class FollowupCardComponent {
  private readonly agents = inject(AgentsService);

  readonly f = input.required<Followup>();
  readonly done = output<'sent' | 'rejected'>();

  readonly text = signal('');
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly link = computed(() => whatsappLink(this.f().phone, this.text().trim()));

  constructor() {
    addIcons({ logoWhatsapp, sparklesOutline });
    effect(() => {
      const message = this.f().message;
      untracked(() => this.text.set(message));
    });
  }

  async send(href: string): Promise<void> {
    if (!this.text().trim()) {
      this.error.set('Write the message first.');
      return;
    }
    // Open WhatsApp first (a tap is needed for pop-up rules), then record what was sent.
    window.open(href, '_blank', 'noopener');
    await this.decide('sent');
  }

  async copyAndMark(): Promise<void> {
    if (!this.text().trim()) {
      this.error.set('Write the message first.');
      return;
    }
    await navigator.clipboard?.writeText(this.text().trim()).catch(() => undefined);
    await this.decide('sent');
  }

  async skip(): Promise<void> {
    await this.decide('rejected');
  }

  private async decide(decision: 'sent' | 'rejected'): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    const err = await this.agents.decideFollowup(
      this.f().id,
      decision,
      decision === 'sent' ? this.text().trim() : null,
    );
    this.busy.set(false);
    if (err) {
      this.error.set(err);
      return;
    }
    this.done.emit(decision);
  }
}
