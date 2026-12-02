import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import type { OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import {
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonModal,
  IonSpinner,
  IonTextarea,
  IonTitle,
  IonToolbar,
  ToastController,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import { cameraOutline, cartOutline, closeOutline, locationOutline, logInOutline, logOutOutline } from 'ionicons/icons';

import type { Followup } from '../agents/agents.service';
import { AgentsService } from '../agents/agents.service';
import { FollowupCardComponent } from '../agents/followup-card.component';
import { AuthService } from '../core/auth.service';
import { CustomFieldsComponent, CustomValuesComponent } from '../core/custom-fields.component';
import type { CustomValues } from '../core/settings';
import { cleanCustom, customProblem } from '../core/settings';
import { SettingsService } from '../core/settings.service';
import type { Customer } from '../customers/customers.service';

import { currentPosition, distanceMeters, FAR_FROM_SHOP_M, formatDistance } from './geo';
import type { Visit } from './visits.service';
import { clockTime, duration, shrinkPhoto, VisitsService } from './visits.service';

/** Check in / check out at this customer, and its recent visits. Sits on the customer page. */
@Component({
  selector: 'app-visit-panel',
  templateUrl: 'visit-panel.component.html',
  styleUrls: ['visit-panel.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FollowupCardComponent,
    CustomFieldsComponent,
    CustomValuesComponent,
    FormsModule,
    RouterLink,
    IonButton,
    IonButtons,
    IonIcon,
    IonSpinner,
    IonModal,
    IonHeader,
    IonToolbar,
    IonTitle,
    IonContent,
    IonTextarea,
  ],
})
export class VisitPanelComponent implements OnInit {
  private readonly visits = inject(VisitsService);
  private readonly toasts = inject(ToastController);
  private readonly agents = inject(AgentsService);
  private readonly auth = inject(AuthService);

  readonly customer = input.required<Customer>();
  /** Managers and admins see who made each visit. */
  readonly showRep = input(false);

  readonly open = signal<Visit | null>(null);
  readonly history = signal<Visit[]>([]);
  readonly photos = signal<Record<string, string>>({});
  /** Follow-up drafts by visit id (summary for managers, WhatsApp draft for the rep). */
  readonly followups = signal<Record<string, Followup>>({});
  /** My newest visit here whose follow-up message is still waiting for me. */
  readonly myDraft = computed(() => {
    const me = this.auth.profile()?.userId;
    const latest = this.history().find((v) => v.repId === me);
    const f = latest ? this.followups()[latest.id] : undefined;
    return f && f.status === 'pending' ? f : null;
  });
  private polished = new Set<string>();
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);

  readonly openHere = computed(() => {
    const v = this.open();
    return v && v.customerId === this.customer().id ? v : null;
  });
  readonly openElsewhere = computed(() => {
    const v = this.open();
    return v && v.customerId !== this.customer().id ? v : null;
  });

  // Check-out sheet
  readonly settings = inject(SettingsService).settings;
  readonly outcomes = computed(() => this.settings().lists.visitOutcomes);
  readonly photoRequired = computed(() => this.settings().rules.visitPhotoRequired);
  readonly customFields = computed(() => this.settings().customFields.visits);
  readonly custom = signal<CustomValues>({});
  readonly sheetOpen = signal(false);
  readonly outcome = signal<string | null>(null);
  readonly notes = signal('');
  readonly photo = signal<Blob | null>(null);
  readonly photoPreview = signal<string | null>(null);
  readonly sheetError = signal<string | null>(null);

  readonly clock = clockTime;
  readonly since = duration;

  constructor() {
    addIcons({ logInOutline, logOutOutline, cameraOutline, cartOutline, closeOutline, locationOutline });
  }

  ngOnInit(): void {
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    try {
      const [open, history] = await Promise.all([this.visits.current(), this.visits.forCustomer(this.customer().id)]);
      this.open.set(open);
      this.history.set(history.filter((v) => v.checkOutAt));
      void this.loadPhotos();
      void this.loadFollowups();
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'Could not load visits.');
    } finally {
      this.loading.set(false);
    }
  }

  private async loadFollowups(): Promise<void> {
    this.followups.set(await this.agents.followupsForVisits(this.history().map((v) => v.id)));
    // Ask the server to reword the rep's new draft once; it does nothing when AI wording is off.
    const draft = this.myDraft();
    if (draft && !draft.aiWritten && !this.polished.has(draft.id)) {
      this.polished.add(draft.id);
      if (await this.agents.polish(draft.id)) {
        this.followups.set(await this.agents.followupsForVisits(this.history().map((v) => v.id)));
      }
    }
  }

  async onFollowupDone(decision: 'sent' | 'rejected'): Promise<void> {
    await this.toast(decision === 'sent' ? 'Follow-up recorded as sent.' : 'Follow-up skipped.');
    await this.loadFollowups();
  }

  followupLabel(f: Followup): string {
    return f.status === 'sent' ? 'Message sent' : f.status === 'rejected' ? 'No message' : 'Message not sent yet';
  }

  private async loadPhotos(): Promise<void> {
    const out: Record<string, string> = {};
    for (const v of this.history()) {
      if (!v.photoPath) continue;
      const url = await this.visits.photoUrl(v.photoPath);
      if (url) out[v.id] = url;
    }
    this.photos.set(out);
  }

  /** How far the check-in was from the shop's saved pin, if both are known. */
  distance(v: Visit): { text: string; far: boolean } | null {
    if (!v.checkIn || v.customerLat === null || v.customerLng === null) return null;
    const m = distanceMeters(v.checkIn, { lat: v.customerLat, lng: v.customerLng });
    return { text: formatDistance(m), far: m > FAR_FROM_SHOP_M };
  }

  visitDate(v: Visit): string {
    return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' }).format(new Date(v.checkInAt));
  }

  async checkIn(): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    const where = await currentPosition();
    const result = await this.visits.checkIn(this.customer().id, 'point' in where ? where.point : null);
    this.busy.set(false);
    if ('error' in result) {
      this.error.set(result.error);
      return;
    }
    await this.toast('error' in where ? `Checked in without location. ${where.error}` : 'Checked in');
    await this.load();
  }

  openSheet(): void {
    this.outcome.set(null);
    this.notes.set('');
    this.custom.set({});
    this.clearPhoto();
    this.sheetError.set(null);
    this.sheetOpen.set(true);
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
      this.sheetError.set('That file is not a photo we can read. Take the photo again.');
    }
  }

  clearPhoto(): void {
    const url = this.photoPreview();
    if (url) URL.revokeObjectURL(url);
    this.photo.set(null);
    this.photoPreview.set(null);
  }

  async checkOut(): Promise<void> {
    const v = this.openHere();
    const outcome = this.outcome();
    if (!v) return;
    if (!outcome) {
      this.sheetError.set('Choose how the visit went.');
      return;
    }
    if (this.photoRequired() && !this.photo()) {
      this.sheetError.set('Your company needs a photo for every visit. Add one.');
      return;
    }
    const problem = customProblem(this.customFields(), this.custom());
    if (problem) {
      this.sheetError.set(problem);
      return;
    }
    this.busy.set(true);
    this.sheetError.set(null);
    const where = await currentPosition();
    const error = await this.visits.checkOut(
      v.id,
      {
        outcome,
        notes: this.notes().trim() || null,
        photo: this.photo(),
        custom: this.customFields().length ? cleanCustom(this.customFields(), this.custom()) : null,
      },
      'point' in where ? where.point : null,
    );
    this.busy.set(false);
    if (error) {
      this.sheetError.set(error);
      return;
    }
    this.sheetOpen.set(false);
    this.clearPhoto();
    await this.toast(`Checked out: ${outcome}`);
    await this.load();
  }

  private async toast(message: string): Promise<void> {
    const t = await this.toasts.create({ message, duration: 2500, color: 'dark' });
    await t.present();
  }
}
