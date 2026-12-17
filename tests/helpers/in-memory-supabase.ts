import { randomUUID } from "node:crypto";
import type {
  CanonicalTableName,
  Database,
  TableInsert,
  TableRow,
  TableUpdate,
} from "../../src/lib/db-types";

export type SupabaseRole = "anon" | "authenticated" | "service_role";

export interface InMemoryAuthUser {
  id: string;
  email: string;
  aud: "authenticated";
  role: "authenticated";
  user_metadata: Record<string, unknown>;
  app_metadata: Record<string, unknown>;
  created_at: string;
}

export interface InMemoryAuthError {
  message: string;
  status: number;
  code?: string;
}

export interface InMemorySession {
  access_token: string;
  refresh_token: string;
  token_type: "bearer";
  user: InMemoryAuthUser;
}

export interface PostgrestLikeError {
  code: string;
  message: string;
  details: string | null;
  hint: string | null;
}

export interface QueryResult<T> {
  data: T | null;
  error: PostgrestLikeError | null;
  count?: number | null;
}

export interface SelectOptions {
  count?: "exact" | "planned" | "estimated";
  head?: boolean;
}

export interface UpsertOptions {
  onConflict?: string;
  ignoreDuplicates?: boolean;
}

export interface OrderOptions {
  ascending?: boolean;
  nullsFirst?: boolean;
}

interface StoredAuthUser {
  id: string;
  email: string;
  password: string;
  user_metadata: Record<string, unknown>;
  app_metadata: Record<string, unknown>;
  created_at: string;
}

type TableStore = {
  [K in CanonicalTableName]: TableRow<K>[];
};

type AnyRow = Record<string, unknown>;

const CANONICAL_TABLES = new Set<string>([
  "users",
  "profiles",
  "eeo_responses",
  "resume_profiles",
  "onboarding_drafts",
  "job_postings",
  "company_watchlist",
  "career_memories",
  "career_interview_sessions",
  "extension_tokens",
  "user_job_states",
  "pending_tailored_cvs",
]);

const USER_OWNED_TABLES = new Set<CanonicalTableName>([
  "users",
  "profiles",
  "eeo_responses",
  "resume_profiles",
  "onboarding_drafts",
  "career_memories",
  "career_interview_sessions",
  "extension_tokens",
  "user_job_states",
  "pending_tailored_cvs",
]);

const ISO2_RE = /^[A-Z]{2}$/;

function cloneValue<T>(value: T): T {
  return structuredClone(value);
}

function stripUndefined(record: AnyRow): AnyRow {
  const result: AnyRow = {};
  for (const [key, val] of Object.entries(record)) {
    if (val !== undefined) result[key] = cloneValue(val);
  }
  return result;
}

function makeError(
  code: string,
  message: string,
  details: string | null = null,
  hint: string | null = null
): PostgrestLikeError {
  return { code, message, details, hint };
}

function toPublicAuthUser(record: StoredAuthUser): InMemoryAuthUser {
  return {
    id: record.id,
    email: record.email,
    aud: "authenticated",
    role: "authenticated",
    user_metadata: cloneValue(record.user_metadata),
    app_metadata: cloneValue(record.app_metadata),
    created_at: record.created_at,
  };
}

function ownerColumn(table: CanonicalTableName): "id" | "user_id" {
  return table === "users" ? "id" : "user_id";
}

function projectRow(row: AnyRow, columns: string | undefined): AnyRow {
  const cloned = cloneValue(row);
  if (!columns || columns.trim() === "*") return cloned;
  const cols = columns
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);
  if (cols.length === 0 || cols.includes("*")) return cloned;
  const projected: AnyRow = {};
  for (const col of cols) {
    if (col in cloned) projected[col] = cloned[col];
  }
  return projected;
}

