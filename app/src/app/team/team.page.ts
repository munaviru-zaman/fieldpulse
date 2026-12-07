import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import {
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonInput,
  IonItem,
  IonLabel,
  IonList,
  IonMenuButton,
  IonModal,
  IonSelect,
  IonSelectOption,
  IonSpinner,
  IonText,
  IonTitle,
  IonToggle,
  IonToolbar,
  ToastController,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import { addOutline, closeOutline } from 'ionicons/icons';

import { AuthService, ROLE_LABEL } from '../core/auth.service';
import type { AppRole } from '../core/auth.service';

import type { TeamMember } from './team.service';
import { managerOptions, memberStatus, TeamService } from './team.service';

const STATUS_LABEL = { active: 'Active', invited: 'Invited', inactive: 'Inactive' } as const;

@Component({
  selector: 'app-team',
  templateUrl: 'team.page.html',
  styleUrls: ['team.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    IonHeader,
    IonToolbar,
    IonButtons,
    IonMenuButton,
    IonTitle,
    IonButton,
    IonIcon,
    IonContent,
    IonList,
    IonItem,
    IonLabel,
    IonModal,
    IonInput,
    IonSelect,
    IonSelectOption,
    IonToggle,
    IonSpinner,
    IonText,
  ],
})
export class TeamPage {
  private readonly auth = inject(AuthService);
  private readonly team = inject(TeamService);
  private readonly toasts = inject(ToastController);
  private readonly fb = inject(NonNullableFormBuilder);

  readonly isAdmin = computed(() => this.auth.role() === 'admin');
  readonly myId = computed(() => this.auth.profile()?.userId ?? null);
  readonly members = signal<TeamMember[]>([]);
  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);
  readonly managers = computed(() => managerOptions(this.members()));
  readonly counts = computed(() => {
    const all = this.members();
    return {
      managers: all.filter((m) => m.role === 'manager' && m.active).length,
      reps: all.filter((m) => m.role === 'rep' && m.active).length,
      invited: all.filter((m) => memberStatus(m) === 'invited').length,
    };
  });

  // Invite form
  readonly inviteOpen = signal(false);
  readonly inviteBusy = signal(false);
  readonly inviteError = signal<string | null>(null);
  readonly inviteForm = this.fb.group({
    fullName: ['', [Validators.required, Validators.maxLength(120)]],
    email: ['', [Validators.required, Validators.email]],
    role: this.fb.control<'manager' | 'rep'>('rep'),
    managerId: this.fb.control<string>(''),
  });
  readonly inviteRole = toSignal(this.inviteForm.controls.role.valueChanges, { initialValue: 'rep' as const });

  // Edit form
  readonly editing = signal<TeamMember | null>(null);
  readonly editBusy = signal(false);
  readonly editError = signal<string | null>(null);
  readonly resendBusy = signal(false);
  readonly editForm = this.fb.group({
    role: this.fb.control<AppRole>('rep'),
    managerId: this.fb.control<string>(''),
    active: this.fb.control(true),
  });
  readonly editRole = toSignal(this.editForm.controls.role.valueChanges, { initialValue: 'rep' as AppRole });

  readonly roleLabel = ROLE_LABEL;
  readonly statusLabel = STATUS_LABEL;
  readonly statusOf = memberStatus;

  constructor() {
    addIcons({ addOutline, closeOutline });
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.loadError.set(null);
    try {
      this.members.set(await this.team.list());
    } catch (e) {
      this.loadError.set(e instanceof Error ? e.message : 'Could not load your team.');
    } finally {
      this.loading.set(false);
    }
  }

  managerName(id: string | null): string | null {
    if (!id) return null;
    return this.members().find((m) => m.userId === id)?.fullName ?? null;
  }

  initials(name: string): string {
    return name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() ?? '')
      .join('');
  }

  canEdit(m: TeamMember): boolean {
    return this.isAdmin() && m.userId !== this.myId() && m.role !== 'admin';
  }

  openInvite(): void {
    this.inviteForm.reset({ fullName: '', email: '', role: 'rep', managerId: '' });
    this.inviteError.set(null);
    this.inviteOpen.set(true);
  }

  async sendInvite(): Promise<void> {
    if (this.inviteForm.invalid) {
      this.inviteForm.markAllAsTouched();
      return;
    }
    const v = this.inviteForm.getRawValue();
    this.inviteBusy.set(true);
    this.inviteError.set(null);
    const error = await this.team.invite({
      fullName: v.fullName.trim(),
      email: v.email.trim().toLowerCase(),
      role: v.role,
      managerId: v.role === 'rep' && v.managerId ? v.managerId : null,
    });
    this.inviteBusy.set(false);
    if (error) {
      this.inviteError.set(error);
      return;
    }
    this.inviteOpen.set(false);
    await this.toast(`Invite sent to ${v.email.trim()}`);
    await this.load();
  }

  openEdit(m: TeamMember): void {
    if (!this.canEdit(m)) return;
    this.editForm.reset({ role: m.role, managerId: m.managerId ?? '', active: m.active });
    this.editError.set(null);
    this.editing.set(m);
  }

  async saveEdit(): Promise<void> {
    const m = this.editing();
    if (!m) return;
    const v = this.editForm.getRawValue();
    this.editBusy.set(true);
    this.editError.set(null);
    const error = await this.team.update(m.userId, {
      role: v.role,
      managerId: v.role === 'rep' && v.managerId ? v.managerId : null,
      active: v.active,
    });
    this.editBusy.set(false);
    if (error) {
      this.editError.set(error);
      return;
    }
    this.editing.set(null);
    await this.toast(`Saved changes for ${m.fullName}`);
    await this.load();
  }

  async resendInvite(): Promise<void> {
    const m = this.editing();
    if (!m) return;
    this.resendBusy.set(true);
    this.editError.set(null);
    const error = await this.team.resendInvite(m.userId);
    this.resendBusy.set(false);
    if (error) {
      this.editError.set(error);
      return;
    }
    this.editing.set(null);
    await this.toast(`New invite sent to ${m.email ?? m.fullName}`);
  }

  private async toast(message: string): Promise<void> {
    const t = await this.toasts.create({ message, duration: 2500, position: 'bottom', color: 'dark' });
    await t.present();
  }
}
