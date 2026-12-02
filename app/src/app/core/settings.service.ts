import { computed, inject, Injectable } from '@angular/core';

import { AuthService } from './auth.service';
import type { CompanySettings, ModuleKey, StageKey } from './settings';
import { DEFAULT_SETTINGS, friendlySettingsError, readSettings, writeSettings } from './settings';
import { SUPABASE } from './supabase';

/** The signed-in company's settings, and saving them (admins only; the database checks again). */
@Injectable({ providedIn: 'root' })
export class SettingsService {
  private readonly supabase = inject(SUPABASE);
  private readonly auth = inject(AuthService);

  readonly settings = computed<CompanySettings>(() => this.auth.profile()?.settings ?? DEFAULT_SETTINGS);

  moduleOn(key: ModuleKey): boolean {
    return this.settings().modules[key];
  }

  /** The company's own name for a lead stage, or the built-in one. */
  stageName(stage: StageKey, builtIn: string): string {
    return this.settings().lists.leadStageNames[stage] || builtIn;
  }

  async save(next: CompanySettings): Promise<string | null> {
    const { data, error } = await this.supabase.rpc('save_company_settings', {
      p_settings: writeSettings(next),
      p_tax_label: next.taxLabel.trim() || null,
    });
    if (error) return friendlySettingsError(error.message);
    this.auth.applySettings(readSettings(data, next.taxLabel.trim() || this.settings().taxLabel));
    return null;
  }
}