function applyRowDefaults(table: CanonicalTableName, input: AnyRow): AnyRow {
  const now = new Date().toISOString();
  const base = cloneValue(input);

  switch (table) {
    case "users":
      return {
        id: base.id ?? randomUUID(),
        email: base.email,
        byok_credentials_encrypted: base.byok_credentials_encrypted ?? null,
        created_at: base.created_at ?? now,
        updated_at: base.updated_at ?? now,
      };
    case "profiles":
      return {
        id: base.id ?? randomUUID(),
        user_id: base.user_id,
        full_name: base.full_name ?? null,
        headline: base.headline ?? null,
        linkedin: base.linkedin ?? null,
        city: base.city ?? null,
        region: base.region ?? null,
        country: base.country ?? null,
        primary_citizenship: base.primary_citizenship ?? null,
        secondary_citizenship: base.secondary_citizenship ?? null,
        apply_scope: base.apply_scope ?? "specific",
        apply_countries: base.apply_countries ?? ["MX"],
        hide_restricted_citizenship_jobs:
          base.hide_restricted_citizenship_jobs ?? false,
        employment_types: base.employment_types ?? [],
        phone_encrypted: base.phone_encrypted ?? null,
        address_encrypted: base.address_encrypted ?? null,
        synced_resume_id: base.synced_resume_id ?? null,
        synced_career_json: base.synced_career_json ?? null,
        languages_json: base.languages_json ?? [],
        screening_defaults_json: base.screening_defaults_json ?? {
          age18Plus: true,
          meetsBasicQualifications: true,
          acceptPrivacyNotice: true,
          workedHereBefore: false,
          relativesAtCompany: false,
          governmentOfficial: false,
          previousEmployerRestriction: false,
          activeInfonavitFonacotLoan: false,
          workedAtCompanies: [],
          relativesAtCompanies: [],
        },
        created_at: base.created_at ?? now,
        updated_at: base.updated_at ?? now,
      };
    case "eeo_responses":
      return {
        id: base.id ?? randomUUID(),
        user_id: base.user_id,
        gender_encrypted: base.gender_encrypted ?? null,
        race_ethnicity_encrypted: base.race_ethnicity_encrypted ?? null,
        veteran_status_encrypted: base.veteran_status_encrypted ?? null,
        disability_status_encrypted: base.disability_status_encrypted ?? null,
        created_at: base.created_at ?? now,
        updated_at: base.updated_at ?? now,
      };
    case "resume_profiles":
      return {
        id: base.id ?? randomUUID(),
        user_id: base.user_id,
        name: base.name,
        target_role: base.target_role ?? "Data & Tech Specialist",
        content: base.content,
        structured_content: base.structured_content ?? null,
        parsed_skills: base.parsed_skills ?? [],
        is_active: base.is_active ?? false,
        is_master: base.is_master ?? false,
        original_file_path: base.original_file_path ?? null,
        original_file_mime: base.original_file_mime ?? null,
        original_file_name: base.original_file_name ?? null,
        original_docx_path: base.original_docx_path ?? null,
        style_profile: base.style_profile ?? null,
        has_user_edits: base.has_user_edits ?? false,
        created_at: base.created_at ?? now,
        updated_at: base.updated_at ?? now,
      };
    case "onboarding_drafts":
      return {
        id: base.id ?? randomUUID(),
        user_id: base.user_id,
        draft_json: base.draft_json ?? {},
        created_at: base.created_at ?? now,
        updated_at: base.updated_at ?? now,
      };
    case "job_postings":
      return {
        id: base.id ?? randomUUID(),
        source: base.source,
        source_url: base.source_url,
        title: base.title,
        company: base.company,
        location: base.location,
        country_code: base.country_code ?? "MX",
        sector: base.sector ?? "tech",
        hub: base.hub ?? null,
        workplace_type: base.workplace_type ?? "onsite",
        employment_type: base.employment_type ?? null,
        requires_citizenship: base.requires_citizenship ?? [],
        itar_restricted: base.itar_restricted ?? false,
        required_skills: base.required_skills ?? [],
        experience_years: base.experience_years ?? null,
        raw_text: base.raw_text,
        status: base.status ?? "active",
        posted_at: base.posted_at === undefined ? null : base.posted_at,
        first_seen_at: base.first_seen_at ?? now,
        last_seen_at: base.last_seen_at ?? now,
        freshness_verdict: base.freshness_verdict ?? "fresh",
        apply_method: base.apply_method ?? "ats",
        recruiter_email: base.recruiter_email ?? null,
        submitted_by_user_id: base.submitted_by_user_id ?? null,
        created_at: base.created_at ?? now,
        updated_at: base.updated_at ?? now,
      };
    case "company_watchlist":
      return {
        id: base.id ?? randomUUID(),
        company: base.company,
        adapter: base.adapter,
        slug: base.slug,
        params: base.params ?? {},
        domain: base.domain ?? null,
        sector: base.sector ?? "tech",
        country: base.country ?? "Global",
        discovery_source: base.discovery_source ?? "manual",
        verified: base.verified ?? false,
        active: base.active ?? true,
        last_polled_at: base.last_polled_at ?? null,
        last_status: base.last_status ?? null,
        created_at: base.created_at ?? now,
        updated_at: base.updated_at ?? now,
      };
    case "career_memories":
      return {
        id: base.id ?? randomUUID(),
        user_id: base.user_id,
        kind: base.kind,
        title: base.title ?? null,
        linked_company: base.linked_company ?? null,
        linked_role: base.linked_role ?? null,
        context: base.context ?? null,
        actions_and_decisions: base.actions_and_decisions ?? null,
        question_prompt: base.question_prompt ?? null,
        answer: base.answer ?? null,
        verified_metrics: base.verified_metrics ?? [],
        skills: base.skills ?? [],
        provenance: base.provenance ?? "manual",
        status: base.status ?? "draft",
        created_at: base.created_at ?? now,
        updated_at: base.updated_at ?? now,
      };
    case "career_interview_sessions":
      return {
        id: base.id ?? randomUUID(),
        user_id: base.user_id,
        job_posting_id: base.job_posting_id ?? null,
        target_role_or_project: base.target_role_or_project ?? null,
        status: base.status ?? "active",
        messages_json: base.messages_json ?? [],
        draft_memory_ids: base.draft_memory_ids ?? [],
        token_usage_json: base.token_usage_json ?? {},
        created_at: base.created_at ?? now,
        updated_at: base.updated_at ?? now,
      };
    case "extension_tokens":
      return {
        id: base.id ?? randomUUID(),
        user_id: base.user_id,
        label: base.label ?? "Browser Extension",
        token_hash: base.token_hash,
        token_prefix: base.token_prefix,
        last_used_at: base.last_used_at ?? null,
        revoked_at: base.revoked_at ?? null,
        created_at: base.created_at ?? now,
      };
    case "user_job_states":
      return {
        id: base.id ?? randomUUID(),
        user_id: base.user_id,
        job_posting_id: base.job_posting_id,
        is_liked: base.is_liked ?? false,
        liked_at: base.liked_at ?? null,
        is_applied: base.is_applied ?? false,
        applied_at: base.applied_at ?? null,
        created_at: base.created_at ?? now,
        updated_at: base.updated_at ?? now,
      };
    case "pending_tailored_cvs":
      return {
        id: base.id ?? randomUUID(),
        user_id: base.user_id,
        base_resume_profile_id: base.base_resume_profile_id ?? null,
        source_provider: base.source_provider ?? null,
        job_posting_id: base.job_posting_id ?? null,
        job_title: base.job_title ?? null,
        job_company: base.job_company ?? null,
        suggested_name: base.suggested_name,
        target_role: base.target_role ?? "",
        tailored_resume_json: base.tailored_resume_json,
        tailored_markdown: base.tailored_markdown,
        new_career_memories_json: base.new_career_memories_json ?? [],
        assistant_reply: base.assistant_reply ?? null,
        resume_changes_json: base.resume_changes_json ?? [],
        warnings_json: base.warnings_json ?? [],
        created_at: base.created_at ?? now,
        updated_at: base.updated_at ?? now,
      };
  }
}

function validateCheckConstraints(
  table: CanonicalTableName,
  row: AnyRow
): PostgrestLikeError | null {
  if (table === "profiles") {
    const primary = row.primary_citizenship;
    if (primary !== null && primary !== undefined && (typeof primary !== "string" || !ISO2_RE.test(primary))) {
      return makeError(
        "23514",
        'new row for relation "profiles" violates check constraint "profiles_primary_citizenship_check"'
      );
    }
    const secondary = row.secondary_citizenship;
    if (secondary !== null && secondary !== undefined && (typeof secondary !== "string" || !ISO2_RE.test(secondary))) {
      return makeError(
        "23514",
        'new row for relation "profiles" violates check constraint "profiles_secondary_citizenship_check"'
      );
    }
    if (row.apply_scope !== "specific" && row.apply_scope !== "worldwide") {
      return makeError(
        "23514",
        'new row for relation "profiles" violates check constraint "profiles_apply_scope_check"'
      );
    }
  }
  if (table === "job_postings") {
    if (typeof row.country_code !== "string" || !ISO2_RE.test(row.country_code)) {
      return makeError(
        "23514",
        'new row for relation "job_postings" violates check constraint "job_postings_country_code_check"'
      );
    }
    if (
      row.workplace_type !== "remote" &&
      row.workplace_type !== "hybrid" &&
      row.workplace_type !== "onsite"
    ) {
      return makeError(
        "23514",
        'new row for relation "job_postings" violates check constraint "job_postings_workplace_type_check"'
      );
    }
    if (row.status !== "active" && row.status !== "closed") {
      return makeError(
        "23514",
        'new row for relation "job_postings" violates check constraint "job_postings_status_check"'
      );
    }
    if (
      row.freshness_verdict !== "fresh" &&
      row.freshness_verdict !== "stale" &&
      row.freshness_verdict !== "restamped" &&
      row.freshness_verdict !== "ghost"
    ) {
      return makeError(
        "23514",
        'new row for relation "job_postings" violates check constraint "job_postings_freshness_verdict_check"'
      );
    }
  }
  if (table === "career_memories") {
    if (row.kind !== "experience_story" && row.kind !== "reusable_answer") {
      return makeError(
        "23514",
        'new row for relation "career_memories" violates check constraint "career_memories_kind_check"'
      );
    }
    if (
      row.provenance !== "career_interview" &&
      row.provenance !== "manual" &&
      row.provenance !== "autofill_learned"
    ) {
      return makeError(
        "23514",
        'new row for relation "career_memories" violates check constraint "career_memories_provenance_check"'
      );
    }
    if (row.status !== "draft" && row.status !== "verified") {
      return makeError(
        "23514",
        'new row for relation "career_memories" violates check constraint "career_memories_status_check"'
      );
    }
    if (!Array.isArray(row.verified_metrics)) {
      return makeError(
        "23514",
        'new row for relation "career_memories" violates check constraint "career_memories_verified_metrics_array_check"'
      );
    }
  }
  if (table === "career_interview_sessions") {
    if (
      row.status !== "active" &&
      row.status !== "paused" &&
      row.status !== "completed"
    ) {
      return makeError(
        "23514",
        'new row for relation "career_interview_sessions" violates check constraint "career_interview_sessions_status_check"'
      );
    }
    if (!Array.isArray(row.messages_json)) {
      return makeError(
        "23514",
        'new row for relation "career_interview_sessions" violates check constraint "career_interview_sessions_messages_array_check"'
      );
    }
    if (
      row.token_usage_json === null ||
      typeof row.token_usage_json !== "object" ||
      Array.isArray(row.token_usage_json)
    ) {
      return makeError(
        "23514",
        'new row for relation "career_interview_sessions" violates check constraint "career_interview_sessions_token_usage_object_check"'
      );
    }
  }
  if (table === "pending_tailored_cvs") {
    if (
      row.source_provider !== null &&
      row.source_provider !== undefined &&
      row.source_provider !== "gemini" &&
      row.source_provider !== "chatgpt" &&
      row.source_provider !== "claude"
    ) {
      return makeError(
        "23514",
        'new row for relation "pending_tailored_cvs" violates check constraint "pending_tailored_cvs_source_provider_check"'
      );
    }
    if (
      row.tailored_resume_json === null ||
      typeof row.tailored_resume_json !== "object" ||
      Array.isArray(row.tailored_resume_json)
    ) {
      return makeError(
        "23514",
        'new row for relation "pending_tailored_cvs" violates check constraint "pending_tailored_cvs_resume_object_check"'
      );
    }
    if (!Array.isArray(row.new_career_memories_json)) {
      return makeError(
        "23514",
        'new row for relation "pending_tailored_cvs" violates check constraint "pending_tailored_cvs_memories_array_check"'
      );
    }
    if (!Array.isArray(row.resume_changes_json)) {
      return makeError(
        "23514",
        'new row for relation "pending_tailored_cvs" violates check constraint "pending_tailored_cvs_changes_array_check"'
      );
    }
    if (!Array.isArray(row.warnings_json)) {
      return makeError(
        "23514",
        'new row for relation "pending_tailored_cvs" violates check constraint "pending_tailored_cvs_warnings_array_check"'
      );
    }
  }
  return null;
}

