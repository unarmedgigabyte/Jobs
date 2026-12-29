import type { Json, TableInsert, TableRow, TableUpdate } from "@/lib/db-types";
import { parseCvTextWithHeuristics } from "@/lib/cv-parser";
import {
  extractSyncedCareerSnapshot,
  serializeSyncedCareerSnapshot,
  normalizeStructuredResume,
  parseResumeTextToStructured,
  resolveStructuredResumeContent,
  serializeStructuredResumeToMarkdown,
  type StructuredResumeContent,
  type SyncedCareerSnapshot,
} from "@/lib/structured-resume";
import { createClient, getRequestAuthUser } from "@/lib/supabase/server";
import { runWithMissingUserRowFallback } from "@/lib/supabase/user-row-fallback";
import { runWithResumeProfileSchemaCacheFallback } from "@/lib/supabase/schema-cache-fallback";
import type { PdfStyleProfile } from "@/lib/pdf/style-dna";
import type { CloudResumeProfile } from "@/lib/types";

export const MAX_RESUME_PROFILES = 5;
export const DEFAULT_TARGET_ROLE = "Data & Tech Specialist";
export const RESUME_PROFILE_CAP_MESSAGE =
  "You already have the maximum of 5 Resume Profiles. Delete or edit an existing Resume Profile before creating a new one.";

export class ResumeProfileAuthError extends Error {
  constructor(message = "Authentication required to manage Resume Profiles.") {
    super(message);
    this.name = "ResumeProfileAuthError";
  }
}

export class ResumeProfileValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ResumeProfileValidationError";
  }
}

export class ResumeProfileNotFoundError extends Error {
  constructor(message = "Resume Profile not found.") {
    super(message);
    this.name = "ResumeProfileNotFoundError";
  }
}

export class ResumeProfileCapError extends Error {
  readonly code = "RESUME_PROFILE_LIMIT_REACHED";

  constructor(message = RESUME_PROFILE_CAP_MESSAGE) {
    super(message);
    this.name = "ResumeProfileCapError";
  }
}

export class ResumeProfilePersistenceError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ResumeProfilePersistenceError";
  }
}

export interface SupabaseErrorLike {
  code?: string;
  message: string;
  details?: string | null;
  hint?: string | null;
}

export interface SupabaseResultLike<T> {
  data: T | null;
  error: SupabaseErrorLike | null;
}

export interface ResumeProfilesQueryBuilder extends PromiseLike<SupabaseResultLike<TableRow<"resume_profiles">[]>> {
  eq(column: string, value: unknown): ResumeProfilesQueryBuilder;
  order(
    column: string,
    options?: { ascending?: boolean; nullsFirst?: boolean }
  ): ResumeProfilesQueryBuilder;
  limit(count: number): ResumeProfilesQueryBuilder;
  select(columns?: string): ResumeProfilesQueryBuilder;
  single(): PromiseLike<SupabaseResultLike<TableRow<"resume_profiles">>>;
  maybeSingle(): PromiseLike<SupabaseResultLike<TableRow<"resume_profiles">>>;
}

export interface ProfilesSyncQueryBuilder {
  eq(column: string, value: unknown): ProfilesSyncQueryBuilder;
  select(columns?: string): ProfilesSyncQueryBuilder;
  maybeSingle(): PromiseLike<SupabaseResultLike<TableRow<"profiles">>>;
  then: PromiseLike<SupabaseResultLike<unknown>>["then"];
}

export interface ResumeStorageBucket {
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
  ): Promise<{ data: unknown; error: { message: string } | null }>;
}

export interface ResumeProfilesSupabaseClient {
  auth: {
    getUser: () => Promise<{
      data: { user: { id: string; email?: string | null } | null };
      error: unknown;
    }>;
  };
  storage?: {
    from(bucket: string): ResumeStorageBucket;
  };
  from(table: "users"): {
    upsert(
      values: TableInsert<"users"> | TableInsert<"users">[],
      options?: { onConflict?: string }
    ): PromiseLike<SupabaseResultLike<unknown>>;
  };
  from(table: "profiles"): {
    select(columns?: string): ProfilesSyncQueryBuilder;
    insert(
      values: TableInsert<"profiles"> | TableInsert<"profiles">[]
    ): PromiseLike<SupabaseResultLike<unknown>>;
    update(values: TableUpdate<"profiles">): ProfilesSyncQueryBuilder;
  };
  // Keep `resume_profiles` as the final overload so ReturnType<ResumeProfilesSupabaseClient["from"]>
  // resolves to the resume_profiles query builder for callers such as dashboard-loader.ts.
  from(table: "resume_profiles"): {
    select(columns?: string): ResumeProfilesQueryBuilder;
    insert(
      values: TableInsert<"resume_profiles"> | TableInsert<"resume_profiles">[]
    ): {
      select(columns?: string): {
        single(): PromiseLike<SupabaseResultLike<TableRow<"resume_profiles">>>;
      };
    };
    update(values: TableUpdate<"resume_profiles">): ResumeProfilesQueryBuilder;
    delete(): ResumeProfilesQueryBuilder;
  };
}

