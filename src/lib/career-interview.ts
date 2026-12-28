import type {
  Json,
  TableInsert,
  TableRow,
  TableUpdate,
} from "@/lib/db-types";
import { EncryptionConfigError } from "@/lib/encryption";
import { createClient, getRequestAuthUser } from "@/lib/supabase/server";
import { runWithMissingUserRowFallback } from "@/lib/supabase/user-row-fallback";
import {
  type LLMMessage,
  type LLMProvider,
} from "@/lib/llm/types";
import {
  ByokNotConfiguredError,
  ByokPersistenceError,
  ByokValidationError,
  resolveAuthorizedByokProvider,
  type ByokSupabaseClient,
} from "@/lib/llm/byok-service";
import {
  LLM_REQUEST_TIMEOUT_MS,
  isTimeoutError,
  streamProviderCompletion,
} from "@/lib/llm/generate-handler";
import {
  mapCareerMemoryRow,
  type CareerMemoryRecord,
} from "@/lib/career-memory-types";
import {
  resolveStructuredResumeContent,
  type StructuredResumeContent,
} from "@/lib/structured-resume";
import {
  buildCareerInterviewSystemPrompt,
  buildOpeningInterviewMessage,
  detectUnquantifiedBullets,
  extractStreamingAssistantMessageText,
  isCareerInterviewFocusKind,
  isCareerInterviewSessionStatus,
  makeInterviewMessageId,
  mapCareerInterviewSessionRow,
  parseCareerInterviewTurnResponse,
  serializeTokenUsageAndContext,
  type AutofillLearnedPromptEntry,
  type CareerInterviewFocusKind,
  type CareerInterviewMessage,
  type CareerInterviewMode,
  type CareerInterviewSessionContext,
  type CareerInterviewSessionDetail,
  type CareerInterviewSessionRecord,
  type CareerInterviewSessionStatus,
  type CareerInterviewTokenUsage,
} from "@/lib/career-interview-types";

export * from "@/lib/career-interview-types";

export class CareerInterviewAuthError extends Error {
  constructor(
    message = "Authentication required to access Career Interview sessions."
  ) {
    super(message);
    this.name = "CareerInterviewAuthError";
  }
}

export class CareerInterviewValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CareerInterviewValidationError";
  }
}

export class CareerInterviewNotFoundError extends Error {
  constructor(message = "Career Interview session not found.") {
    super(message);
    this.name = "CareerInterviewNotFoundError";
  }
}

export class CareerInterviewStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CareerInterviewStateError";
  }
}

export class CareerInterviewByokError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CareerInterviewByokError";
  }
}

export class CareerInterviewProviderError extends Error {
  readonly status: number;

  constructor(message: string, status = 502) {
    super(message);
    this.name = "CareerInterviewProviderError";
    this.status = status;
  }
}

export class CareerInterviewPersistenceError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "CareerInterviewPersistenceError";
  }
}

interface SupabaseErrorLike {
  code?: string;
  message: string;
  details?: string | null;
  hint?: string | null;
}

interface SupabaseResultLike<T> {
  data: T | null;
  error: SupabaseErrorLike | null;
}

interface TableQueryBuilder<Row> extends PromiseLike<SupabaseResultLike<Row[]>> {
  eq(column: string, value: unknown): TableQueryBuilder<Row>;
  in(column: string, values: unknown[]): TableQueryBuilder<Row>;
  order(
    column: string,
    options?: { ascending?: boolean; nullsFirst?: boolean }
  ): TableQueryBuilder<Row>;
  limit(count: number): TableQueryBuilder<Row>;
  select(columns?: string): TableQueryBuilder<Row>;
  single(): PromiseLike<SupabaseResultLike<Row>>;
  maybeSingle(): PromiseLike<SupabaseResultLike<Row>>;
}