function getUniqueKeys(table: CanonicalTableName): string[] {
  switch (table) {
    case "users":
      return ["id", "email"];
    case "profiles":
    case "eeo_responses":
    case "onboarding_drafts":
      return ["id", "user_id"];
    case "resume_profiles":
    case "career_memories":
    case "career_interview_sessions":
      return ["id"];
    case "extension_tokens":
      return ["id", "token_hash"];
    case "job_postings":
      return ["id"];
    case "company_watchlist":
      return ["id"];
    case "user_job_states":
      return ["id"];
    case "pending_tailored_cvs":
      return ["id"];
  }
}

function checkJobPostingsPartialUnique(
  rows: AnyRow[],
  candidate: AnyRow,
  skipIndex = -1
): PostgrestLikeError | null {
  const sourceUrl = candidate.source_url;
  if (typeof sourceUrl !== "string" || !sourceUrl) return null;

  const ownerId = candidate.submitted_by_user_id ?? null;
  if (ownerId === null) {
    const dupPublic = rows.some(
      (r, idx) =>
        idx !== skipIndex &&
        (r.submitted_by_user_id ?? null) === null &&
        r.source_url === sourceUrl
    );
    if (dupPublic) {
      return makeError(
        "23505",
        'duplicate key value violates unique constraint "idx_job_postings_public_source_url_unique"'
      );
    }
    return null;
  }

  const dupPrivate = rows.some(
    (r, idx) =>
      idx !== skipIndex &&
      r.submitted_by_user_id === ownerId &&
      r.source_url === sourceUrl
  );
  if (dupPrivate) {
    return makeError(
      "23505",
      'duplicate key value violates unique constraint "idx_job_postings_private_user_source_url_unique"'
    );
  }
  return null;
}

function matchIlike(value: unknown, pattern: string): boolean {
  if (typeof value !== "string") return false;
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\*?]/g, "\\$&")
    .replace(/%/g, ".*")
    .replace(/_/g, ".");
  return new RegExp(`^${escaped}$`, "is").test(value);
}

function compareValues(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return -1;
  if (b === null || b === undefined) return 1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "boolean" && typeof b === "boolean") return Number(a) - Number(b);
  return String(a).localeCompare(String(b));
}

function matchComparison(
  rowValue: unknown,
  op: "lt" | "lte" | "gt" | "gte",
  target: unknown
): boolean {
  if (rowValue === null || rowValue === undefined) return false;
  const cmp = compareValues(rowValue, target);
  if (op === "lt") return cmp < 0;
  if (op === "lte") return cmp <= 0;
  if (op === "gt") return cmp > 0;
  return cmp >= 0;
}

function matchContains(rowValue: unknown, target: unknown): boolean {
  if (Array.isArray(rowValue) && Array.isArray(target)) {
    return target.every((item) =>
      rowValue.some((entry) => JSON.stringify(entry) === JSON.stringify(item))
    );
  }
  if (
    rowValue !== null &&
    typeof rowValue === "object" &&
    !Array.isArray(rowValue) &&
    target !== null &&
    typeof target === "object" &&
    !Array.isArray(target)
  ) {
    const rowObj = rowValue as Record<string, unknown>;
    const targetObj = target as Record<string, unknown>;
    return Object.entries(targetObj).every(([key, val]) =>
      key in rowObj ? matchContains(rowObj[key], val) : false
    );
  }
  return JSON.stringify(rowValue) === JSON.stringify(target);
}

