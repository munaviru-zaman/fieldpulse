import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import {
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonMenuButton,
  IonModal,
  IonSearchbar,
  IonSpinner,
  IonTitle,
  IonToolbar,
  ToastController,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import { addOutline, closeOutline, cloudUploadOutline } from 'ionicons/icons';

import { AuthService } from '../core/auth.service';
import type { TeamMember } from '../team/team.service';
import { TeamService } from '../team/team.service';

import { CustomerFormComponent } from './customer-form.component';
import type { CustomerInput, CustomerSummary } from './customers.service';
import { CustomersService, PAGE_SIZE } from './customers.service';

@Component({
  selector: 'app-customers',
  templateUrl: 'customers.page.html',
  styleUrls: ['customers.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    IonHeader,
    IonToolbar,
    IonButtons,
    IonMenuButton,
    IonTitle,
    IonButton,
    IonIcon,
    IonContent,
    IonSearchbar,
    IonList,
    IonItem,
    IonLabel,
    IonSpinner,
    IonModal,
    CustomerFormComponent,
  ],
})
export class CustomersPage {
  private readonly auth = inject(AuthService);
  private readonly customers = inject(CustomersService);
  private readonly teamService = inject(TeamService);
  private readonly router = inject(Router);
  private readonly toasts = inject(ToastController);

  readonly canManage = computed(() => ['admin', 'manager'].includes(this.auth.role() ?? ''));
  readonly myId = computed(() => this.auth.profile()?.userId ?? null);

  readonly items = signal<CustomerSummary[]>([]);
  readonly team = signal<TeamMember[]>([]);
  readonly search = signal('');
  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);
  readonly pageSize = PAGE_SIZE;

  readonly assignable = computed(() => this.team().filter((m) => m.active && m.role !== 'admin'));

  readonly addOpen = signal(false);
  readonly addBusy = signal(false);
  readonly addError = signal<string | null>(null);

  constructor() {
    addIcons({ addOutline, closeOutline, cloudUploadOutline });
    void this.loadTeam();
  }

  /** Ionic keeps this page alive under the detail and import pages, so refresh each time it is shown. */
  ionViewWillEnter(): void {
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.loadError.set(null);
    try {
      this.items.set(await this.customers.list(this.search()));
    } catch (e) {
      this.loadError.set(e instanceof Error ? e.message : 'Could not load customers.');
    } finally {
      this.loading.set(false);
    }
  }

  private async loadTeam(): Promise<void> {
    if (!this.canManage()) return;
    this.team.set(await this.teamService.list().catch(() => []));
  }

  onSearch(value: string | null | undefined): void {
    this.search.set(value ?? '');
    void this.load();
  }

  repName(id: string | null): string | null {
    if (!id) return null;
    if (id === this.myId()) return 'You';
    const m = this.team().find((t) => t.userId === id);
    return m ? m.fullName || m.email : null;
  }

  subtitle(c: CustomerSummary): string {
    return [c.category, c.city].filter(Boolean).join(' · ');
  }

  openAdd(): void {
    this.addError.set(null);
    this.addOpen.set(true);
  }

  async add(input: CustomerInput): Promise<void> {
    this.addBusy.set(true);
    this.addError.set(null);
    const result = await this.customers.create(input);
    this.addBusy.set(false);
    if ('error' in result) {
      this.addError.set(result.error);
      return;
    }
    this.addOpen.set(false);
    const t = await this.toasts.create({ message: `Added ${input.name}`, duration: 2500, color: 'dark' });
    await t.present();
    await this.router.navigate(['/app/customers', result.id]);
  }
}
