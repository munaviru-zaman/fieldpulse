import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import {
  AlertController,
  IonBackButton,
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonInput,
  IonItem,
  IonLabel,
  IonList,
  IonModal,
  IonSpinner,
  IonText,
  IonTitle,
  IonToolbar,
  ToastController,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import {
  addOutline,
  callOutline,
  closeOutline,
  createOutline,
  logoWhatsapp,
  mailOutline,
  navigateOutline,
  trashOutline,
} from 'ionicons/icons';

import { DuesPanelComponent } from '../collections/dues-panel.component';
import { AuthService } from '../core/auth.service';
import { CustomValuesComponent } from '../core/custom-fields.component';
import { SettingsService } from '../core/settings.service';
import type { TeamMember } from '../team/team.service';
import { TeamService } from '../team/team.service';
import { VisitPanelComponent } from '../visits/visit-panel.component';

import { CustomerFormComponent } from './customer-form.component';
import type { Contact, Customer, CustomerInput } from './customers.service';
import { CustomersService, directionsUrl, whatsappNumber } from './customers.service';

const blank = (v: string) => (v.trim() === '' ? null : v.trim());

@Component({
  selector: 'app-customer-detail',
  templateUrl: 'customer-detail.page.html',
  styleUrls: ['customer-detail.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CustomValuesComponent,
    ReactiveFormsModule,
    IonHeader,
    IonToolbar,
    IonButtons,
    IonBackButton,
    IonTitle,
    IonButton,
    IonIcon,
    IonContent,
    IonList,
    IonItem,
    IonLabel,
    IonModal,
    IonInput,
    IonSpinner,
    IonText,
    CustomerFormComponent,
    VisitPanelComponent,
    DuesPanelComponent,
  ],
})
export class CustomerDetailPage {
  private readonly auth = inject(AuthService);
  readonly settings = inject(SettingsService).settings;
  private readonly service = inject(CustomersService);
  private readonly teamService = inject(TeamService);
  private readonly router = inject(Router);
  private readonly alerts = inject(AlertController);
  private readonly toasts = inject(ToastController);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly id = inject(ActivatedRoute).snapshot.paramMap.get('id') ?? '';

  readonly canManage = computed(() => ['admin', 'manager'].includes(this.auth.role() ?? ''));
  readonly isAdmin = computed(() => this.auth.role() === 'admin');
  readonly myId = computed(() => this.auth.profile()?.userId ?? null);

  readonly customer = signal<Customer | null>(null);
  readonly team = signal<TeamMember[]>([]);
  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);
  readonly assignable = computed(() => this.team().filter((m) => m.active && m.role !== 'admin'));

  readonly links = computed(() => {
    const c = this.customer();
    if (!c) return null;
    const wa = whatsappNumber(c.phone);
    return {
      call: c.phone ? `tel:${c.phone.replace(/[^\d+]/g, '')}` : null,
      whatsapp: wa ? `https://wa.me/${wa}` : null,
      email: c.email ? `mailto:${c.email}` : null,
      directions: directionsUrl(c),
    };
  });

  readonly repName = computed(() => {
    const id = this.customer()?.assignedTo;
    if (!id) return null;
    if (id === this.myId()) return 'You';
    const m = this.team().find((t) => t.userId === id);
    return m ? m.fullName || m.email : 'Assigned';
  });

  // Edit customer
  readonly editOpen = signal(false);
  readonly editBusy = signal(false);
  readonly editError = signal<string | null>(null);

  // Add / edit contact
  readonly contactOpen = signal(false);
  readonly contactEditing = signal<Contact | null>(null);
  readonly contactBusy = signal(false);
  readonly contactError = signal<string | null>(null);
  readonly contactForm = this.fb.group({
    name: ['', [Validators.required, Validators.maxLength(120)]],
    designation: ['', Validators.maxLength(80)],
    phone: ['', Validators.maxLength(30)],
    email: ['', [Validators.email, Validators.maxLength(160)]],
  });

  readonly wa = whatsappNumber;

  constructor() {
    addIcons({
      addOutline,
      callOutline,
      closeOutline,
      createOutline,
      logoWhatsapp,
      mailOutline,
      navigateOutline,
      trashOutline,
    });
    void this.load();
    if (this.canManage())
      void this.teamService.list().then(
        (t) => this.team.set(t),
        () => undefined,
      );
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.loadError.set(null);
    try {
      const c = await this.service.get(this.id);
      if (!c) this.loadError.set("This customer doesn't exist or isn't assigned to you.");
      this.customer.set(c);
    } catch (e) {
      this.loadError.set(e instanceof Error ? e.message : 'Could not load this customer.');
    } finally {
      this.loading.set(false);
    }
  }

  contactLine(p: Contact): string {
    return [p.designation, p.phone].filter(Boolean).join(' · ');
  }

  telLink(phone: string): string {
    return `tel:${phone.replace(/[^\d+]/g, '')}`;
  }

  async saveCustomer(input: CustomerInput): Promise<void> {
    this.editBusy.set(true);
    this.editError.set(null);
    const error = await this.service.update(this.id, input);
    this.editBusy.set(false);
    if (error) {
      this.editError.set(error);
      return;
    }
    this.editOpen.set(false);
    await this.toast('Saved changes');
    await this.load();
  }

  async deleteCustomer(): Promise<void> {
    const c = this.customer();
    if (!c) return;
    const alert = await this.alerts.create({
      header: `Delete ${c.name}?`,
      message:
        'Their contacts are deleted too. This cannot be undone. To keep history, mark the customer inactive instead.',
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        { text: 'Delete', role: 'destructive' },
      ],
    });
    await alert.present();
    const { role } = await alert.onDidDismiss();
    if (role !== 'destructive') return;
    const error = await this.service.remove(c.id);
    if (error) {
      await this.toast(error);
      return;
    }
    await this.toast(`Deleted ${c.name}`);
    await this.router.navigateByUrl('/app/customers');
  }

  openContact(contact: Contact | null): void {
    this.contactEditing.set(contact);
    this.contactForm.reset({
      name: contact?.name ?? '',
      designation: contact?.designation ?? '',
      phone: contact?.phone ?? '',
      email: contact?.email ?? '',
    });
    this.contactError.set(null);
    this.contactOpen.set(true);
  }

  async saveContact(): Promise<void> {
    if (this.contactForm.invalid) {
      this.contactForm.markAllAsTouched();
      return;
    }
    const v = this.contactForm.getRawValue();
    this.contactBusy.set(true);
    this.contactError.set(null);
    const error = await this.service.saveContact(
      this.id,
      {
        name: v.name.trim(),
        designation: blank(v.designation),
        phone: blank(v.phone),
        email: blank(v.email)?.toLowerCase() ?? null,
      },
      this.contactEditing()?.id,
    );
    this.contactBusy.set(false);
    if (error) {
      this.contactError.set(error);
      return;
    }
    this.contactOpen.set(false);
    await this.load();
  }

  async removeContact(): Promise<void> {
    const contact = this.contactEditing();
    if (!contact) return;
    this.contactBusy.set(true);
    const error = await this.service.removeContact(contact.id);
    this.contactBusy.set(false);
    if (error) {
      this.contactError.set(error);
      return;
    }
    this.contactOpen.set(false);
    await this.toast(`Removed ${contact.name}`);
    await this.load();
  }

  private async toast(message: string): Promise<void> {
    const t = await this.toasts.create({ message, duration: 2500, color: 'dark' });
    await t.present();
  }
}