export interface ResumeProfilesDeps {
  supabase?: ResumeProfilesSupabaseClient;
  user?: { id: string; email?: string | null };
}

export interface ResumeProfileListResult {
  profiles: CloudResumeProfile[];
  activeProfileId: string | null;
}

export interface ProfileSyncResult {
  resumeProfileId: string;
  syncedCareer: SyncedCareerSnapshot;
  headline: string | null;
}

export function mapRowToResumeProfile(
  row: Omit<
    TableRow<"resume_profiles">,
    | "original_file_path"
    | "original_file_mime"
    | "original_file_name"
    | "original_docx_path"
    | "style_profile"
    | "has_user_edits"
  > &
    Partial<
      Pick<
        TableRow<"resume_profiles">,
        | "original_file_path"
        | "original_file_mime"
        | "original_file_name"
        | "original_docx_path"
        | "style_profile"
        | "has_user_edits"
      >
    >
): CloudResumeProfile {
  const parsedSkills = Array.isArray(row.parsed_skills) ? row.parsed_skills : [];
  const structuredContent = resolveStructuredResumeContent({
    content: row.content,
    structuredContent: row.structured_content,
    parsedSkills,
  });
  return {
    id: row.id,
    name: row.name,
    targetRole: row.target_role,
    content: row.content,
    structuredContent,
    parsedSkills,
    isActive: Boolean(row.is_active),
    isMaster: Boolean(row.is_master),
    originalFilePath: row.original_file_path ?? null,
    originalFileMime: row.original_file_mime ?? null,
    originalFileName: row.original_file_name ?? null,
    originalDocxPath: row.original_docx_path ?? null,
    styleProfile: (row.style_profile as PdfStyleProfile | null) ?? null,
    hasUserEdits: Boolean(row.has_user_edits),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function resolveResumeProfilesSupabase(
  deps: ResumeProfilesDeps = {}
): Promise<ResumeProfilesSupabaseClient> {
  if (deps.supabase) return deps.supabase;
  return (await createClient()) as unknown as ResumeProfilesSupabaseClient;
}

export async function requireResumeProfilesUser(
  supabase: ResumeProfilesSupabaseClient,
  preResolvedUser?: { id: string; email?: string | null }
): Promise<{ id: string; email?: string | null }> {
  if (preResolvedUser) return preResolvedUser;
  const {
    data: { user },
    error,
  } = await getRequestAuthUser(supabase);
  if (error || !user) {
    throw new ResumeProfileAuthError();
  }
  return user;
}

export interface CreateResumeProfileInput {
  name: string;
  targetRole?: string;
  content?: string;
  structuredContent?: StructuredResumeContent;
  parsedSkills?: string[];
  isActive?: boolean;
  isMaster?: boolean;
  overrideProfileId?: string;
  syncToProfile?: boolean;
  originalFilePath?: string | null;
  originalFileMime?: string | null;
  originalFileName?: string | null;
  originalDocxPath?: string | null;
  styleProfile?: PdfStyleProfile | null;
  hasUserEdits?: boolean;
}

export const RESUME_ORIGINALS_BUCKET = "resume-originals";

export function isResumeProfileCapError(
  error: SupabaseErrorLike | null | undefined
): boolean {
  if (!error) return false;
  const msg = (error.message ?? "").toLowerCase();
  return (
    error.code === "23514" &&
    (msg.includes("more than 5 resume profiles") || msg.includes("resume_profile"))
  );
}

export function buildDefaultStructuredResume(
  name: string,
  targetRole: string
): StructuredResumeContent {
  const safeName = name.trim() || "Untitled Resume";
  const safeRole = targetRole.trim() || DEFAULT_TARGET_ROLE;
  return {
    contact: {
      fullName: safeName,
      email: "your.email@example.com",
      phone: "+52 00 0000 0000",
      location: "Mexico",
    },
    summary: `Brief 2-3 sentence summary highlighting your experience for ${safeRole} roles and measurable results.`,
    skills: ["SQL", "Python", "Analytics", "Cloud Tools"],
    experience: [
      {
        id: "exp-1",
        title: "Role Title",
        company: "Company Name",
        location: "City, Mexico",
        startDate: "2023",
        endDate: "Present",
        current: true,
        bullets: [`Delivered measurable impact aligned with ${safeRole}.`],
      },
    ],
    education: [
      {
        id: "edu-1",
        school: "University Name",
        degree: "Degree",
        field: "",
        startDate: "",
        endDate: "Year",
      },
    ],
    projects: [],
    certifications: [],
  };
}

export function buildDefaultResumeContent(
  name: string,
  targetRole: string
): string {
  return serializeStructuredResumeToMarkdown(
    buildDefaultStructuredResume(name, targetRole)
  );
}

function sanitizeSkillsList(skills: string[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of skills) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      normalized.push(trimmed);
    }
  }
  return normalized;
}

