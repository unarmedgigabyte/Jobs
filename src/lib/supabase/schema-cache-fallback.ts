import type { SupabaseWriteErrorLike } from "./user-row-fallback";

export const OPTIONAL_WAVE3_RESUME_PROFILE_COLUMNS = [
  "original_file_path",
  "original_file_mime",
  "original_file_name",
  "original_docx_path",
  "style_profile",
  "has_user_edits",
] as const;

export const OPTIONAL_JOB_POSTING_EMAIL_COLUMNS = [
  "apply_method",
  "recruiter_email",
] as const;

export function isMissingColumnSchemaCacheError(
  error: SupabaseWriteErrorLike | null | undefined
): boolean {
  if (!error) return false;
  if (error.code === "PGRST204") return true;
  const msg = (error.message ?? "").toLowerCase();
  return (
    msg.includes("schema cache") &&
    (msg.includes("column") || msg.includes("could not find"))
  );
}

/**
 * Returns true when PostgREST (PGRST204) or Postgres (42703) reports that one of
 * `optionalColumns` does not exist on the target table (older schema or stale cache).
 */
export function isMissingOptionalColumnError(
  error: SupabaseWriteErrorLike | null | undefined,
  optionalColumns: readonly string[]
): boolean {
  if (!error || optionalColumns.length === 0) return false;
  const msg = (error.message ?? "").toLowerCase();
  const isMissingColErr =
    error.code === "PGRST204" ||
    error.code === "42703" ||
    (msg.includes("schema cache") &&
      (msg.includes("column") || msg.includes("could not find"))) ||
    (msg.includes("column") && msg.includes("does not exist"));
  if (!isMissingColErr) return false;

  const lowerOptional = optionalColumns.map((col) => col.toLowerCase());
  if (lowerOptional.some((col) => msg.includes(col))) {
    return true;
  }

  // If the error names a specific column that is NOT in optionalColumns, do not match.
  const quotedCol = msg.match(/(?:column\s+["']|find the ["'])([a-z0-9_]+)["']/i);
  if (quotedCol && !lowerOptional.includes(quotedCol[1].toLowerCase())) {
    return false;
  }

  return true;
}

export function stripOptionalColumns<TPayload extends Record<string, unknown>>(
  payload: TPayload,
  optionalColumns: readonly string[] = OPTIONAL_WAVE3_RESUME_PROFILE_COLUMNS
): { stripped: TPayload; removedColumns: string[] } {
  const copy = { ...payload };
  const removedColumns: string[] = [];

  for (const col of optionalColumns) {
    if (Object.prototype.hasOwnProperty.call(copy, col)) {
      delete copy[col];
      removedColumns.push(col);
    }
  }

  return { stripped: copy, removedColumns };
}

/**
 * Executes a `resume_profiles` write with full Wave 3 PDF-fidelity metadata.
 * If PostgREST returns a `PGRST204` missing-column schema-cache error (e.g., before
 * `NOTIFY pgrst, 'reload schema'` or migration 20261203000003 is applied), retries
 * once without the optional Wave 3 columns so core Resume Profile mutations succeed.
 */
export async function runWithResumeProfileSchemaCacheFallback<
  TPayload extends Record<string, unknown>,
  TResult extends { error: SupabaseWriteErrorLike | null },
>(options: {
  payload: TPayload;
  write: (payload: TPayload) => PromiseLike<TResult> | Promise<TResult>;
  onAllColumnsStripped?: () => PromiseLike<TResult> | Promise<TResult>;
  optionalColumns?: readonly string[];
}): Promise<TResult> {
  const first = await options.write(options.payload);
  if (!isMissingColumnSchemaCacheError(first.error)) {
    return first;
  }

  const { stripped, removedColumns } = stripOptionalColumns(
    options.payload,
    options.optionalColumns ?? OPTIONAL_WAVE3_RESUME_PROFILE_COLUMNS
  );
  if (removedColumns.length === 0) {
    return first;
  }

  console.warn(
    `[resume_profiles] PostgREST schema cache missing optional columns (${removedColumns.join(", ")}); retrying without them. Run migration 20261203000003 and NOTIFY pgrst, 'reload schema'.`
  );

  if (Object.keys(stripped).length === 0) {
    if (options.onAllColumnsStripped) {
      return options.onAllColumnsStripped();
    }
    return first;
  }

  return options.write(stripped);
}
