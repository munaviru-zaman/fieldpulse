import type { ImportPlan } from '../core/csv';

export interface ImportOutcome {
  heading: string;
  detail: string | null;
}

/** Everything the shared import page needs to know about one kind of record. */
export interface Importer<T> {
  readonly title: string;
  /** Plural noun used in buttons, e.g. "customers". */
  readonly noun: string;
  readonly listPath: string;
  /** One-paragraph explanation of the expected columns. */
  readonly columnsHelp: string;
  readonly template: string;
  readonly templateName: string;
  /** Shown under the import button. */
  readonly note: string;
  readonly preview: { label: string; value: (row: T) => string }[];
  plan(cells: string[][]): Promise<ImportPlan<T>>;
  run(rows: T[]): Promise<ImportOutcome | { error: string }>;
}