function resolveParsedSkills(
  content: string,
  explicitSkills?: string[],
  structuredSkills?: string[]
): string[] {
  if (Array.isArray(explicitSkills)) {
    return sanitizeSkillsList(explicitSkills);
  }
  const combined: string[] = [];
  if (Array.isArray(structuredSkills)) {
    combined.push(...structuredSkills);
  }
  if (content.trim()) {
    combined.push(...parseCvTextWithHeuristics(content).skills);
  }
  return sanitizeSkillsList(combined);
}

function resolveContentAndStructuredPair(input: {
  name: string;
  targetRole: string;
  content?: string;
  structuredContent?: StructuredResumeContent;
  parsedSkills?: string[];
}): {
  content: string;
  structuredContent: StructuredResumeContent;
  parsedSkills: string[];
} {
  const normalizedStructured = normalizeStructuredResume(input.structuredContent);

  if (normalizedStructured) {
    const content =
      typeof input.content === "string" && input.content.trim().length > 0
        ? input.content
        : serializeStructuredResumeToMarkdown(normalizedStructured);
    const parsedSkills = resolveParsedSkills(
      content,
      input.parsedSkills,
      normalizedStructured.skills
    );
    return {
      content,
      structuredContent: normalizedStructured,
      parsedSkills,
    };
  }

  if (typeof input.content === "string") {
    const parsedStructured = parseResumeTextToStructured(input.content);
    const parsedSkills = resolveParsedSkills(
      input.content,
      input.parsedSkills,
      parsedStructured.skills
    );
    return {
      content: input.content,
      structuredContent: parsedStructured,
      parsedSkills,
    };
  }

  const defaultStructured = buildDefaultStructuredResume(input.name, input.targetRole);
  const defaultContent = serializeStructuredResumeToMarkdown(defaultStructured);
  const parsedSkills = resolveParsedSkills(
    defaultContent,
    input.parsedSkills,
    defaultStructured.skills
  );
  return {
    content: defaultContent,
    structuredContent: defaultStructured,
    parsedSkills,
  };
}

export async function listResumeProfiles(
  deps: ResumeProfilesDeps = {}
): Promise<ResumeProfileListResult> {
  const supabase = await resolveResumeProfilesSupabase(deps);
  const user = await requireResumeProfilesUser(supabase, deps.user);

  const { data, error } = await supabase
    .from("resume_profiles")
    .select("*")
    .eq("user_id", user.id)
    .order("is_active", { ascending: false })
    .order("updated_at", { ascending: false })
    .order("created_at", { ascending: false });

  if (error) {
    throw new ResumeProfilePersistenceError(
      `Failed to load Resume Profiles: ${error.message}`,
      { cause: error }
    );
  }

  const profiles = (data ?? []).map(mapRowToResumeProfile);
  const active = profiles.find((profile) => profile.isActive) ?? profiles[0] ?? null;

  return {
    profiles,
    activeProfileId: active ? active.id : null,
  };
}