function splitOrClauses(expr: string): string[] {
  const parts: string[] = [];
  let current = "";
  let depth = 0;
  let inQuotes = false;

  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (ch === '"' && expr[i - 1] !== "\\") {
      inQuotes = !inQuotes;
      current += ch;
    } else if (!inQuotes && ch === "(") {
      depth++;
      current += ch;
    } else if (!inQuotes && ch === ")") {
      depth = Math.max(0, depth - 1);
      current += ch;
    } else if (!inQuotes && depth === 0 && ch === ",") {
      if (current.trim()) parts.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function coerceOrLiteral(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed === "null") return null;
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  return trimmed;
}

function buildOrPredicate(expr: string): FilterPredicate {
  const clauses = splitOrClauses(expr);
  const predicates: FilterPredicate[] = clauses.map((clause) => {
    const firstDot = clause.indexOf(".");
    const secondDot = firstDot >= 0 ? clause.indexOf(".", firstDot + 1) : -1;
    if (firstDot <= 0 || secondDot <= firstDot) {
      return () => false;
    }
    const column = clause.slice(0, firstDot).trim();
    const op = clause.slice(firstDot + 1, secondDot).trim().toLowerCase();
    const rawValue = clause.slice(secondDot + 1);

    switch (op) {
      case "eq": {
        const val = coerceOrLiteral(rawValue);
        return (row) => row[column] === val || String(row[column]) === rawValue;
      }
      case "neq": {
        const val = coerceOrLiteral(rawValue);
        return (row) => row[column] !== val;
      }
      case "ilike":
        return (row) => matchIlike(row[column], rawValue);
      case "is": {
        const val = coerceOrLiteral(rawValue);
        return (row) => row[column] === val;
      }
      case "lt":
      case "lte":
      case "gt":
      case "gte": {
        const val = coerceOrLiteral(rawValue);
        return (row) => matchComparison(row[column], op, val);
      }
      case "in": {
        const inner = rawValue.trim().replace(/^\(/, "").replace(/\)$/, "");
        const items = inner
          .split(",")
          .map((item) => coerceOrLiteral(item));
        return (row) => items.includes(row[column]);
      }
      default:
        return () => false;
    }
  });

  return (row) => predicates.some((predicate) => predicate(row));
}

type FilterPredicate = (row: AnyRow) => boolean;
type OrderSpec = { column: string; ascending: boolean; nullsFirst: boolean };

export class InMemoryQueryBuilder<
  TTable extends CanonicalTableName,
  TReturn = TableRow<TTable>[],
> implements PromiseLike<QueryResult<TReturn>>
{
  private operation: "select" | "insert" | "upsert" | "update" | "delete" = "select";
  private selectColumns: string | undefined;
  private selectOptions: SelectOptions = {};
  private wantsReturn = false;
  private payload: AnyRow | AnyRow[] | null = null;
  private upsertOptions: UpsertOptions = {};
  private filters: FilterPredicate[] = [];
  private orders: OrderSpec[] = [];
  private rangeSpec: { from: number; to: number } | null = null;
  private limitCount: number | null = null;
  private resultMode: "many" | "single" | "maybeSingle" = "many";

  constructor(
    private readonly store: InMemorySupabaseStore,
    private readonly tableName: string,
    private readonly getRole: () => SupabaseRole,
    private readonly getUserId: () => string | null
  ) {}

  select(
    columns = "*",
    options: SelectOptions = {}
  ): InMemoryQueryBuilder<TTable, TableRow<TTable>[]> {
    this.selectColumns = columns;
    this.selectOptions = options;
    this.wantsReturn = true;
    return this as unknown as InMemoryQueryBuilder<TTable, TableRow<TTable>[]>;
  }

  insert(
    values: TableInsert<TTable> | TableInsert<TTable>[]
  ): InMemoryQueryBuilder<TTable, null> {
    this.operation = "insert";
    this.payload = (Array.isArray(values) ? values : [values]) as unknown as AnyRow[];
    return this as unknown as InMemoryQueryBuilder<TTable, null>;
  }

  upsert(
    values: TableInsert<TTable> | TableInsert<TTable>[],
    options: UpsertOptions = {}
  ): InMemoryQueryBuilder<TTable, null> {
    this.operation = "upsert";
    this.payload = (Array.isArray(values) ? values : [values]) as unknown as AnyRow[];
    this.upsertOptions = options;
    return this as unknown as InMemoryQueryBuilder<TTable, null>;
  }

  update(values: TableUpdate<TTable>): InMemoryQueryBuilder<TTable, null> {
    this.operation = "update";
    this.payload = values as unknown as AnyRow;
    return this as unknown as InMemoryQueryBuilder<TTable, null>;
  }

  delete(): InMemoryQueryBuilder<TTable, null> {
    this.operation = "delete";
    return this as unknown as InMemoryQueryBuilder<TTable, null>;
  }

  eq(column: string, value: unknown): this {
    this.filters.push((row) => row[column] === value);
    return this;
  }

  neq(column: string, value: unknown): this {
    this.filters.push((row) => row[column] !== value);
    return this;
  }

  in(column: string, values: unknown[]): this {
    this.filters.push((row) => values.includes(row[column]));
    return this;
  }

  ilike(column: string, pattern: string): this {
    this.filters.push((row) => matchIlike(row[column], pattern));
    return this;
  }

  not(column: string, operator: string, value: unknown): this {
    const op = operator.trim().toLowerCase();
    switch (op) {
      case "ilike":
        this.filters.push((row) => !matchIlike(row[column], String(value)));
        break;
      case "eq":
        this.filters.push((row) => row[column] !== value);
        break;
      case "neq":
        this.filters.push((row) => row[column] === value);
        break;
      case "is":
        this.filters.push((row) => row[column] !== value);
        break;
      case "in": {
        const items = Array.isArray(value)
          ? value
          : String(value)
              .trim()
              .replace(/^\(/, "")
              .replace(/\)$/, "")
              .split(",")
              .map((item) => coerceOrLiteral(item));
        this.filters.push((row) => !items.includes(row[column]));
        break;
      }
      case "lt":
      case "lte":
      case "gt":
      case "gte":
        this.filters.push((row) => !matchComparison(row[column], op, value));
        break;
      default:
        break;
    }
    return this;
  }

  or(filters: string): this {
    this.filters.push(buildOrPredicate(filters));
    return this;
  }

  lt(column: string, value: unknown): this {
    this.filters.push((row) => matchComparison(row[column], "lt", value));
    return this;
  }

  lte(column: string, value: unknown): this {
    this.filters.push((row) => matchComparison(row[column], "lte", value));
    return this;
  }

  gt(column: string, value: unknown): this {
    this.filters.push((row) => matchComparison(row[column], "gt", value));
    return this;
  }

  gte(column: string, value: unknown): this {
    this.filters.push((row) => matchComparison(row[column], "gte", value));
    return this;
  }

  is(column: string, value: null | boolean): this {
    this.filters.push((row) => row[column] === value);
    return this;
  }

  contains(column: string, value: unknown): this {
    this.filters.push((row) => matchContains(row[column], value));
    return this;
  }

  order(column: string, options: OrderOptions = {}): this {
    const ascending = options.ascending ?? true;
    this.orders.push({
      column,
      ascending,
      nullsFirst: options.nullsFirst ?? !ascending,
    });
    return this;
  }

  range(from: number, to: number): this {
    this.rangeSpec = { from, to };
    return this;
  }

  limit(count: number): this {
    this.limitCount = count;
    return this;
  }

  single(): InMemoryQueryBuilder<TTable, TableRow<TTable>> {
    this.resultMode = "single";
    this.wantsReturn = true;
    return this as unknown as InMemoryQueryBuilder<TTable, TableRow<TTable>>;
  }

  maybeSingle(): InMemoryQueryBuilder<TTable, TableRow<TTable> | null> {
    this.resultMode = "maybeSingle";
    this.wantsReturn = true;
    return this as unknown as InMemoryQueryBuilder<TTable, TableRow<TTable> | null>;
  }

  then<TResult1 = QueryResult<TReturn>, TResult2 = never>(
    onfulfilled?: ((value: QueryResult<TReturn>) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> {
    return Promise.resolve(this.execute()).then(onfulfilled, onrejected);
  }

  private canReadRow(table: CanonicalTableName, row: AnyRow, role: SupabaseRole, userId: string | null): boolean {
    if (role === "service_role") return true;
    if (USER_OWNED_TABLES.has(table)) {
      return role === "authenticated" && userId !== null && row[ownerColumn(table)] === userId;
    }
    if (row.submitted_by_user_id != null) {
      return role === "authenticated" && userId !== null && row.submitted_by_user_id === userId;
    }
    return row.status === "active";
  }

  private canWriteRow(table: CanonicalTableName, row: AnyRow, role: SupabaseRole, userId: string | null): boolean {
    if (role === "service_role") return true;
    if (USER_OWNED_TABLES.has(table)) {
      return role === "authenticated" && userId !== null && row[ownerColumn(table)] === userId;
    }
    return role === "authenticated" && userId !== null && row.submitted_by_user_id === userId;
  }

  private validateForeignKeys(
    table: CanonicalTableName,
    row: AnyRow
  ): PostgrestLikeError | null {
    if (
      table === "profiles" ||
      table === "eeo_responses" ||
      table === "resume_profiles" ||
      table === "onboarding_drafts" ||
      table === "career_memories" ||
      table === "career_interview_sessions" ||
      table === "extension_tokens" ||
      table === "user_job_states" ||
      table === "pending_tailored_cvs"
    ) {
      const uid = row.user_id;
      const userExists =
        typeof uid === "string" && this.store.tables.users.some((u) => u.id === uid);
      if (!userExists) {
        return makeError(
          "23503",
          `insert or update on table "${table}" violates foreign key constraint "${table}_user_id_fkey"`
        );
      }
    }
    if (table === "user_job_states") {
      const jid = row.job_posting_id;
      const jobExists =
        typeof jid === "string" && this.store.tables.job_postings.some((j) => j.id === jid);
      if (!jobExists) {
        return makeError(
          "23503",
          'insert or update on table "user_job_states" violates foreign key constraint "user_job_states_job_posting_id_fkey"'
        );
      }
    }
    if (table === "career_interview_sessions" && row.job_posting_id != null) {
      const jid = row.job_posting_id;
      const jobExists =
        typeof jid === "string" && this.store.tables.job_postings.some((j) => j.id === jid);
      if (!jobExists) {
        return makeError(
          "23503",
          'insert or update on table "career_interview_sessions" violates foreign key constraint "career_interview_sessions_job_posting_id_fkey"'
        );
      }
    }
    if (table === "pending_tailored_cvs" && row.base_resume_profile_id != null) {
      const rid = row.base_resume_profile_id;
      const resumeExists =
        typeof rid === "string" && this.store.tables.resume_profiles.some((r) => r.id === rid);
      if (!resumeExists) {
        return makeError(
          "23503",
          'insert or update on table "pending_tailored_cvs" violates foreign key constraint "pending_tailored_cvs_base_resume_profile_id_fkey"'
        );
      }
    }
    if (table === "pending_tailored_cvs" && row.job_posting_id != null) {
      const jid = row.job_posting_id;
      const jobExists =
        typeof jid === "string" && this.store.tables.job_postings.some((j) => j.id === jid);
      if (!jobExists) {
        return makeError(
          "23503",
          'insert or update on table "pending_tailored_cvs" violates foreign key constraint "pending_tailored_cvs_job_posting_id_fkey"'
        );
      }
    }
    if (table === "job_postings" && row.submitted_by_user_id != null) {
      const uid = row.submitted_by_user_id;
      const userExists =
        typeof uid === "string" && this.store.tables.users.some((u) => u.id === uid);
      if (!userExists) {
        return makeError(
          "23503",
          'insert or update on table "job_postings" violates foreign key constraint "job_postings_submitted_by_user_id_fkey"'
        );
      }
    }
    return null;
  }

  private checkResumeProfileCap(rows: AnyRow[], candidate: AnyRow): PostgrestLikeError | null {
    const existingCount = rows.filter(
      (r) => r.user_id === candidate.user_id && r.id !== candidate.id
    ).length;
    if (existingCount >= 5) {
      return makeError("23514", "A user cannot have more than 5 resume profiles.");
    }
    return null;
  }

  private enforceSingleActiveResume(rows: AnyRow[], candidate: AnyRow): void {
    if (candidate.is_active !== true) return;
    for (const row of rows) {
      if (row.user_id === candidate.user_id && row.id !== candidate.id && row.is_active === true) {
        row.is_active = false;
      }
    }
  }

  private formatReturn(rows: AnyRow[], totalCount: number): QueryResult<TReturn> {
    const count = this.selectOptions.count ? totalCount : null;
    if (this.selectOptions.head) {
      return { data: null, error: null, count };
    }
    if (!this.wantsReturn && this.operation !== "select") {
      return { data: null, error: null, count };
    }
    const projected = rows.map((r) => projectRow(r, this.selectColumns));
    if (this.resultMode === "single") {
      if (projected.length !== 1) {
        return {
          data: null,
          error: makeError(
            "PGRST116",
            `JSON object requested, multiple (or no) rows returned (got ${projected.length})`
          ),
          count,
        };
      }
      return { data: projected[0] as unknown as TReturn, error: null, count };
    }
    if (this.resultMode === "maybeSingle") {
      if (projected.length > 1) {
        return {
          data: null,
          error: makeError(
            "PGRST116",
            `JSON object requested, multiple rows returned (got ${projected.length})`
          ),
          count,
        };
      }
      return {
        data: (projected[0] ?? null) as unknown as TReturn,
        error: null,
        count,
      };
    }
    return { data: projected as unknown as TReturn, error: null, count };
  }

  private execute(): QueryResult<TReturn> {
    if (!CANONICAL_TABLES.has(this.tableName)) {
      return {
        data: null,
        error: makeError(
          "42P01",
          `relation "public.${this.tableName}" does not exist`
        ),
      };
    }

    const table = this.tableName as CanonicalTableName;
    const role = this.getRole();
    const userId = this.getUserId();

    // Enforce table-level GRANT privileges for anon
    if (role === "anon" && USER_OWNED_TABLES.has(table)) {
      return {
        data: null,
        error: makeError("42501", `permission denied for table ${table}`),
      };
    }
    if (role === "anon" && table === "job_postings" && this.operation !== "select") {
      return {
        data: null,
        error: makeError("42501", `permission denied for table ${table}`),
      };
    }

    const rows = this.store.tables[table] as unknown as AnyRow[];
    const matchesFilters = (row: AnyRow): boolean =>
      this.filters.every((fn) => fn(row));

    if (this.operation === "select") {
      const visible = rows.filter(
        (r) => this.canReadRow(table, r, role, userId) && matchesFilters(r)
      );
      const totalCount = visible.length;
      const ordered = this.applyOrderingAndPagination(visible);
      return this.formatReturn(ordered, totalCount);
    }

    if (this.operation === "insert" || this.operation === "upsert") {
      const incoming = (this.payload as AnyRow[] | null) ?? [];
      const conflictCols = this.upsertOptions.onConflict
        ? this.upsertOptions.onConflict.split(",").map((c) => c.trim()).filter(Boolean)
        : ["id"];
      if (
        this.operation === "upsert" &&
        table === "job_postings" &&
        (conflictCols.length !== 1 || conflictCols[0] !== "id")
      ) {
        return {
          data: null,
          error: makeError(
            "42P10",
            "there is no unique or exclusion constraint matching the ON CONFLICT specification"
          ),
        };
      }
      const uniqueKeys = getUniqueKeys(table);
      const affected: AnyRow[] = [];

      // Simulate PostgREST batch key homogenization: when a multi-row payload mixes
      // rows that specify `id` with rows that omit `id`, PostgREST pads missing keys
      // with `id: null`, which Postgres rejects with 23502 NOT NULL violation.
      const someHaveId = incoming.some(
        (item) => Object.prototype.hasOwnProperty.call(item, "id") && item.id !== undefined
      );
      for (const rawInput of incoming) {
        if (
          rawInput.id === null ||
          (incoming.length > 1 &&
            someHaveId &&
            (!Object.prototype.hasOwnProperty.call(rawInput, "id") || rawInput.id === undefined))
        ) {
          return {
            data: null,
            error: makeError(
              "23502",
              `null value in column "id" of relation "${table}" violates not-null constraint`
            ),
          };
        }
      }

      for (const rawInput of incoming) {
        const candidate = applyRowDefaults(table, rawInput);
        if (!this.canWriteRow(table, candidate, role, userId)) {
          return {
            data: null,
            error: makeError(
              "42501",
              `new row violates row-level security policy for table "${table}"`
            ),
          };
        }

        const checkErr = validateCheckConstraints(table, candidate);
        if (checkErr) return { data: null, error: checkErr };
        const fkErr = this.validateForeignKeys(table, candidate);
        if (fkErr) return { data: null, error: fkErr };

        if (this.operation === "upsert") {
          const existingIdx = rows.findIndex((existing) =>
            conflictCols.every((col) => candidate[col] !== undefined && existing[col] === candidate[col])
          );
          if (existingIdx !== -1) {
            const existing = rows[existingIdx];
            if (!this.canWriteRow(table, existing, role, userId)) {
              return {
                data: null,
                error: makeError(
                  "42501",
                  `new row violates row-level security policy for table "${table}"`
                ),
              };
            }
            if (this.upsertOptions.ignoreDuplicates) {
              continue;
            }
            const merged: AnyRow = {
              ...existing,
              ...stripUndefined(rawInput),
              id: existing.id,
              created_at: existing.created_at,
              updated_at: new Date().toISOString(),
            };
            const mergedCheckErr = validateCheckConstraints(table, merged);
            if (mergedCheckErr) return { data: null, error: mergedCheckErr };
            for (const key of uniqueKeys) {
              if (merged[key] !== undefined && merged[key] !== null) {
                const dup = rows.some((r, idx) => idx !== existingIdx && r[key] === merged[key]);
                if (dup) {
                  return {
                    data: null,
                    error: makeError(
                      "23505",
                      `duplicate key value violates unique constraint "${table}_${key}_key"`
                    ),
                  };
                }
              }
            }
            if (table === "job_postings") {
              const dupErr = checkJobPostingsPartialUnique(rows, merged, existingIdx);
              if (dupErr) return { data: null, error: dupErr };
            }

            if (table === "resume_profiles") {
              const limitErr = this.checkResumeProfileCap(rows, merged);
              if (limitErr) return { data: null, error: limitErr };
              this.enforceSingleActiveResume(rows, merged);
            }
            rows[existingIdx] = merged;
            affected.push(merged);
            continue;
          }
        }

        // Enforce unique keys on insert
        for (const key of uniqueKeys) {
          if (candidate[key] !== undefined && candidate[key] !== null) {
            const dup = rows.some((r) => r[key] === candidate[key]);
            if (dup) {
              return {
                data: null,
                error: makeError(
                  "23505",
                  `duplicate key value violates unique constraint "${table}_${key}_key"`
                ),
              };
            }
          }
        }
        if (table === "job_postings") {
          const dupErr = checkJobPostingsPartialUnique(rows, candidate);
          if (dupErr) return { data: null, error: dupErr };
        }
        if (table === "user_job_states") {
          const dupComposite = rows.some(
            (r) =>
              r.user_id === candidate.user_id &&
              r.job_posting_id === candidate.job_posting_id
          );
          if (dupComposite) {
            return {
              data: null,
              error: makeError(
                "23505",
                'duplicate key value violates unique constraint "user_job_states_user_job_unique"'
              ),
            };
          }
        }

        if (table === "resume_profiles") {
          const limitErr = this.checkResumeProfileCap(rows, candidate);
          if (limitErr) return { data: null, error: limitErr };
          this.enforceSingleActiveResume(rows, candidate);
        }

        rows.push(candidate);
        affected.push(candidate);
      }

      return this.formatReturn(affected, affected.length);
    }

    if (this.operation === "update") {
      const patch = stripUndefined((this.payload as AnyRow | null) ?? {});
      const uniqueKeys = getUniqueKeys(table);
      const affected: AnyRow[] = [];

      for (let i = 0; i < rows.length; i++) {
        const existing = rows[i];
        if (!this.canWriteRow(table, existing, role, userId)) continue;
        if (!matchesFilters(existing)) continue;

        const updated: AnyRow = {
          ...existing,
          ...patch,
          ...("updated_at" in existing ? { updated_at: new Date().toISOString() } : {}),
        };

        if (!this.canWriteRow(table, updated, role, userId)) {
          return {
            data: null,
            error: makeError(
              "42501",
              `new row violates row-level security policy for table "${table}"`
            ),
          };
        }

        const checkErr = validateCheckConstraints(table, updated);
        if (checkErr) return { data: null, error: checkErr };
        const fkErr = this.validateForeignKeys(table, updated);
        if (fkErr) return { data: null, error: fkErr };

        for (const key of uniqueKeys) {
          if (updated[key] !== undefined && updated[key] !== null) {
            const dup = rows.some((r, idx) => idx !== i && r[key] === updated[key]);
            if (dup) {
              return {
                data: null,
                error: makeError(
                  "23505",
                  `duplicate key value violates unique constraint "${table}_${key}_key"`
                ),
              };
            }
          }
        }

        if (table === "job_postings") {
          const dupErr = checkJobPostingsPartialUnique(rows, updated, i);
          if (dupErr) return { data: null, error: dupErr };
        }

        if (table === "resume_profiles") {
          const limitErr = this.checkResumeProfileCap(rows, updated);
          if (limitErr) return { data: null, error: limitErr };
          this.enforceSingleActiveResume(rows, updated);
        }

        rows[i] = updated;
        affected.push(updated);
      }

      return this.formatReturn(affected, affected.length);
    }

    // delete
    const deleted: AnyRow[] = [];
    for (let i = rows.length - 1; i >= 0; i--) {
      const existing = rows[i];
      if (!this.canWriteRow(table, existing, role, userId)) continue;
      if (!matchesFilters(existing)) continue;
      deleted.unshift(existing);
      rows.splice(i, 1);

      if (table === "resume_profiles" && typeof existing.id === "string") {
        const deletedResumeId = existing.id;
        for (const profile of this.store.tables.profiles) {
          if (profile.synced_resume_id === deletedResumeId) {
            profile.synced_resume_id = null;
          }
        }
        for (const pending of this.store.tables.pending_tailored_cvs) {
          if (pending.base_resume_profile_id === deletedResumeId) {
            pending.base_resume_profile_id = null;
          }
        }
      }

      if (table === "job_postings" && typeof existing.id === "string") {
        const deletedJobId = existing.id;
        this.store.tables.user_job_states = this.store.tables.user_job_states.filter(
          (r) => r.job_posting_id !== deletedJobId
        );
        for (const session of this.store.tables.career_interview_sessions) {
          if (session.job_posting_id === deletedJobId) {
            session.job_posting_id = null;
          }
        }
        for (const pending of this.store.tables.pending_tailored_cvs) {
          if (pending.job_posting_id === deletedJobId) {
            pending.job_posting_id = null;
          }
        }
      }

      if (table === "users" && typeof existing.id === "string") {
        const uid = existing.id;
        this.store.tables.profiles = this.store.tables.profiles.filter((r) => r.user_id !== uid);
        this.store.tables.eeo_responses = this.store.tables.eeo_responses.filter((r) => r.user_id !== uid);
        this.store.tables.resume_profiles = this.store.tables.resume_profiles.filter((r) => r.user_id !== uid);
        this.store.tables.onboarding_drafts = this.store.tables.onboarding_drafts.filter((r) => r.user_id !== uid);
        this.store.tables.career_memories = this.store.tables.career_memories.filter((r) => r.user_id !== uid);
        this.store.tables.career_interview_sessions =
          this.store.tables.career_interview_sessions.filter((r) => r.user_id !== uid);
        this.store.tables.extension_tokens = this.store.tables.extension_tokens.filter((r) => r.user_id !== uid);
        this.store.tables.user_job_states = this.store.tables.user_job_states.filter((r) => r.user_id !== uid);
        this.store.tables.pending_tailored_cvs = this.store.tables.pending_tailored_cvs.filter(
          (r) => r.user_id !== uid
        );
        for (const job of this.store.tables.job_postings) {
          if (job.submitted_by_user_id === uid) {
            job.submitted_by_user_id = null;
          }
        }
      }
    }
    return this.formatReturn(deleted, deleted.length);
  }

  private applyOrderingAndPagination(rows: AnyRow[]): AnyRow[] {
    let result = [...rows];
    if (this.orders.length > 0) {
      result.sort((a, b) => {
        for (const spec of this.orders) {
          const av = a[spec.column];
          const bv = b[spec.column];
          const aNull = av === null || av === undefined;
          const bNull = bv === null || bv === undefined;
          if (aNull && bNull) continue;
          if (aNull) return spec.nullsFirst ? -1 : 1;
          if (bNull) return spec.nullsFirst ? 1 : -1;
          const cmp = compareValues(av, bv);
          if (cmp !== 0) return spec.ascending ? cmp : -cmp;
        }
        return 0;
      });
    }
    if (this.rangeSpec !== null) {
      const from = Math.max(0, this.rangeSpec.from);
      const to = this.rangeSpec.to;
      result = to >= from ? result.slice(from, to + 1) : [];
    }
    if (this.limitCount !== null) {
      result = result.slice(0, Math.max(0, this.limitCount));
    }
    return result;
  }
}

export interface SeedAuthUserOptions {
  id?: string;
  email: string;
  password?: string;
  user_metadata?: Record<string, unknown>;
  app_metadata?: Record<string, unknown>;
  createPublicUser?: boolean;
}

export interface InMemoryAuthClient {
  getUser: () => Promise<{ data: { user: InMemoryAuthUser | null }; error: null }>;
  getSession: () => Promise<{
    data: { session: InMemorySession | null };
    error: null;
  }>;
  signUp: (credentials: {
    email: string;
    password: string;
    options?: { data?: Record<string, unknown>; emailRedirectTo?: string };
  }) => Promise<{
    data: { user: InMemoryAuthUser | null; session: InMemorySession | null };
    error: InMemoryAuthError | null;
  }>;
  signInWithPassword: (credentials: {
    email: string;
    password: string;
  }) => Promise<{
    data: { user: InMemoryAuthUser | null; session: InMemorySession | null };
    error: InMemoryAuthError | null;
  }>;
  signOut: () => Promise<{ error: InMemoryAuthError | null }>;
  signInWithOAuth: (options: {
    provider: string;
    options?: { redirectTo?: string; scopes?: string };
  }) => Promise<{
    data: { provider: string; url: string | null };
    error: InMemoryAuthError | null;
  }>;
  updateUser: (attributes: {
    email?: string;
    password?: string;
    data?: Record<string, unknown>;
  }) => Promise<{
    data: { user: InMemoryAuthUser | null };
    error: InMemoryAuthError | null;
  }>;
  exchangeCodeForSession: (code: string) => Promise<{
    data: { user: InMemoryAuthUser | null; session: InMemorySession | null };
    error: InMemoryAuthError | null;
  }>;
}

export interface InMemoryStorageBucketApi {
  upload(
    path: string,
    fileBody: ArrayBuffer | ArrayBufferView | Blob,
    options?: { contentType?: string; upsert?: boolean }
  ): Promise<{ data: { path: string } | null; error: { message: string } | null }>;
  download(
    path: string
  ): Promise<{ data: Blob | null; error: { message: string } | null }>;
  remove(
    paths: string[]
  ): Promise<{ data: Array<{ name: string }> | null; error: { message: string } | null }>;
}

export interface InMemorySupabaseClient {
  role: SupabaseRole;
  auth: InMemoryAuthClient;
  storage?: {
    from(bucket: string): InMemoryStorageBucketApi;
  };
  from: <TTable extends CanonicalTableName>(
    table: TTable
  ) => InMemoryQueryBuilder<TTable>;
}

interface StoredObject {
  bytes: Uint8Array;
  contentType: string;
}

export class InMemorySupabaseStore {
  readonly authUsers = new Map<string, StoredAuthUser>();
  readonly oauthCodes = new Map<string, string>();
  readonly storageBuckets = new Map<string, Map<string, StoredObject>>();
  readonly tables: TableStore = {
    users: [],
    profiles: [],
    eeo_responses: [],
    resume_profiles: [],
    onboarding_drafts: [],
    job_postings: [],
    company_watchlist: [],
    career_memories: [],
    career_interview_sessions: [],
    extension_tokens: [],
    user_job_states: [],
    pending_tailored_cvs: [],
  };

  createClient(options?: {
    role?: SupabaseRole;
    userId?: string | null;
  }): InMemorySupabaseClient {
    let role: SupabaseRole =
      options?.role ?? (options?.userId ? "authenticated" : "anon");
    let currentUserId: string | null = options?.userId ?? null;

    const getCurrentAuthRecord = (): StoredAuthUser | null => {
      if (!currentUserId) return null;
      return this.authUsers.get(currentUserId) ?? null;
    };

    const buildSession = (record: StoredAuthUser): InMemorySession => ({
      access_token: `test-access-${record.id}`,
      refresh_token: `test-refresh-${record.id}`,
      token_type: "bearer",
      user: toPublicAuthUser(record),
    });

    const auth: InMemoryAuthClient = {
      getUser: async () => {
        const record = getCurrentAuthRecord();
        return {
          data: { user: record ? toPublicAuthUser(record) : null },
          error: null,
        };
      },

      getSession: async () => {
        const record = getCurrentAuthRecord();
        return {
          data: { session: record ? buildSession(record) : null },
          error: null,
        };
      },

      signUp: async ({ email, password, options: signUpOptions }) => {
        const normalizedEmail = email.trim().toLowerCase();
        if (!normalizedEmail || !normalizedEmail.includes("@")) {
          return {
            data: { user: null, session: null },
            error: { message: "Unable to validate email address", status: 400 },
          };
        }
        if (!password || password.length < 6) {
          return {
            data: { user: null, session: null },
            error: {
              message: "Password should be at least 6 characters.",
              status: 422,
            },
          };
        }

        for (const existing of this.authUsers.values()) {
          if (existing.email.toLowerCase() === normalizedEmail) {
            return {
              data: { user: null, session: null },
              error: { message: "User already registered", status: 422 },
            };
          }
        }

        const record: StoredAuthUser = {
          id: randomUUID(),
          email: normalizedEmail,
          password,
          user_metadata: cloneValue(signUpOptions?.data ?? {}),
          app_metadata: { provider: "email" },
          created_at: new Date().toISOString(),
        };
        this.authUsers.set(record.id, record);
        currentUserId = record.id;
        if (role !== "service_role") role = "authenticated";

        return {
          data: { user: toPublicAuthUser(record), session: buildSession(record) },
          error: null,
        };
      },

      signInWithPassword: async ({ email, password }) => {
        const normalizedEmail = email.trim().toLowerCase();
        let matched: StoredAuthUser | null = null;
        for (const existing of this.authUsers.values()) {
          if (existing.email.toLowerCase() === normalizedEmail) {
            matched = existing;
            break;
          }
        }
        if (!matched || matched.password !== password) {
          return {
            data: { user: null, session: null },
            error: { message: "Invalid login credentials", status: 400 },
          };
        }

        currentUserId = matched.id;
        if (role !== "service_role") role = "authenticated";
        return {
          data: { user: toPublicAuthUser(matched), session: buildSession(matched) },
          error: null,
        };
      },

      signOut: async () => {
        currentUserId = null;
        if (role !== "service_role") role = "anon";
        return { error: null };
      },

      signInWithOAuth: async ({ provider, options: oauthOptions }) => {
        if (!provider || !provider.trim()) {
          return {
            data: { provider: "", url: null },
            error: { message: "OAuth provider is required", status: 400 },
          };
        }
        const params = new URLSearchParams();
        if (oauthOptions?.redirectTo) {
          params.set("redirect_to", oauthOptions.redirectTo);
        }
        if (oauthOptions?.scopes) {
          params.set("scopes", oauthOptions.scopes);
        }
        const query = params.toString();
        const url = `https://auth.flowfru.test/oauth/${encodeURIComponent(provider)}${query ? `?${query}` : ""}`;
        return {
          data: { provider, url },
          error: null,
        };
      },

      updateUser: async ({ email, password, data }) => {
        const record = getCurrentAuthRecord();
        if (!record) {
          return {
            data: { user: null },
            error: { message: "Auth session missing!", status: 401 },
          };
        }
        if (email !== undefined) record.email = email.trim().toLowerCase();
        if (password !== undefined) record.password = password;
        if (data !== undefined) {
          record.user_metadata = {
            ...record.user_metadata,
            ...cloneValue(data),
          };
        }
        return {
          data: { user: toPublicAuthUser(record) },
          error: null,
        };
      },

      exchangeCodeForSession: async (code) => {
        const trimmed = code.trim();
        if (!trimmed) {
          return {
            data: { user: null, session: null },
            error: { message: "Invalid OAuth code", status: 400 },
          };
        }
        const mappedUserId = this.oauthCodes.get(trimmed);
        const record = mappedUserId ? this.authUsers.get(mappedUserId) ?? null : null;
        if (!record) {
          return {
            data: { user: null, session: null },
            error: { message: "Invalid or expired OAuth code", status: 400 },
          };
        }
        currentUserId = record.id;
        if (role !== "service_role") role = "authenticated";
        return {
          data: { user: toPublicAuthUser(record), session: buildSession(record) },
          error: null,
        };
      },
    };

    const canAccessStoragePath = (objectPath: string): boolean => {
      if (role === "service_role") return true;
      if (role !== "authenticated" || !currentUserId) return false;
      const firstSegment = objectPath.split("/")[0];
      return firstSegment === currentUserId;
    };

    const toUint8Array = async (
      body: ArrayBuffer | ArrayBufferView | Blob
    ): Promise<Uint8Array> => {
      if (body instanceof ArrayBuffer) return new Uint8Array(body.slice(0));
      if (ArrayBuffer.isView(body)) {
        return new Uint8Array(body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength));
      }
      const ab = await body.arrayBuffer();
      return new Uint8Array(ab);
    };

    const storage = {
      from: (bucket: string): InMemoryStorageBucketApi => {
        if (!this.storageBuckets.has(bucket)) {
          this.storageBuckets.set(bucket, new Map());
        }
        const bucketMap = this.storageBuckets.get(bucket)!;

        return {
          upload: async (objectPath, fileBody, uploadOptions) => {
            if (!canAccessStoragePath(objectPath)) {
              return { data: null, error: { message: "new row violates row-level security policy" } };
            }
            if (bucketMap.has(objectPath) && !uploadOptions?.upsert) {
              return { data: null, error: { message: "The resource already exists" } };
            }
            const bytes = await toUint8Array(fileBody);
            bucketMap.set(objectPath, {
              bytes,
              contentType: uploadOptions?.contentType ?? "application/octet-stream",
            });
            return { data: { path: objectPath }, error: null };
          },
          download: async (objectPath) => {
            if (!canAccessStoragePath(objectPath)) {
              return { data: null, error: { message: "Object not found or access denied" } };
            }
            const stored = bucketMap.get(objectPath);
            if (!stored) {
              return { data: null, error: { message: "Object not found" } };
            }
            const copy = new Uint8Array(stored.bytes.byteLength);
            copy.set(stored.bytes);
            return {
              data: new Blob([copy], { type: stored.contentType }),
              error: null,
            };
          },
          remove: async (paths) => {
            const removed: Array<{ name: string }> = [];
            for (const objectPath of paths) {
              if (!canAccessStoragePath(objectPath)) {
                return { data: null, error: { message: "Access denied" } };
              }
              if (bucketMap.delete(objectPath)) {
                removed.push({ name: objectPath });
              }
            }
            return { data: removed, error: null };
          },
        };
      },
    };

    return {
      get role() {
        return role;
      },
      auth,
      storage,
      from: <TTable extends CanonicalTableName>(table: TTable) =>
        new InMemoryQueryBuilder<TTable>(
          this,
          table as string,
          () => role,
          () => currentUserId
        ),
    };
  }

  asAnon(): InMemorySupabaseClient {
    return this.createClient({ role: "anon", userId: null });
  }

  asUser(userId: string): InMemorySupabaseClient {
    return this.createClient({ role: "authenticated", userId });
  }

  asServiceRole(): InMemorySupabaseClient {
    return this.createClient({ role: "service_role", userId: null });
  }
}

export function createInMemorySupabaseStore(): InMemorySupabaseStore {
  return new InMemorySupabaseStore();
}

export function seedAuthUser(
  store: InMemorySupabaseStore,
  options: SeedAuthUserOptions
): InMemoryAuthUser {
  const id = options.id ?? randomUUID();
  const now = new Date().toISOString();
  const normalizedEmail = options.email.trim().toLowerCase();
  const record: StoredAuthUser = {
    id,
    email: normalizedEmail,
    password: options.password ?? "test-password-123",
    user_metadata: cloneValue(options.user_metadata ?? {}),
    app_metadata: cloneValue(options.app_metadata ?? { provider: "email" }),
    created_at: now,
  };
  store.authUsers.set(id, record);

  if (options.createPublicUser) {
    const exists = store.tables.users.some((u) => u.id === id);
    if (!exists) {
      store.tables.users.push({
        id,
        email: normalizedEmail,
        byok_credentials_encrypted: null,
        created_at: now,
        updated_at: now,
      });
    }
  }

  return toPublicAuthUser(record);
}

export type { Database };