export interface CareerInterviewSupabaseClient {
  auth: {
    getUser: () => Promise<{
      data: { user: { id: string; email?: string | null } | null };
      error: unknown;
    }>;
  };
  from(table: "users"): {
    select(columns?: string): {
      eq(column: string, value: unknown): {
        maybeSingle(): PromiseLike<SupabaseResultLike<TableRow<"users">>>;
      };
    };
    upsert(
      values: TableInsert<"users"> | TableInsert<"users">[],
      options?: { onConflict?: string }
    ): PromiseLike<SupabaseResultLike<unknown>>;
    update(values: TableUpdate<"users">): {
      eq(column: string, value: unknown): PromiseLike<SupabaseResultLike<unknown>>;
    };
  };
  from(table: "career_interview_sessions"): {
    select(columns?: string): TableQueryBuilder<TableRow<"career_interview_sessions">>;
    insert(
      values:
        | TableInsert<"career_interview_sessions">
        | TableInsert<"career_interview_sessions">[]
    ): {
      select(columns?: string): {
        single(): PromiseLike<
          SupabaseResultLike<TableRow<"career_interview_sessions">>
        >;
      };
    };
    update(
      values: TableUpdate<"career_interview_sessions">
    ): TableQueryBuilder<TableRow<"career_interview_sessions">>;
    delete(): TableQueryBuilder<TableRow<"career_interview_sessions">>;
  };
  from(table: "career_memories"): {
    select(columns?: string): TableQueryBuilder<TableRow<"career_memories">>;
    insert(
      values: TableInsert<"career_memories"> | TableInsert<"career_memories">[]
    ): TableQueryBuilder<TableRow<"career_memories">>;
  };
  from(table: "resume_profiles"): {
    select(columns?: string): TableQueryBuilder<TableRow<"resume_profiles">>;
  };
  from(table: "job_postings"): {
    select(columns?: string): TableQueryBuilder<TableRow<"job_postings">>;
  };
}

export interface CareerInterviewDeps {
  supabase?: CareerInterviewSupabaseClient;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface ListCareerInterviewSessionsFilters {
  status?: CareerInterviewSessionStatus;
  jobPostingId?: string;
}

export interface CreateCareerInterviewSessionInput {
  mode?: unknown;
  focusKind?: unknown;
  baseProfileId?: unknown;
  jobPostingId?: unknown;
  targetRoleOrProject?: unknown;
  linkedCompany?: unknown;
  linkedRole?: unknown;
  jobTitle?: unknown;
  jobCompany?: unknown;
  missingKeywords?: unknown;
  unquantifiedBullets?: unknown;
}

export interface UpdateCareerInterviewSessionInput {
  status?: unknown;
  targetRoleOrProject?: unknown;
}

export interface ExecuteCareerInterviewTurnInput {
  message: unknown;
  provider?: unknown;
  model?: unknown;
}

export interface ExecuteCareerInterviewTurnResult {
  session: CareerInterviewSessionRecord;
  assistantMessage: CareerInterviewMessage;
  newlyExtractedMemories: CareerMemoryRecord[];
  draftMemories: CareerMemoryRecord[];
  turnUsage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    provider: LLMProvider;
    model: string;
  };
}

export async function resolveCareerInterviewSupabase(
  deps: CareerInterviewDeps = {}
): Promise<CareerInterviewSupabaseClient> {
  if (deps.supabase) return deps.supabase;
  return (await createClient()) as unknown as CareerInterviewSupabaseClient;
}

export async function requireCareerInterviewUser(
  supabase: CareerInterviewSupabaseClient
): Promise<{ id: string; email: string | null }> {
  const {
    data: { user },
    error,
  } = await getRequestAuthUser(supabase);
  if (error || !user) {
    throw new CareerInterviewAuthError();
  }
  return { id: user.id, email: user.email ?? null };
}

function readOptionalShortString(
  value: unknown,
  label: string,
  maxLength: number
): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    throw new CareerInterviewValidationError(`${label} must be a string.`);
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > maxLength) {
    throw new CareerInterviewValidationError(
      `${label} must be at most ${maxLength} characters.`
    );
  }
  return trimmed;
}

function readOptionalStringList(
  value: unknown,
  label: string,
  maxItems: number,
  maxItemLength: number
): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new CareerInterviewValidationError(
      `${label} must be an array of strings.`
    );
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of value) {
    if (typeof raw !== "string") {
      throw new CareerInterviewValidationError(
        `Each entry in ${label} must be a string.`
      );
    }
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed.slice(0, maxItemLength));
    if (out.length >= maxItems) break;
  }
  return out;
}