export async function createResumeProfileRecord(
  input: CreateResumeProfileInput,
  deps: ResumeProfilesDeps = {}
): Promise<CloudResumeProfile> {
  const supabase = await resolveResumeProfilesSupabase(deps);
  const user = await requireResumeProfilesUser(supabase, deps.user);

  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name) {
    throw new ResumeProfileValidationError("Resume Profile name is required.");
  }
  if (name.length > 120) {
    throw new ResumeProfileValidationError(
      "Resume Profile name must be 120 characters or fewer."
    );
  }

  const targetRole =
    typeof input.targetRole === "string" && input.targetRole.trim()
      ? input.targetRole.trim()
      : DEFAULT_TARGET_ROLE;

  const { content, structuredContent, parsedSkills } = resolveContentAndStructuredPair({
    name,
    targetRole,
    content: input.content,
    structuredContent: input.structuredContent,
    parsedSkills: input.parsedSkills,
  });

  // Check whether the user already has an Active Resume so their first profile is always Active.
  const { data: activeRows, error: activeCheckError } = await supabase
    .from("resume_profiles")
    .select("id")
    .eq("user_id", user.id)
    .eq("is_active", true)
    .limit(1);

  if (activeCheckError) {
    throw new ResumeProfilePersistenceError(
      `Failed to check Active Resume state: ${activeCheckError.message}`,
      { cause: activeCheckError }
    );
  }

  const hasActive = (activeRows?.length ?? 0) > 0;
  const shouldActivate = hasActive ? Boolean(input.isActive) : true;

  const insertPayload: TableInsert<"resume_profiles"> = {
    user_id: user.id,
    name,
    target_role: targetRole,
    content,
    structured_content: structuredContent as unknown as Json,
    parsed_skills: parsedSkills,
    is_active: shouldActivate,
    is_master: input.isMaster ?? !hasActive,
    original_file_path: input.originalFilePath ?? null,
    original_file_mime: input.originalFileMime ?? null,
    original_file_name: input.originalFileName ?? null,
    original_docx_path: input.originalDocxPath ?? null,
    style_profile: (input.styleProfile ?? null) as unknown as Json | null,
    has_user_edits: input.hasUserEdits ?? false,
  };

  const {
    result: { data, error },
    userUpsertError,
  } = await runWithMissingUserRowFallback(supabase, user, () =>
    runWithResumeProfileSchemaCacheFallback({
      payload: insertPayload,
      write: (payload) =>
        supabase
          .from("resume_profiles")
          .insert(payload)
          .select("*")
          .single(),
    })
  );

  if (userUpsertError) {
    throw new ResumeProfilePersistenceError(
      `Failed to synchronize user account: ${userUpsertError.message}`,
      { cause: userUpsertError }
    );
  }

  if (error) {
    if (isResumeProfileCapError(error)) {
      throw new ResumeProfileCapError();
    }
    throw new ResumeProfilePersistenceError(
      `Failed to create Resume Profile: ${error.message}`,
      { cause: error }
    );
  }

  if (!data) {
    throw new ResumeProfilePersistenceError(
      "Resume Profile creation returned no data."
    );
  }

  return mapRowToResumeProfile(data);
}

/**
 * Atomically replaces an existing Resume Profile slot owned by the authenticated user.
 * Unblocks saving a tailored Resume Profile when all 5 slots are already occupied (ADR-0005).
 */
