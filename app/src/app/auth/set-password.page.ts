import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import type { AbstractControl, ValidationErrors } from '@angular/forms';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { IonButton, IonContent, IonInput, IonInputPasswordToggle, IonSpinner, IonText } from '@ionic/angular';

import { AuthService } from '../core/auth.service';
import { AUTH_LINK } from '../core/supabase';

function passwordsMatch(group: AbstractControl): ValidationErrors | null {
  const pw = group.get('password')?.value as string;
  const confirm = group.get('confirm')?.value as string;
  return pw === confirm ? null : { mismatch: true };
}

@Component({
  selector: 'app-set-password',
  templateUrl: 'set-password.page.html',
  styleUrls: ['auth.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    RouterLink,
    IonContent,
    IonInput,
    IonInputPasswordToggle,
    IonButton,
    IonSpinner,
    IonText,
  ],
})
export class SetPasswordPage {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly link = inject(AUTH_LINK);

  readonly form = inject(NonNullableFormBuilder).group(
    {
      password: ['', [Validators.required, Validators.minLength(8)]],
      confirm: ['', [Validators.required]],
    },
    { validators: passwordsMatch },
  );
  readonly state = signal<'checking' | 'ready' | 'expired'>('checking');
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly name = signal('');

  constructor() {
    void this.check();
  }

  private async check(): Promise<void> {
    // Only a fresh invite or reset link may set a password here. Without one (or with a failed one), whoever
    // is already signed in on this device must not be offered a password change.
    if (this.link.kind !== 'invite') {
      this.state.set('expired');
      return;
    }
    const ok = await this.auth.hasSession();
    this.name.set((this.auth.profile()?.fullName ?? '').split(/\s+/)[0] ?? '');
    this.state.set(ok ? 'ready' : 'expired');
  }

  async submit(): Promise<void> {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      if (this.form.hasError('mismatch')) this.error.set('The two passwords do not match.');
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    const error = await this.auth.setPassword(this.form.getRawValue().password);
    this.busy.set(false);
    if (error) {
      this.error.set(error);
      return;
    }
    await this.router.navigateByUrl(this.auth.homePath(), { replaceUrl: true });
  }
}