async function loadDraftMemoriesForSession(
  supabase: CareerInterviewSupabaseClient,
  userId: string,
  draftMemoryIds: string[]
): Promise<CareerMemoryRecord[]> {
  if (draftMemoryIds.length === 0) return [];
  const { data, error } = await supabase
    .from("career_memories")
    .select("*")
    .eq("user_id", userId)
    .in("id", draftMemoryIds);

  if (error) {
    throw new CareerInterviewPersistenceError(
      `Failed to load session Draft Career Memories: ${error.message}`,
      { cause: error }
    );
  }

  const byId = new Map<string, CareerMemoryRecord>(
    (data ?? []).map((row) => [row.id, mapCareerMemoryRow(row)])
  );
  // Preserve emission order
  const ordered: CareerMemoryRecord[] = [];
  for (const id of draftMemoryIds) {
    const found = byId.get(id);
    if (found) ordered.push(found);
  }
  return ordered;
}

async function loadActiveResumeStructured(
  supabase: CareerInterviewSupabaseClient,
  userId: string,
  baseProfileId?: string | null
): Promise<{
  name: string | null;
  structured: StructuredResumeContent | null;
}> {
  if (baseProfileId?.trim()) {
    const { data: specific, error: specificErr } = await supabase
      .from("resume_profiles")
      .select("*")
      .eq("user_id", userId)
      .eq("id", baseProfileId.trim())
      .maybeSingle();
    if (!specificErr && specific) {
      return {
        name: specific.name,
        structured: resolveStructuredResumeContent({
          content: specific.content,
          structuredContent: specific.structured_content,
        }),
      };
    }
  }

  const { data, error } = await supabase
    .from("resume_profiles")
    .select("*")
    .eq("user_id", userId)
    .order("is_active", { ascending: false })
    .order("updated_at", { ascending: false })
    .limit(1);

  if (error || !data || data.length === 0) {
    return { name: null, structured: null };
  }

  const row = data[0];
  const structured = resolveStructuredResumeContent({
    content: row.content,
    structuredContent: row.structured_content,
  });
  return { name: row.name, structured };
}

function summarizeActiveResumeForPrompt(
  structured: StructuredResumeContent | null
): string | null {
  if (!structured) return null;
  const parts: string[] = [];
  if (structured.summary) {
    parts.push(`Summary: ${structured.summary.slice(0, 320)}`);
  }
  if (structured.skills.length > 0) {
    parts.push(`Skills: ${structured.skills.slice(0, 20).join(", ")}`);
  }
  if (structured.experience.length > 0) {
    const roles = structured.experience.slice(0, 4).map((e) => {
      const header = [e.title, e.company].filter(Boolean).join(" @ ");
      const dates = [e.startDate, e.current ? "Present" : e.endDate]
        .filter(Boolean)
        .join("–");
      const sampleBullets = e.bullets.slice(0, 2).join(" ; ");
      return `- ${header}${dates ? ` (${dates})` : ""}${sampleBullets ? `: ${sampleBullets.slice(0, 240)}` : ""}`;
    });
    parts.push(`Experience:\n${roles.join("\n")}`);
  }
  if (structured.projects.length > 0) {
    const projects = structured.projects.slice(0, 3).map((p) => {
      const sample = p.bullets.slice(0, 1).join(" ");
      return `- ${p.name}${sample ? `: ${sample.slice(0, 180)}` : ""}`;
    });
    parts.push(`Projects:\n${projects.join("\n")}`);
  }
  return parts.length > 0 ? parts.join("\n") : null;
}

export async function listCareerInterviewSessions(
  filters: ListCareerInterviewSessionsFilters = {},
  deps: CareerInterviewDeps = {}
): Promise<CareerInterviewSessionRecord[]> {
  const supabase = await resolveCareerInterviewSupabase(deps);
  const user = await requireCareerInterviewUser(supabase);

  let query = supabase
    .from("career_interview_sessions")
    .select("*")
    .eq("user_id", user.id);

  if (filters.status) {
    query = query.eq("status", filters.status);
  }
  if (filters.jobPostingId) {
    query = query.eq("job_posting_id", filters.jobPostingId);
  }

  const { data, error } = await query.order("updated_at", { ascending: false });
  if (error) {
    throw new CareerInterviewPersistenceError(
      `Failed to load Career Interview sessions: ${error.message}`,
      { cause: error }
    );
  }

  return (data ?? []).map(mapCareerInterviewSessionRow);
}