export async function overrideResumeProfileRecord(
  overrideId: string,
  input: Omit<CreateResumeProfileInput, "overrideProfileId">,
  deps: ResumeProfilesDeps = {}
): Promise<CloudResumeProfile> {
  const supabase = await resolveResumeProfilesSupabase(deps);
  const user = await requireResumeProfilesUser(supabase, deps.user);

  const trimmedId = overrideId.trim();
  if (!trimmedId) {
    throw new ResumeProfileValidationError("Target Resume Profile id to override is required.");
  }

  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name) {
    throw new ResumeProfileValidationError("Resume Profile name is required.");
  }
  if (name.length > 120) {
    throw new ResumeProfileValidationError(
      "Resume Profile name must be 120 characters or fewer."
    );
  }

  const targetRole =
    typeof input.targetRole === "string" && input.targetRole.trim()
      ? input.targetRole.trim()
      : DEFAULT_TARGET_ROLE;

  const { content, structuredContent, parsedSkills } = resolveContentAndStructuredPair({
    name,
    targetRole,
    content: input.content,
    structuredContent: input.structuredContent,
    parsedSkills: input.parsedSkills,
  });

  const patch: TableUpdate<"resume_profiles"> = {
    name,
    target_role: targetRole,
    content,
    structured_content: structuredContent as unknown as Json,
    parsed_skills: parsedSkills,
    original_file_path: input.originalFilePath ?? null,
    original_file_mime: input.originalFileMime ?? null,
    original_file_name: input.originalFileName ?? null,
    original_docx_path: input.originalDocxPath ?? null,
    style_profile: (input.styleProfile ?? null) as unknown as Json | null,
    has_user_edits: input.hasUserEdits ?? false,
  };

  if (input.isActive === true) {
    patch.is_active = true;
  }
  if (input.isMaster !== undefined) {
    patch.is_master = Boolean(input.isMaster);
  }

  if (input.styleProfile !== undefined) {
    patch.style_profile = input.styleProfile as unknown as Json | null;
  }

  const isContentOrMetadataEdit =
    input.name !== undefined ||
    input.targetRole !== undefined ||
    input.content !== undefined ||
    input.structuredContent !== undefined ||
    input.parsedSkills !== undefined;

  if (input.hasUserEdits !== undefined) {
    patch.has_user_edits = Boolean(input.hasUserEdits);
  } else if (isContentOrMetadataEdit) {
    patch.has_user_edits = true;
  }

  const { data, error } = await runWithResumeProfileSchemaCacheFallback({
    payload: patch,
    write: (payload) =>
      supabase
        .from("resume_profiles")
        .update(payload)
        .eq("id", trimmedId)
        .eq("user_id", user.id)
        .select("*")
        .maybeSingle(),
    onAllColumnsStripped: () =>
      supabase
        .from("resume_profiles")
        .select("*")
        .eq("id", trimmedId)
        .eq("user_id", user.id)
        .maybeSingle(),
  });

  if (error) {
    throw new ResumeProfilePersistenceError(
      `Failed to override Resume Profile slot: ${error.message}`,
      { cause: error }
    );
  }

  if (!data) {
    throw new ResumeProfileNotFoundError();
  }

  return mapRowToResumeProfile(data);
}

export interface UpdateResumeProfileInput {
  name?: string;
  targetRole?: string;
  content?: string;
  structuredContent?: StructuredResumeContent;
  parsedSkills?: string[];
  isActive?: boolean;
  isMaster?: boolean;
  syncToProfile?: boolean;
  styleProfile?: PdfStyleProfile | null;
  hasUserEdits?: boolean;
}

