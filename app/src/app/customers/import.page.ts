import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  IonBackButton,
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonSpinner,
  IonText,
  IonTitle,
  IonToolbar,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import { checkmarkCircleOutline, documentTextOutline, downloadOutline } from 'ionicons/icons';

import { TeamService } from '../team/team.service';

import type { ImportPlan } from './csv';
import { CSV_TEMPLATE, parseCsv, planImport } from './csv';
import type { ImportResult } from './customers.service';
import { CustomersService } from './customers.service';

const MAX_FILE_BYTES = 5 * 1024 * 1024;

@Component({
  selector: 'app-customer-import',
  templateUrl: 'import.page.html',
  styleUrls: ['import.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    IonHeader,
    IonToolbar,
    IonButtons,
    IonBackButton,
    IonTitle,
    IonContent,
    IonButton,
    IonIcon,
    IonSpinner,
    IonText,
  ],
})
export class ImportPage {
  private readonly customers = inject(CustomersService);
  private readonly teamService = inject(TeamService);

  readonly fileName = signal<string | null>(null);
  readonly plan = signal<ImportPlan | null>(null);
  readonly fileError = signal<string | null>(null);
  readonly busy = signal(false);
  readonly importError = signal<string | null>(null);
  readonly result = signal<ImportResult | null>(null);

  readonly preview = computed(() => this.plan()?.rows.slice(0, 5) ?? []);
  readonly templateHref = `data:text/csv;charset=utf-8,${encodeURIComponent(CSV_TEMPLATE)}`;

  constructor() {
    addIcons({ downloadOutline, documentTextOutline, checkmarkCircleOutline });
  }

  async onFile(event: Event): Promise<void> {
    const inputEl = event.target as HTMLInputElement;
    const file = inputEl.files?.[0];
    inputEl.value = '';
    if (!file) return;

    this.reset();
    this.fileName.set(file.name);
    if (/\.xlsx?$/i.test(file.name)) {
      this.fileError.set('This is an Excel file. In Excel choose File → Save As → "CSV UTF-8", then pick that file.');
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      this.fileError.set('The file is larger than 5 MB. Split it into smaller files.');
      return;
    }
    const [text, team] = await Promise.all([file.text(), this.teamService.list().catch(() => [])]);
    this.plan.set(planImport(parseCsv(text), team));
  }

  async runImport(): Promise<void> {
    const rows = this.plan()?.rows;
    if (!rows?.length) return;
    this.busy.set(true);
    this.importError.set(null);
    const outcome = await this.customers.import(rows);
    this.busy.set(false);
    if ('error' in outcome) {
      this.importError.set(outcome.error);
      return;
    }
    this.result.set(outcome);
  }

  reset(): void {
    this.fileName.set(null);
    this.plan.set(null);
    this.fileError.set(null);
    this.importError.set(null);
    this.result.set(null);
  }
}