export async function getCareerInterviewSession(
  id: string,
  deps: CareerInterviewDeps = {}
): Promise<CareerInterviewSessionDetail> {
  const trimmedId = id.trim();
  if (!trimmedId) {
    throw new CareerInterviewNotFoundError();
  }

  const supabase = await resolveCareerInterviewSupabase(deps);
  const user = await requireCareerInterviewUser(supabase);

  const { data, error } = await supabase
    .from("career_interview_sessions")
    .select("*")
    .eq("id", trimmedId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (error) {
    throw new CareerInterviewPersistenceError(
      `Failed to load Career Interview session: ${error.message}`,
      { cause: error }
    );
  }
  if (!data) {
    throw new CareerInterviewNotFoundError();
  }

  const session = mapCareerInterviewSessionRow(data);
  const draftMemories = await loadDraftMemoriesForSession(
    supabase,
    user.id,
    session.draftMemoryIds
  );

  return { session, draftMemories };
}

async function requireCareerInterviewByok(
  supabase: CareerInterviewSupabaseClient,
  userId: string,
  requestedProvider?: unknown,
  requestedModel?: unknown
) {
  try {
    return await resolveAuthorizedByokProvider({
      supabase: supabase as unknown as ByokSupabaseClient,
      userId,
      requestedProvider,
      requestedModel,
      missingAccountMessage:
        "No AI Connection configured on your account. Paste a Google Gemini, Anthropic, or OpenAI API key in AI Connection settings to run a Career Interview.",
      missingProviderMessage: (p) =>
        `No AI Connection configured for ${p}. Connect ${p} first.`,
    });
  } catch (error) {
    if (error instanceof ByokValidationError) {
      throw new CareerInterviewValidationError(error.message);
    }
    if (error instanceof ByokNotConfiguredError) {
      throw new CareerInterviewByokError(error.message);
    }
    if (
      error instanceof EncryptionConfigError ||
      error instanceof ByokPersistenceError
    ) {
      throw new CareerInterviewPersistenceError(error.message, { cause: error });
    }
    throw new CareerInterviewPersistenceError(
      "Unable to load encrypted AI Connection credentials.",
      { cause: error }
    );
  }
}

export async function createCareerInterviewSession(
  input: CreateCareerInterviewSessionInput,
  deps: CareerInterviewDeps = {}
): Promise<CareerInterviewSessionDetail> {
  const supabase = await resolveCareerInterviewSupabase(deps);
  const user = await requireCareerInterviewUser(supabase);
  await requireCareerInterviewByok(supabase, user.id);

  const baseProfileId = readOptionalShortString(
    input.baseProfileId,
    "baseProfileId",
    160
  );
  const jobPostingId = readOptionalShortString(
    input.jobPostingId,
    "jobPostingId",
    160
  );

  let mode: CareerInterviewMode;
  if (input.mode === undefined || input.mode === null || input.mode === "") {
    mode = jobPostingId ? "job_contextual" : "standalone";
  } else if (input.mode === "standalone" || input.mode === "job_contextual") {
    mode = input.mode;
  } else {
    throw new CareerInterviewValidationError(
      'mode must be "standalone" or "job_contextual".'
    );
  }

  let focusKind: CareerInterviewFocusKind = "experience_story";
  if (
    input.focusKind !== undefined &&
    input.focusKind !== null &&
    input.focusKind !== ""
  ) {
    if (!isCareerInterviewFocusKind(input.focusKind)) {
      throw new CareerInterviewValidationError(
        'focusKind must be "experience_story" or "reusable_answer".'
      );
    }
    focusKind = input.focusKind;
  }

  let targetRoleOrProject = readOptionalShortString(
    input.targetRoleOrProject,
    "targetRoleOrProject",
    220
  );
  const linkedCompany = readOptionalShortString(
    input.linkedCompany,
    "linkedCompany",
    160
  );
  const linkedRole = readOptionalShortString(input.linkedRole, "linkedRole", 160);
  let jobTitle = readOptionalShortString(input.jobTitle, "jobTitle", 200);
  let jobCompany = readOptionalShortString(input.jobCompany, "jobCompany", 160);
  let missingKeywords = readOptionalStringList(
    input.missingKeywords,
    "missingKeywords",
    20,
    80
  );
  let unquantifiedBullets = readOptionalStringList(
    input.unquantifiedBullets,
    "unquantifiedBullets",
    8,
    300
  );

  // If jobPostingId is provided, verify it exists and hydrate Job Posting details
  if (jobPostingId) {
    const { data: jobRow, error: jobError } = await supabase
      .from("job_postings")
      .select("id, title, company, required_skills")
      .eq("id", jobPostingId)
      .maybeSingle();

    if (jobError) {
      throw new CareerInterviewPersistenceError(
        `Failed to look up Job Posting: ${jobError.message}`,
        { cause: jobError }
      );
    }
    if (!jobRow) {
      throw new CareerInterviewNotFoundError("Target Job Posting not found.");
    }
    jobTitle = jobTitle ?? jobRow.title;
    jobCompany = jobCompany ?? jobRow.company;
    if (missingKeywords.length === 0 && Array.isArray(jobRow.required_skills)) {
      missingKeywords = jobRow.required_skills.slice(0, 8);
    }
  }

  // Enrich job-contextual sessions with unquantified bullets from Active Resume if none supplied,
  // and always load autofill_learned Career Memories so Burble probes deeper into application answers.
  const [activeResumeForJob, autofillLearnedMemories] = await Promise.all([
    mode === "job_contextual" && unquantifiedBullets.length === 0
      ? loadActiveResumeStructured(supabase, user.id, baseProfileId)
      : Promise.resolve(null),
    loadAutofillLearnedMemories(supabase, user.id),
  ]);
  if (activeResumeForJob) {
    unquantifiedBullets = detectUnquantifiedBullets(
      activeResumeForJob.structured,
      5
    );
  }

  if (!targetRoleOrProject) {
    if (mode === "job_contextual" && (jobTitle || jobCompany)) {
      targetRoleOrProject = [jobTitle, jobCompany].filter(Boolean).join(" — ");
    } else if (linkedRole || linkedCompany) {
      targetRoleOrProject = [linkedRole, linkedCompany].filter(Boolean).join(" — ");
    } else {
      targetRoleOrProject =
        focusKind === "reusable_answer"
          ? "Common Application Prompt"
          : "Career Project Deep Dive";
    }
  }

  const openingMessage = buildOpeningInterviewMessage({
    mode,
    focusKind,
    targetRoleOrProject,
    linkedCompany,
    linkedRole,
    jobTitle,
    jobCompany,
    missingKeywords,
    unquantifiedBullets,
    autofillLearnedMemories,
  });

  const initialTokenUsage: CareerInterviewTokenUsage = {
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    turns: 0,
    lastProvider: null,
    lastModel: null,
  };

  const sessionContext: CareerInterviewSessionContext = {
    mode,
    focusKind,
    baseProfileId,
    linkedCompany,
    linkedRole,
    jobTitle,
    jobCompany,
    missingKeywords,
    unquantifiedBullets,
    autofillLearnedCount: autofillLearnedMemories.length,
    currentPhase: "scope",
  };

  const insertPayload: TableInsert<"career_interview_sessions"> = {
    user_id: user.id,
    job_posting_id: jobPostingId,
    target_role_or_project: targetRoleOrProject,
    status: "active",
    messages_json: [openingMessage] as unknown as Json,
    draft_memory_ids: [],
    token_usage_json: serializeTokenUsageAndContext(
      initialTokenUsage,
      sessionContext
    ),
  };

  const { result, userUpsertError } = await runWithMissingUserRowFallback(
    supabase,
    user,
    () =>
      supabase
        .from("career_interview_sessions")
        .insert(insertPayload)
        .select("*")
        .single()
  );

  if (userUpsertError) {
    throw new CareerInterviewPersistenceError(
      `Failed to prepare user record: ${userUpsertError.message}`,
      { cause: userUpsertError }
    );
  }
  if (result.error || !result.data) {
    throw new CareerInterviewPersistenceError(
      `Failed to create Career Interview session: ${result.error?.message ?? "Unknown error"}`,
      { cause: result.error }
    );
  }

  return {
    session: mapCareerInterviewSessionRow(result.data),
    draftMemories: [],
  };
}

export async function updateCareerInterviewSession(
  id: string,
  patch: UpdateCareerInterviewSessionInput,
  deps: CareerInterviewDeps = {}
): Promise<CareerInterviewSessionDetail> {
  const trimmedId = id.trim();
  if (!trimmedId) {
    throw new CareerInterviewNotFoundError();
  }

  const supabase = await resolveCareerInterviewSupabase(deps);
  const user = await requireCareerInterviewUser(supabase);

  const updatePayload: TableUpdate<"career_interview_sessions"> = {};

  if (patch.status !== undefined) {
    if (!isCareerInterviewSessionStatus(patch.status)) {
      throw new CareerInterviewValidationError(
        'status must be "active", "paused", or "completed".'
      );
    }
    updatePayload.status = patch.status;
  }

  if (patch.targetRoleOrProject !== undefined) {
    updatePayload.target_role_or_project = readOptionalShortString(
      patch.targetRoleOrProject,
      "targetRoleOrProject",
      220
    );
  }

  if (Object.keys(updatePayload).length === 0) {
    throw new CareerInterviewValidationError(
      "At least one updatable field (status or targetRoleOrProject) is required."
    );
  }

  const { data, error } = await supabase
    .from("career_interview_sessions")
    .update(updatePayload)
    .eq("id", trimmedId)
    .eq("user_id", user.id)
    .select("*")
    .maybeSingle();

  if (error) {
    throw new CareerInterviewPersistenceError(
      `Failed to update Career Interview session: ${error.message}`,
      { cause: error }
    );
  }
  if (!data) {
    throw new CareerInterviewNotFoundError();
  }

  const session = mapCareerInterviewSessionRow(data);
  const draftMemories = await loadDraftMemoriesForSession(
    supabase,
    user.id,
    session.draftMemoryIds
  );

  return { session, draftMemories };
}

export async function deleteCareerInterviewSession(
  id: string,
  deps: CareerInterviewDeps = {}
): Promise<{ deletedId: string }> {
  const trimmedId = id.trim();
  if (!trimmedId) {
    throw new CareerInterviewNotFoundError();
  }

  const supabase = await resolveCareerInterviewSupabase(deps);
  const user = await requireCareerInterviewUser(supabase);

  const { data, error } = await supabase
    .from("career_interview_sessions")
    .delete()
    .eq("id", trimmedId)
    .eq("user_id", user.id)
    .select("id");

  if (error) {
    throw new CareerInterviewPersistenceError(
      `Failed to delete Career Interview session: ${error.message}`,
      { cause: error }
    );
  }
  if (!data || data.length === 0) {
    throw new CareerInterviewNotFoundError();
  }

  return { deletedId: trimmedId };
}

async function loadAutofillLearnedMemories(
  supabase: CareerInterviewSupabaseClient,
  userId: string
): Promise<AutofillLearnedPromptEntry[]> {
  try {
    const { data, error } = await supabase
      .from("career_memories")
      .select("title, question_prompt, answer, linked_company, linked_role")
      .eq("user_id", userId)
      .eq("provenance", "autofill_learned")
      .order("updated_at", { ascending: false })
      .limit(8);

    if (error || !data) return [];
    return data
      .map((row) => ({
        title: row.title,
        questionPrompt: row.question_prompt,
        answer: row.answer,
        linkedCompany: row.linked_company,
        linkedRole: row.linked_role,
      }))
      .filter((entry) => Boolean(entry.answer?.trim() || entry.title?.trim()));
  } catch {
    return [];
  }
}

export async function executeCareerInterviewTurn(
  id: string,
  input: ExecuteCareerInterviewTurnInput,
  deps: CareerInterviewDeps = {},
  streamCallbacks?: {
    onToken?: (delta: string) => void;
  }
): Promise<ExecuteCareerInterviewTurnResult> {
  const trimmedId = id.trim();
  if (!trimmedId) {
    throw new CareerInterviewNotFoundError();
  }

  const userMessageText =
    typeof input.message === "string" ? input.message.trim() : "";
  if (!userMessageText) {
    throw new CareerInterviewValidationError(
      "message is required and cannot be empty."
    );
  }
  if (userMessageText.length > 6000) {
    throw new CareerInterviewValidationError(
      "message must be at most 6000 characters."
    );
  }

  const supabase = await resolveCareerInterviewSupabase(deps);
  const user = await requireCareerInterviewUser(supabase);

  // Load session and enforce ownership
  const { data: sessionRow, error: sessionError } = await supabase
    .from("career_interview_sessions")
    .select("*")
    .eq("id", trimmedId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (sessionError) {
    throw new CareerInterviewPersistenceError(
      `Failed to load Career Interview session: ${sessionError.message}`,
      { cause: sessionError }
    );
  }
  if (!sessionRow) {
    throw new CareerInterviewNotFoundError();
  }

  const session = mapCareerInterviewSessionRow(sessionRow);
  if (session.status === "completed") {
    throw new CareerInterviewStateError(
      "This Career Interview session is already completed. Reopen it or start a new session."
    );
  }

  // Validate optional provider/model overrides & decrypt server-side AI Connection credentials (ADR-0003)
  const resolvedByok = await requireCareerInterviewByok(
    supabase,
    user.id,
    input.provider,
    input.model
  );

  const { provider, model, apiKey, baseUrl } = resolvedByok;

  // Load grounding context (Active Resume + existing Career Memory titles + autofill_learned entries)
  const [activeResume, existingMemoriesRes, autofillLearnedMemories] =
    await Promise.all([
      loadActiveResumeStructured(
        supabase,
        user.id,
        session.sessionContext.baseProfileId
      ),
      supabase
        .from("career_memories")
        .select("title, question_prompt")
        .eq("user_id", user.id)
        .order("updated_at", { ascending: false })
        .limit(15),
      loadAutofillLearnedMemories(supabase, user.id),
    ]);

  const existingMemoryTitles = (existingMemoriesRes.data ?? [])
    .map((m) => m.title || m.question_prompt || "")
    .filter(Boolean);

  const systemPrompt = buildCareerInterviewSystemPrompt({
    mode: session.mode,
    focusKind: session.sessionContext.focusKind,
    currentPhase: session.currentPhase,
    targetRoleOrProject: session.targetRoleOrProject,
    linkedCompany: session.sessionContext.linkedCompany,
    linkedRole: session.sessionContext.linkedRole,
    jobTitle: session.sessionContext.jobTitle,
    jobCompany: session.sessionContext.jobCompany,
    missingKeywords: session.sessionContext.missingKeywords,
    unquantifiedBullets: session.sessionContext.unquantifiedBullets,
    activeResumeSummary: summarizeActiveResumeForPrompt(activeResume.structured),
    existingMemoryTitles,
    autofillLearnedMemories,
  });

  const userMessage: CareerInterviewMessage = {
    id: makeInterviewMessageId("usr"),
    role: "user",
    content: userMessageText,
    phase: session.currentPhase,
    createdAt: new Date().toISOString(),
  };

  // Build bounded transcript window (last 16 messages) for provider call
  const transcriptForLlm: LLMMessage[] = [...session.messages, userMessage]
    .slice(-16)
    .map((m) => ({
      role: m.role,
      content: m.content,
    }));

  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? LLM_REQUEST_TIMEOUT_MS;

  let rawBuffer = "";
  let emittedText = "";

  let providerResult;
  try {
    const signal = AbortSignal.timeout(timeoutMs);
    providerResult = await streamProviderCompletion({
      provider,
      apiKey,
      model,
      baseUrl,
      messages: transcriptForLlm,
      systemPrompt,
      temperature: 0.3,
      maxTokens: 2048,
      fastNonReasoning: !input.model,
      fetchImpl,
      signal,
      onToken: streamCallbacks?.onToken
        ? (delta) => {
            rawBuffer += delta;
            const extracted = extractStreamingAssistantMessageText(rawBuffer);
            if (extracted.length > emittedText.length) {
              const nextChunk = extracted.slice(emittedText.length);
              emittedText = extracted;
              streamCallbacks.onToken?.(nextChunk);
            }
          }
        : undefined,
    });
  } catch (error) {
    if (isTimeoutError(error)) {
      throw new CareerInterviewProviderError(
        `LLM provider request timed out after ${Math.round(timeoutMs / 1000)} seconds. Please try again.`,
        504
      );
    }
    throw new CareerInterviewProviderError(
      "Failed to communicate with the selected LLM provider.",
      502
    );
  }

  if (!providerResult.ok || !providerResult.payload) {
    throw new CareerInterviewProviderError(
      providerResult.error || `LLM provider error (${providerResult.status})`,
      providerResult.status >= 400 ? providerResult.status : 502
    );
  }

  const parsedTurn = parseCareerInterviewTurnResponse(
    providerResult.payload.content,
    session.currentPhase,
    {
      linkedCompany: session.sessionContext.linkedCompany,
      linkedRole: session.sessionContext.linkedRole,
    }
  );

  // Persist any extracted memories in a single batched DB insert, strictly as
  // status="draft" and provenance="career_interview" (ADR-0006)
  let newlyExtractedMemories: CareerMemoryRecord[] = [];
  if (parsedTurn.extractedMemories.length > 0) {
    const insertPayloads: TableInsert<"career_memories">[] =
      parsedTurn.extractedMemories.map((extracted) => ({
        user_id: user.id,
        kind: extracted.kind,
        title: extracted.title,
        linked_company: extracted.linkedCompany,
        linked_role: extracted.linkedRole,
        context: extracted.context,
        actions_and_decisions: extracted.actionsAndDecisions,
        question_prompt: extracted.questionPrompt,
        answer: extracted.answer,
        verified_metrics: extracted.verifiedMetrics as unknown as Json,
        skills: extracted.skills,
        provenance: "career_interview",
        status: "draft",
      }));

    const { data: createdMemRows, error: memError } = await supabase
      .from("career_memories")
      .insert(insertPayloads)
      .select("*");

    if (memError || !createdMemRows) {
      throw new CareerInterviewPersistenceError(
        `Failed to save extracted Draft Career Memory: ${memError?.message ?? "Unknown error"}`,
        { cause: memError }
      );
    }
    newlyExtractedMemories = createdMemRows.map(mapCareerMemoryRow);
  }

  const newMemoryIds = newlyExtractedMemories.map((m) => m.id);
  const assistantMessage: CareerInterviewMessage = {
    id: makeInterviewMessageId("asst"),
    role: "assistant",
    content: parsedTurn.assistantMessage,
    phase: parsedTurn.phase,
    recommendedAnswer: parsedTurn.recommendedAnswer,
    options: parsedTurn.options,
    ...(newMemoryIds.length > 0 ? { emittedMemoryIds: newMemoryIds } : {}),
    createdAt: new Date().toISOString(),
  };

  const effectiveModel = providerResult.payload.model || model;
  const turnPromptTokens = providerResult.payload.usage?.promptTokens ?? 0;
  const turnCompletionTokens =
    providerResult.payload.usage?.completionTokens ?? 0;
  const turnTotalTokens =
    providerResult.payload.usage?.totalTokens ??
    turnPromptTokens + turnCompletionTokens;

  const updatedTokenUsage: CareerInterviewTokenUsage = {
    promptTokens: session.tokenUsage.promptTokens + turnPromptTokens,
    completionTokens: session.tokenUsage.completionTokens + turnCompletionTokens,
    totalTokens: session.tokenUsage.totalTokens + turnTotalTokens,
    turns: session.tokenUsage.turns + 1,
    lastProvider: provider,
    lastModel: effectiveModel,
  };

  const updatedContext: CareerInterviewSessionContext = {
    ...session.sessionContext,
    autofillLearnedCount: autofillLearnedMemories.length,
    currentPhase: parsedTurn.phase,
  };

  const nextMessages = [...session.messages, userMessage, assistantMessage];
  const nextDraftIds = Array.from(
    new Set([...session.draftMemoryIds, ...newMemoryIds])
  );

  const { data: updatedSessionRow, error: updateError } = await supabase
    .from("career_interview_sessions")
    .update({
      status: "active",
      messages_json: nextMessages as unknown as Json,
      draft_memory_ids: nextDraftIds,
      token_usage_json: serializeTokenUsageAndContext(
        updatedTokenUsage,
        updatedContext
      ),
    })
    .eq("id", session.id)
    .eq("user_id", user.id)
    .select("*")
    .maybeSingle();

  if (updateError || !updatedSessionRow) {
    throw new CareerInterviewPersistenceError(
      `Failed to persist Career Interview turn: ${updateError?.message ?? "Unknown error"}`,
      { cause: updateError }
    );
  }

  const updatedSession = mapCareerInterviewSessionRow(updatedSessionRow);
  const draftMemories = await loadDraftMemoriesForSession(
    supabase,
    user.id,
    updatedSession.draftMemoryIds
  );

  return {
    session: updatedSession,
    assistantMessage,
    newlyExtractedMemories,
    draftMemories,
    turnUsage: {
      promptTokens: turnPromptTokens,
      completionTokens: turnCompletionTokens,
      totalTokens: turnTotalTokens,
      provider,
      model: effectiveModel,
    },
  };
}