export async function getResumeProfileRecord(
  id: string,
  deps: ResumeProfilesDeps = {}
): Promise<CloudResumeProfile> {
  const supabase = await resolveResumeProfilesSupabase(deps);
  const user = await requireResumeProfilesUser(supabase, deps.user);

  const trimmedId = id.trim();
  if (!trimmedId) {
    throw new ResumeProfileValidationError("Resume Profile id is required.");
  }

  const { data, error } = await supabase
    .from("resume_profiles")
    .select("*")
    .eq("id", trimmedId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (error) {
    throw new ResumeProfilePersistenceError(
      `Failed to load Resume Profile: ${error.message}`,
      { cause: error }
    );
  }

  if (!data) {
    throw new ResumeProfileNotFoundError();
  }

  return mapRowToResumeProfile(data);
}

export async function updateResumeProfileRecord(
  id: string,
  input: UpdateResumeProfileInput,
  deps: ResumeProfilesDeps = {}
): Promise<CloudResumeProfile> {
  const supabase = await resolveResumeProfilesSupabase(deps);
  const user = await requireResumeProfilesUser(supabase, deps.user);

  const trimmedId = id.trim();
  if (!trimmedId) {
    throw new ResumeProfileValidationError("Resume Profile id is required.");
  }

  if (input.isActive === false) {
    throw new ResumeProfileValidationError(
      "Exactly one Resume Profile must remain your Active Resume. Activate another Resume Profile instead."
    );
  }

  const patch: TableUpdate<"resume_profiles"> = {};

  if (input.name !== undefined) {
    const trimmedName = input.name.trim();
    if (!trimmedName) {
      throw new ResumeProfileValidationError("Resume Profile name cannot be empty.");
    }
    if (trimmedName.length > 120) {
      throw new ResumeProfileValidationError(
        "Resume Profile name must be 120 characters or fewer."
      );
    }
    patch.name = trimmedName;
  }

  if (input.targetRole !== undefined) {
    const trimmedRole = input.targetRole.trim();
    patch.target_role = trimmedRole || DEFAULT_TARGET_ROLE;
  }

  const normalizedStructured =
    input.structuredContent !== undefined
      ? normalizeStructuredResume(input.structuredContent)
      : null;
  if (input.structuredContent !== undefined && !normalizedStructured) {
    throw new ResumeProfileValidationError("Invalid structuredContent payload.");
  }

  if (normalizedStructured) {
    const derivedContent =
      input.content !== undefined && input.content.trim().length > 0
        ? input.content
        : serializeStructuredResumeToMarkdown(normalizedStructured);
    patch.structured_content = normalizedStructured as unknown as Json;
    patch.content = derivedContent;
    if (input.parsedSkills === undefined) {
      patch.parsed_skills = resolveParsedSkills(
        derivedContent,
        undefined,
        normalizedStructured.skills
      );
    }
  } else if (input.content !== undefined) {
    patch.content = input.content;
    const derivedStructured = parseResumeTextToStructured(input.content);
    patch.structured_content = derivedStructured as unknown as Json;
    if (input.parsedSkills === undefined) {
      patch.parsed_skills = resolveParsedSkills(
        input.content,
        undefined,
        derivedStructured.skills
      );
    }
  }

  if (input.parsedSkills !== undefined) {
    patch.parsed_skills = sanitizeSkillsList(input.parsedSkills);
  }

  if (input.isActive === true) {
    patch.is_active = true;
  }

  if (input.isMaster !== undefined) {
    patch.is_master = Boolean(input.isMaster);
  }

  if (input.styleProfile !== undefined) {
    patch.style_profile = input.styleProfile as unknown as Json | null;
  }

  const isContentOrMetadataEdit =
    input.name !== undefined ||
    input.targetRole !== undefined ||
    input.content !== undefined ||
    input.structuredContent !== undefined ||
    input.parsedSkills !== undefined;

  if (input.hasUserEdits !== undefined) {
    patch.has_user_edits = Boolean(input.hasUserEdits);
  } else if (isContentOrMetadataEdit) {
    patch.has_user_edits = true;
  }

  if (Object.keys(patch).length === 0) {
    throw new ResumeProfileValidationError(
      "Provide at least one field to update on the Resume Profile."
    );
  }

  const { data, error } = await runWithResumeProfileSchemaCacheFallback({
    payload: patch,
    write: (payload) =>
      supabase
        .from("resume_profiles")
        .update(payload)
        .eq("id", trimmedId)
        .eq("user_id", user.id)
        .select("*")
        .maybeSingle(),
    onAllColumnsStripped: () =>
      supabase
        .from("resume_profiles")
        .select("*")
        .eq("id", trimmedId)
        .eq("user_id", user.id)
        .maybeSingle(),
  });

  if (error) {
    throw new ResumeProfilePersistenceError(
      `Failed to update Resume Profile: ${error.message}`,
      { cause: error }
    );
  }

  if (!data) {
    throw new ResumeProfileNotFoundError();
  }

  const updated = mapRowToResumeProfile(data);
  const contentUpdated =
    input.structuredContent !== undefined || input.content !== undefined;

  if (updated.isActive && contentUpdated) {
    await syncCareerSnapshotToCandidateProfile(updated, supabase, user);
  }

  return updated;
}

async function syncCareerSnapshotToCandidateProfile(
  resume: CloudResumeProfile,
  supabase: ResumeProfilesSupabaseClient,
  user: { id: string; email?: string | null }
): Promise<ProfileSyncResult> {
  const syncedCareer = extractSyncedCareerSnapshot(
    resolveStructuredResumeContent(resume),
    resume.targetRole
  );
  const syncedHeadline = syncedCareer.headline || null;

  const { data: existingProfile, error: lookupError } = await supabase
    .from("profiles")
    .select("id, headline")
    .eq("user_id", user.id)
    .maybeSingle();

  if (lookupError) {
    throw new ResumeProfilePersistenceError(
      `Failed to read Candidate Profile for sync: ${lookupError.message}`,
      { cause: lookupError }
    );
  }

  if (existingProfile) {
    const updatePatch: TableUpdate<"profiles"> = {
      synced_resume_id: resume.id,
      synced_career_json: serializeSyncedCareerSnapshot(syncedCareer),
    };
    if (syncedHeadline) {
      updatePatch.headline = syncedHeadline;
    }

    const { error: updateError } = await supabase
      .from("profiles")
      .update(updatePatch)
      .eq("user_id", user.id);

    if (updateError) {
      throw new ResumeProfilePersistenceError(
        `Failed to sync Resume Profile to Candidate Profile: ${updateError.message}`,
        { cause: updateError }
      );
    }

    return {
      resumeProfileId: resume.id,
      syncedCareer,
      headline: syncedHeadline ?? existingProfile.headline ?? null,
    };
  }

  const {
    result: { error: insertError },
    userUpsertError,
  } = await runWithMissingUserRowFallback(supabase, user, () =>
    supabase.from("profiles").insert({
      user_id: user.id,
      headline: syncedHeadline,
      synced_resume_id: resume.id,
      synced_career_json: serializeSyncedCareerSnapshot(syncedCareer),
    })
  );

  if (userUpsertError) {
    throw new ResumeProfilePersistenceError(
      `Failed to synchronize user account: ${userUpsertError.message}`,
      { cause: userUpsertError }
    );
  }

  if (insertError) {
    throw new ResumeProfilePersistenceError(
      `Failed to initialize Candidate Profile during sync: ${insertError.message}`,
      { cause: insertError }
    );
  }

  return {
    resumeProfileId: resume.id,
    syncedCareer,
    headline: syncedHeadline,
  };
}

/**
 * Syncs ONLY structured career fields (headline/summary, skills, work experience, education,
 * projects, certifications) and `synced_resume_id` from a Resume Profile into `profiles` (ADR-0005).
 * Never touches encrypted phone/address PII, location, Citizenship, Apply Scope,
 * employment types, or isolated `eeo_responses`.
 */
export async function syncResumeProfileToCandidateProfile(
  resumeProfileId: string,
  deps: ResumeProfilesDeps = {}
): Promise<ProfileSyncResult> {
  const supabase = await resolveResumeProfilesSupabase(deps);
  const user = await requireResumeProfilesUser(supabase, deps.user);
  const resume = await getResumeProfileRecord(resumeProfileId, { supabase, user });

  return syncCareerSnapshotToCandidateProfile(resume, supabase, user);
}

export async function duplicateResumeProfileRecord(
  sourceId: string,
  options: { name?: string; isActive?: boolean } = {},
  deps: ResumeProfilesDeps = {}
): Promise<CloudResumeProfile> {
  const supabase = await resolveResumeProfilesSupabase(deps);
  const source = await getResumeProfileRecord(sourceId, { supabase });

  const baseName = options.name?.trim() || `${source.name} (Copy)`;
  const truncatedName = baseName.slice(0, 120);

  return createResumeProfileRecord(
    {
      name: truncatedName,
      targetRole: source.targetRole,
      content: source.content,
      structuredContent: source.structuredContent,
      parsedSkills: source.parsedSkills,
      isActive: options.isActive ?? false,
      isMaster: false,
    },
    { supabase }
  );
}

export async function setActiveResumeProfileRecord(
  id: string,
  deps: ResumeProfilesDeps = {}
): Promise<CloudResumeProfile> {
  return updateResumeProfileRecord(id, { isActive: true }, deps);
}

export interface DeleteResumeProfileResult {
  deletedId: string;
  profiles: CloudResumeProfile[];
  activeProfileId: string | null;
}

export async function deleteResumeProfileRecord(
  id: string,
  deps: ResumeProfilesDeps = {}
): Promise<DeleteResumeProfileResult> {
  const supabase = await resolveResumeProfilesSupabase(deps);
  const user = await requireResumeProfilesUser(supabase);

  const trimmedId = id.trim();
  if (!trimmedId) {
    throw new ResumeProfileValidationError("Resume Profile id is required.");
  }

  const { data: deletedRow, error: deleteError } = await supabase
    .from("resume_profiles")
    .delete()
    .eq("id", trimmedId)
    .eq("user_id", user.id)
    .select("*")
    .maybeSingle();

  if (deleteError) {
    throw new ResumeProfilePersistenceError(
      `Failed to delete Resume Profile: ${deleteError.message}`,
      { cause: deleteError }
    );
  }

  if (!deletedRow) {
    throw new ResumeProfileNotFoundError();
  }

  if (supabase.storage) {
    const pathsToRemove = Array.from(
      new Set(
        [deletedRow.original_file_path, deletedRow.original_docx_path].filter(
          (p): p is string => typeof p === "string" && p.length > 0
        )
      )
    );
    if (pathsToRemove.length > 0) {
      await supabase.storage
        .from(RESUME_ORIGINALS_BUCKET)
        .remove(pathsToRemove)
        .catch(() => {});
    }
  }

  // If the deleted Resume Profile was the Active Resume, promote the most recently updated
  // remaining Resume Profile so the user always has an Active Resume when at least one exists.
  if (deletedRow.is_active) {
    const { data: remaining, error: remainingError } = await supabase
      .from("resume_profiles")
      .select("id")
      .eq("user_id", user.id)
      .order("updated_at", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(1);

    if (remainingError) {
      throw new ResumeProfilePersistenceError(
        `Failed to find remaining Resume Profile to promote: ${remainingError.message}`,
        { cause: remainingError }
      );
    }

    const nextActiveId = remaining?.[0]?.id;
    if (nextActiveId) {
      const { error: promoteError } = await supabase
        .from("resume_profiles")
        .update({ is_active: true })
        .eq("id", nextActiveId)
        .eq("user_id", user.id)
        .select("*")
        .maybeSingle();

      if (promoteError) {
        throw new ResumeProfilePersistenceError(
          `Failed to promote next Active Resume: ${promoteError.message}`,
          { cause: promoteError }
        );
      }
    }
  }

  const list = await listResumeProfiles({ supabase });
  return {
    deletedId: trimmedId,
    profiles: list.profiles,
    activeProfileId: list.activeProfileId,
  };
}

export const DOCX_MIME_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export interface UploadResumeOriginalOptions {
  fileKind?: "pdf" | "docx";
  fileName?: string | null;
}

export async function uploadResumeOriginalRecord(
  id: string,
  fileBytes: Buffer,
  styleProfile: PdfStyleProfile | null,
  deps: ResumeProfilesDeps = {},
  options: UploadResumeOriginalOptions = {}
): Promise<CloudResumeProfile> {
  const supabase = await resolveResumeProfilesSupabase(deps);
  const user = await requireResumeProfilesUser(supabase, deps.user);

  const trimmedId = id.trim();
  if (!trimmedId) {
    throw new ResumeProfileValidationError("Resume Profile id is required.");
  }

  // Verify ownership first
  await getResumeProfileRecord(trimmedId, { supabase, user });

  if (!supabase.storage) {
    throw new ResumeProfilePersistenceError("Supabase Storage client is not configured.");
  }

  const fileKind = options.fileKind ?? "pdf";
  const isDocx = fileKind === "docx";
  const contentType = isDocx ? DOCX_MIME_TYPE : "application/pdf";
  const storagePath = `${user.id}/${trimmedId}/original.${isDocx ? "docx" : "pdf"}`;

  const { error: uploadError } = await supabase.storage
    .from(RESUME_ORIGINALS_BUCKET)
    .upload(storagePath, fileBytes, {
      contentType,
      upsert: true,
    });

  if (uploadError) {
    throw new ResumeProfilePersistenceError(
      `Failed to store original ${isDocx ? "DOCX" : "PDF"}: ${uploadError.message}`,
      { cause: uploadError }
    );
  }

  const { data, error: updateError } = await runWithResumeProfileSchemaCacheFallback({
    payload: {
      original_file_path: storagePath,
      original_file_mime: contentType,
      original_file_name: options.fileName?.trim() || null,
      original_docx_path: isDocx ? storagePath : null,
      style_profile: (styleProfile ?? null) as unknown as Json | null,
      has_user_edits: false,
    },
    write: (payload) =>
      supabase
        .from("resume_profiles")
        .update(payload)
        .eq("id", trimmedId)
        .eq("user_id", user.id)
        .select("*")
        .maybeSingle(),
    onAllColumnsStripped: () =>
      supabase
        .from("resume_profiles")
        .select("*")
        .eq("id", trimmedId)
        .eq("user_id", user.id)
        .maybeSingle(),
  });

  if (updateError) {
    throw new ResumeProfilePersistenceError(
      `Failed to record original ${isDocx ? "DOCX" : "PDF"} metadata: ${updateError.message}`,
      { cause: updateError }
    );
  }

  if (!data) {
    throw new ResumeProfileNotFoundError();
  }

  return mapRowToResumeProfile(data);
}

export async function downloadResumeOriginalBytes(
  originalFilePath: string,
  deps: ResumeProfilesDeps = {}
): Promise<Buffer | null> {
  const supabase = await resolveResumeProfilesSupabase(deps);
  await requireResumeProfilesUser(supabase, deps.user);

  if (!supabase.storage || !originalFilePath) return null;

  const { data, error } = await supabase.storage
    .from(RESUME_ORIGINALS_BUCKET)
    .download(originalFilePath);

  if (error || !data) return null;
  const ab = await data.arrayBuffer();
  return Buffer.from(ab);
}
