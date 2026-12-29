import type {
  Json,
  PendingTailoredCvProvider,
  TableInsert,
  TableRow,
} from "@/lib/db-types";
import {
  CareerMemoryValidationError,
  mapCareerMemoryRow,
  validateCareerMemoryPayload,
  type CareerMemoryRecord,
  type NormalizedCareerMemoryPayload,
} from "@/lib/career-memory-types";
import {
  createCareerMemory,
  type CareerMemorySupabaseClient,
} from "@/lib/career-memory";
import {
  MAX_RESUME_PROFILES,
  ResumeProfileCapError,
  createResumeProfileRecord,
  listResumeProfiles,
  overrideResumeProfileRecord,
  syncResumeProfileToCandidateProfile,
  type ResumeProfilesSupabaseClient,
} from "@/lib/resume-profiles";
import type { ExtensionAuthSupabaseClient } from "@/lib/extension-auth";
import { createClient, getRequestAuthUser } from "@/lib/supabase/server";
import type { SupabaseLikeClient } from "@/lib/supabase/client-like";
import {
  normalizeStructuredResume,
  resolveStructuredResumeContent,
  serializeStructuredResumeToMarkdown,
  type SyncedCareerSnapshot,
} from "@/lib/structured-resume";
import {
  extractRawWebAiImportInput,
  getWebAiProviderById,
  isWebAiProviderId,
  parseAndValidateWebAiImport,
  WebAiImportValidationError,
  type WebAiProviderId,
  type WebAiResumeChange,
} from "@/lib/web-ai-prompt";
import type {
  CloudResumeProfile,
  JobPosting,
  StructuredResumeContent,
} from "@/lib/types";

export class PendingTailoredCvAuthError extends Error {
  constructor(message = "Authentication required to manage pending tailored CVs.") {
    super(message);
    this.name = "PendingTailoredCvAuthError";
  }
}

export class PendingTailoredCvValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PendingTailoredCvValidationError";
  }
}

export class PendingTailoredCvNotFoundError extends Error {
  constructor(message = "Pending tailored CV not found.") {
    super(message);
    this.name = "PendingTailoredCvNotFoundError";
  }
}

export class PendingTailoredCvPersistenceError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "PendingTailoredCvPersistenceError";
  }
}

export interface PendingTailoredCvRecord {
  id: string;
  baseResumeProfileId: string | null;
  sourceProvider: WebAiProviderId | null;
  jobPostingId: string | null;
  jobTitle: string | null;
  jobCompany: string | null;
  suggestedName: string;
  targetRole: string;
  tailoredResume: StructuredResumeContent;
  tailoredMarkdown: string;
  newCareerMemories: NormalizedCareerMemoryPayload[];
  assistantReply: string | null;
  resumeChanges: WebAiResumeChange[];
  warnings: string[];
  createdAt: string;
  updatedAt: string;
}

export interface CreatePendingTailoredCvInput {
  body: Record<string, unknown>;
}

export interface CreatePendingTailoredCvResult {
  pending: PendingTailoredCvRecord;
  memoryCount: number;
  warnings: string[];
  lockedFieldViolations: string[];
}

export interface PendingTailoredCvSupabaseClient extends SupabaseLikeClient {
  from(table: string): any;
}

export interface PendingTailoredCvDeps {
  supabase?: PendingTailoredCvSupabaseClient;
}

export interface LatestPendingTailoredCvResult {
  pending: PendingTailoredCvRecord | null;
  pendingCount: number;
  profiles?: CloudResumeProfile[];
  activeProfileId?: string | null;
}

export interface AcceptPendingTailoredCvInput {
  overrideProfileId?: string;
  name?: string;
  targetRole?: string;
}

export interface AcceptPendingTailoredCvResult {
  accepted: true;
  pendingId: string;
  savedProfile: CloudResumeProfile;
  overriddenProfileId?: string;
  profiles: CloudResumeProfile[];
  activeProfileId: string | null;
  maxProfiles: number;
  profileSynced: true;
  syncedCareer: SyncedCareerSnapshot;
  savedMemories: CareerMemoryRecord[];
  reviewUrl: string;
}

export interface ExtensionDirectSavedTailoredCvResult {
  status: "saved";
  savedProfile: CloudResumeProfile;
  overriddenProfileId?: string;
  profiles: CloudResumeProfile[];
  activeProfileId: string | null;
  maxProfiles: number;
  profileSynced: true;
  syncedCareer: SyncedCareerSnapshot;
  savedMemories: CareerMemoryRecord[];
  memoryCount: number;
  resumeChanges: WebAiResumeChange[];
  assistantReply: string | null;
  warnings: string[];
  lockedFieldViolations: string[];
  jobPostingId: string | null;
  jobTitle: string | null;
  jobCompany: string | null;
  jobUrl: string | null;
}

export interface ExtensionSlotSelectionRequiredResult {
  status: "slot_selection_required";
  pending: PendingTailoredCvRecord;
  profiles: CloudResumeProfile[];
  activeProfileId: string | null;
  maxProfiles: number;
  memoryCount: number;
  warnings: string[];
  lockedFieldViolations: string[];
  jobPostingId: string | null;
  jobTitle: string | null;
  jobCompany: string | null;
  jobUrl: string | null;
}

export type UploadExtensionTailoredCvResult =
  | ExtensionDirectSavedTailoredCvResult
  | ExtensionSlotSelectionRequiredResult;

export function buildTailoredReviewUrl(params: {
  origin?: string | null;
  profileId: string;
  jobPostingId?: string | null;
  jobTitle?: string | null;
  jobCompany?: string | null;
  jobUrl?: string | null;
}): string {
  const qs = new URLSearchParams();
  qs.set("profileId", params.profileId);
  qs.set("review", "tailored");
  if (params.jobPostingId?.trim()) {
    qs.set("jobId", params.jobPostingId.trim());
  }
  if (params.jobTitle?.trim()) {
    qs.set("jobTitle", params.jobTitle.trim().slice(0, 160));
  }
  if (params.jobCompany?.trim()) {
    qs.set("jobCompany", params.jobCompany.trim().slice(0, 120));
  }
  if (params.jobUrl?.trim() && /^https?:\/\//i.test(params.jobUrl.trim())) {
    qs.set("jobUrl", params.jobUrl.trim().slice(0, 1000));
  }
  const path = `/cv-customizer?${qs.toString()}`;
  const origin = params.origin?.trim().replace(/\/+$/, "");
  return origin ? `${origin}${path}` : path;
}

export interface DismissPendingTailoredCvResult {
  dismissed: true;
  deletedId: string;
}

export class PendingTailoredCvSlotLimitError extends Error {
  readonly code = "RESUME_PROFILE_LIMIT_REACHED" as const;
  readonly maxProfiles = MAX_RESUME_PROFILES;
  readonly profiles: CloudResumeProfile[];
  readonly activeProfileId: string | null;

  constructor(
    message: string,
    profiles: CloudResumeProfile[],
    activeProfileId: string | null
  ) {
    super(message);
    this.name = "PendingTailoredCvSlotLimitError";
    this.profiles = profiles;
    this.activeProfileId = activeProfileId;
  }
}

export async function resolvePendingTailoredCvSupabase(
  deps: PendingTailoredCvDeps = {}
): Promise<PendingTailoredCvSupabaseClient> {
  if (deps.supabase) return deps.supabase;
  return (await createClient()) as unknown as PendingTailoredCvSupabaseClient;
}

export async function requirePendingTailoredCvUser(
  supabase: PendingTailoredCvSupabaseClient
): Promise<{ id: string; email: string | null }> {
  const {
    data: { user },
    error,
  } = await getRequestAuthUser(supabase);
  if (error || !user) {
    throw new PendingTailoredCvAuthError();
  }
  return { id: user.id, email: user.email ?? null };
}

function readOptionalTrimmedString(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLength);
}

function parseProvider(value: unknown): PendingTailoredCvProvider | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return isWebAiProviderId(normalized) ? normalized : null;
}

function buildSuggestedPendingName(options: {
  explicitName?: string | null;
  jobTitle?: string | null;
  jobCompany?: string | null;
  sourceProvider?: WebAiProviderId | null;
}): string {
  if (options.explicitName) return options.explicitName.slice(0, 120);
  if (options.jobTitle && options.jobCompany) {
    return `${options.jobTitle} — ${options.jobCompany}`.slice(0, 120);
  }
  if (options.jobTitle) {
    return `${options.jobTitle} — Tailored Resume`.slice(0, 120);
  }
  if (options.sourceProvider) {
    const provider = getWebAiProviderById(options.sourceProvider);
    return `Tailored Resume (${provider.name})`.slice(0, 120);
  }
  return "Tailored Resume (Web AI)";
}

/**
 * Re-attaches locked biographical/contact, education, certifications, languages,
 * and immutable experience/project identity fields from the base Resume Profile
 * onto a tailored resume payload without overwriting valid tailored edits.
 */
export function reattachLockedFieldsFromBaseResume(
  tailored: StructuredResumeContent,
  baseStructured: StructuredResumeContent | null
): {
  structured: StructuredResumeContent;
  markdown: string;
} {
  if (!baseStructured) {
    const normalized = normalizeStructuredResume(tailored) ?? tailored;
    return {
      structured: normalized,
      markdown: serializeStructuredResumeToMarkdown(normalized),
    };
  }

  const reattachedExperience = baseStructured.experience.map((baseExp, idx) => {
    const matched =
      tailored.experience.find((e) => e.id === baseExp.id) ??
      tailored.experience[idx];
    const bullets =
      matched && Array.isArray(matched.bullets) && matched.bullets.length > 0
        ? matched.bullets.map((b) => String(b).trim()).filter(Boolean)
        : [...baseExp.bullets];
    return {
      ...baseExp,
      bullets: bullets.length > 0 ? bullets : [...baseExp.bullets],
    };
  });

  const reattachedProjects = baseStructured.projects.map((baseProj, idx) => {
    const matched =
      tailored.projects.find((p) => p.id === baseProj.id) ??
      tailored.projects[idx];
    const bullets =
      matched && Array.isArray(matched.bullets) && matched.bullets.length > 0
        ? matched.bullets.map((b) => String(b).trim()).filter(Boolean)
        : [...baseProj.bullets];
    return {
      ...baseProj,
      bullets: bullets.length > 0 ? bullets : [...baseProj.bullets],
    };
  });

  const seenSkills = new Set<string>();
  const mergedSkills: string[] = [];
  for (const rawSkill of [...tailored.skills, ...baseStructured.skills]) {
    const trimmed = rawSkill.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seenSkills.has(key)) continue;
    seenSkills.add(key);
    mergedSkills.push(trimmed);
  }

  const finalStructured: StructuredResumeContent = {
    contact: { ...baseStructured.contact },
    summary: tailored.summary?.trim() ? tailored.summary.trim() : baseStructured.summary,
    skills: mergedSkills,
    experience:
      baseStructured.experience.length > 0
        ? reattachedExperience
        : tailored.experience.map((e) => ({ ...e, bullets: [...e.bullets] })),
    education: baseStructured.education.map((edu) => ({ ...edu })),
    projects:
      baseStructured.projects.length > 0
        ? reattachedProjects
        : tailored.projects.map((p) => ({ ...p, bullets: [...p.bullets] })),
    certifications: (baseStructured.certifications ?? []).map((cert) => ({ ...cert })),
    languages: (baseStructured.languages ?? []).map((lang) => ({ ...lang })),
  };

  return {
    structured: finalStructured,
    markdown: serializeStructuredResumeToMarkdown(finalStructured),
  };
}

function mapStoredMemories(raw: unknown): NormalizedCareerMemoryPayload[] {
  if (!Array.isArray(raw)) return [];
  const mapped: NormalizedCareerMemoryPayload[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    try {
      mapped.push(
        validateCareerMemoryPayload({
          kind: record.kind,
          title: record.title,
          linkedCompany: record.linkedCompany,
          linkedRole: record.linkedRole,
          context: record.context,
          actionsAndDecisions: record.actionsAndDecisions,
          questionPrompt: record.questionPrompt,
          answer: record.answer,
          verifiedMetrics: record.verifiedMetrics,
          skills: record.skills,
          provenance:
            record.provenance !== undefined
              ? record.provenance
              : "career_interview",
          status: record.status !== undefined ? record.status : "verified",
        } as Parameters<typeof validateCareerMemoryPayload>[0])
      );
    } catch {
      // Ignore corrupted stored entries defensively
    }
  }
  return mapped;
}

function mapStoredChanges(raw: unknown): WebAiResumeChange[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (entry): entry is WebAiResumeChange =>
      Boolean(entry) &&
      typeof entry === "object" &&
      typeof (entry as WebAiResumeChange).path === "string" &&
      typeof (entry as WebAiResumeChange).section === "string"
  );
}

function mapStoredWarnings(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is string => typeof item === "string");
}

export function mapPendingTailoredCvRow(
  row: TableRow<"pending_tailored_cvs">
): PendingTailoredCvRecord {
  const tailoredResume = resolveStructuredResumeContent({
    content: row.tailored_markdown,
    structuredContent: row.tailored_resume_json,
  });
  return {
    id: row.id,
    baseResumeProfileId: row.base_resume_profile_id ?? null,
    sourceProvider: parseProvider(row.source_provider),
    jobPostingId: row.job_posting_id ?? null,
    jobTitle: row.job_title ?? null,
    jobCompany: row.job_company ?? null,
    suggestedName: row.suggested_name,
    targetRole: row.target_role ?? "",
    tailoredResume,
    tailoredMarkdown:
      row.tailored_markdown || serializeStructuredResumeToMarkdown(tailoredResume),
    newCareerMemories: mapStoredMemories(row.new_career_memories_json),
    assistantReply: row.assistant_reply ?? null,
    resumeChanges: mapStoredChanges(row.resume_changes_json),
    warnings: mapStoredWarnings(row.warnings_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function resolveBaseResumeRowForUser(
  supabase: ExtensionAuthSupabaseClient,
  userId: string,
  requestedBaseProfileId: string | null
): Promise<TableRow<"resume_profiles"> | null> {
  if (requestedBaseProfileId) {
    const { data: specific } = (await supabase
      .from("resume_profiles")
      .select("*")
      .eq("id", requestedBaseProfileId)
      .eq("user_id", userId)
      .maybeSingle()) as {
      data: TableRow<"resume_profiles"> | null;
      error: { message: string } | null;
    };
    if (specific) return specific;
  }

  const { data: activeRow } = (await supabase
    .from("resume_profiles")
    .select("*")
    .eq("user_id", userId)
    .eq("is_active", true)
    .maybeSingle()) as {
    data: TableRow<"resume_profiles"> | null;
    error: { message: string } | null;
  };
  if (activeRow) return activeRow;

  const { data: fallbackRows } = (await supabase
    .from("resume_profiles")
    .select("*")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false })
    .limit(1)) as {
    data: TableRow<"resume_profiles">[] | null;
    error: { message: string } | null;
  };
  return fallbackRows?.[0] ?? null;
}

/**
 * Direct automatic Web AI upload from the Browser Extension (ADR-0009, Ticket #122):
 * - Validates Web AI JSON and preserves locked contact/education/certifications/languages/employer/title.
 * - When fewer than 5 Resume Profile slots exist (or `overrideProfileId` is provided), saves the tailored
 *   Resume Profile, syncs career fields to Candidate Profile, and persists verified Experience Stories
 *   straight into Career Memory without leaving a pending Yes/No banner.
 * - ONLY when all 5 Resume Profile slots are full (and no `overrideProfileId` is given) does it store
 *   a pending record so FlowFRU can prompt the candidate which slot to overwrite.
 */
export async function uploadExtensionTailoredCvForUser(
  userId: string,
  input: CreatePendingTailoredCvInput,
  deps: { supabase: ExtensionAuthSupabaseClient }
): Promise<UploadExtensionTailoredCvResult> {
  const { body } = input;
  const { supabase } = deps;

  const sourceProvider = parseProvider(body.sourceProvider);
  const requestedBaseProfileId = readOptionalTrimmedString(body.baseProfileId, 128);
  const explicitOverrideProfileId = readOptionalTrimmedString(body.overrideProfileId, 128);

  const jobObj =
    body.job && typeof body.job === "object" && !Array.isArray(body.job)
      ? (body.job as Record<string, unknown>)
      : null;

  const jobPostingId =
    readOptionalTrimmedString(jobObj?.id ?? body.jobPostingId, 200) ?? null;
  const jobTitle =
    readOptionalTrimmedString(jobObj?.title ?? body.jobTitle, 200) ?? null;
  const jobCompany =
    readOptionalTrimmedString(jobObj?.company ?? body.jobCompany, 150) ?? null;
  const rawJobUrl = readOptionalTrimmedString(jobObj?.url ?? body.jobUrl, 1000);
  const jobUrl = rawJobUrl && /^https?:\/\//i.test(rawJobUrl) ? rawJobUrl : null;
  const explicitName = readOptionalTrimmedString(body.name, 120);

  const resumeSupabase = supabase as unknown as ResumeProfilesSupabaseClient;
  const memorySupabase = supabase as unknown as CareerMemorySupabaseClient;
  const userRef = { id: userId, email: null };

  const [baseResumeRow, existingList, memoriesRes] = await Promise.all([
    resolveBaseResumeRowForUser(supabase, userId, requestedBaseProfileId),
    listResumeProfiles({ supabase: resumeSupabase, user: userRef }),
    supabase
      .from("career_memories")
      .select("*")
      .eq("user_id", userId)
      .eq("status", "verified") as Promise<{
      data: TableRow<"career_memories">[] | null;
      error: { message: string } | null;
    }>,
  ]);

  const baseStructured = baseResumeRow
    ? resolveStructuredResumeContent({
        content: baseResumeRow.content,
        structuredContent: baseResumeRow.structured_content,
        parsedSkills: baseResumeRow.parsed_skills,
      })
    : null;

  const verifiedMemories: CareerMemoryRecord[] =
    !memoriesRes.error && Array.isArray(memoriesRes.data)
      ? memoriesRes.data.map(mapCareerMemoryRow).filter((m) => m.status === "verified")
      : [];

  const jobContext: Partial<JobPosting> | undefined =
    jobTitle || jobCompany || jobUrl
      ? {
          ...(jobPostingId ? { id: jobPostingId } : {}),
          ...(jobTitle ? { title: jobTitle } : {}),
          ...(jobCompany ? { company: jobCompany } : {}),
          ...(jobUrl ? { url: jobUrl } : {}),
        }
      : undefined;

  const selectedKeywords: string[] = [];
  if (Array.isArray(body.selectedKeywords)) {
    const seenKeywords = new Set<string>();
    for (const raw of body.selectedKeywords) {
      if (typeof raw !== "string") continue;
      const trimmed = raw.trim().slice(0, 80);
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (seenKeywords.has(key)) continue;
      seenKeywords.add(key);
      selectedKeywords.push(trimmed);
      if (selectedKeywords.length >= 60) break;
    }
  }

  const rawInput = extractRawWebAiImportInput(body);

  let validated;
  try {
    validated = parseAndValidateWebAiImport(rawInput, {
      baseStructured,
      selectedKeywords,
      verifiedMemories,
      job: jobContext,
      onePageTarget: true,
    });
  } catch (err) {
    if (
      err instanceof WebAiImportValidationError ||
      err instanceof CareerMemoryValidationError
    ) {
      throw new PendingTailoredCvValidationError(err.message);
    }
    throw new PendingTailoredCvValidationError(
      "Invalid Web AI tailored CV payload."
    );
  }

  if (!validated.tailoredResume) {
    throw new PendingTailoredCvValidationError(
      'Web AI output must include a valid "tailoredResume" object to upload a tailored CV.'
    );
  }

  const finalStructured = validated.tailoredResume;
  const finalMarkdown =
    validated.tailoredMarkdown || serializeStructuredResumeToMarkdown(finalStructured);
  const suggestedName = buildSuggestedPendingName({
    explicitName,
    jobTitle,
    jobCompany,
    sourceProvider,
  });
  const targetRole = jobTitle || baseResumeRow?.target_role || "";

  let verifiedJobPostingId: string | null = null;
  let resolvedJobUrl: string | null = jobUrl;
  if (jobPostingId) {
    const { data: jobRow } = (await supabase
      .from("job_postings")
      .select("id, url")
      .eq("id", jobPostingId)
      .maybeSingle()) as {
      data: { id: string; url?: string | null } | null;
      error: { message: string } | null;
    };
    if (jobRow?.id) {
      verifiedJobPostingId = jobRow.id;
      if (!resolvedJobUrl && typeof jobRow.url === "string" && /^https?:\/\//i.test(jobRow.url)) {
        resolvedJobUrl = jobRow.url;
      }
    }
  }

  // Only prompt for slot selection when all 5 Resume Profile slots are already full
  if (
    existingList.profiles.length >= MAX_RESUME_PROFILES &&
    !explicitOverrideProfileId
  ) {
    const insertPayload: TableInsert<"pending_tailored_cvs"> = {
      user_id: userId,
      base_resume_profile_id: baseResumeRow?.id ?? null,
      source_provider: sourceProvider,
      job_posting_id: verifiedJobPostingId,
      job_title: jobTitle,
      job_company: jobCompany,
      suggested_name: suggestedName,
      target_role: targetRole,
      tailored_resume_json: finalStructured as unknown as Json,
      tailored_markdown: finalMarkdown,
      new_career_memories_json: validated.newCareerMemories as unknown as Json,
      assistant_reply: validated.assistantReply,
      resume_changes_json: validated.resumeChanges as unknown as Json,
      warnings_json: validated.warnings as unknown as Json,
    };

    const { data: savedRow, error: insertError } = (await supabase
      .from("pending_tailored_cvs")
      .insert(insertPayload)
      .select("*")
      .single()) as {
      data: TableRow<"pending_tailored_cvs"> | null;
      error: { message: string } | null;
    };

    if (insertError || !savedRow) {
      throw new PendingTailoredCvPersistenceError(
        `Failed to save slot-selection pending CV: ${insertError?.message ?? "Unknown error"}`
      );
    }

    const pending = mapPendingTailoredCvRow(savedRow);
    return {
      status: "slot_selection_required",
      pending,
      profiles: existingList.profiles,
      activeProfileId: existingList.activeProfileId,
      maxProfiles: MAX_RESUME_PROFILES,
      memoryCount: pending.newCareerMemories.length,
      warnings: validated.warnings,
      lockedFieldViolations: validated.lockedFieldViolations,
      jobPostingId: verifiedJobPostingId,
      jobTitle,
      jobCompany,
      jobUrl: resolvedJobUrl,
    };
  }

  const baseStyleProfile =
    (baseResumeRow?.style_profile as CloudResumeProfile["styleProfile"]) ?? null;

  let savedProfile: CloudResumeProfile;
  if (explicitOverrideProfileId) {
    savedProfile = await overrideResumeProfileRecord(
      explicitOverrideProfileId,
      {
        name: suggestedName,
        targetRole,
        content: finalMarkdown,
        structuredContent: finalStructured,
        parsedSkills: [...finalStructured.skills],
        isActive: true,
        hasUserEdits: true,
        styleProfile: baseStyleProfile,
      },
      { supabase: resumeSupabase, user: userRef }
    );
  } else {
    savedProfile = await createResumeProfileRecord(
      {
        name: suggestedName,
        targetRole,
        content: finalMarkdown,
        structuredContent: finalStructured,
        parsedSkills: [...finalStructured.skills],
        isActive: true,
        hasUserEdits: true,
        styleProfile: baseStyleProfile,
      },
      { supabase: resumeSupabase, user: userRef }
    );
  }

  const syncResult = await syncResumeProfileToCandidateProfile(savedProfile.id, {
    supabase: resumeSupabase,
    user: userRef,
  });

  const savedMemories: CareerMemoryRecord[] = [];
  for (const memoryPayload of validated.newCareerMemories) {
    const created = await createCareerMemory(
      {
        ...memoryPayload,
        status: "verified",
      },
      { supabase: memorySupabase, user: userRef }
    );
    savedMemories.push(created);
  }

  const refreshedList = await listResumeProfiles({
    supabase: resumeSupabase,
    user: userRef,
  });

  return {
    status: "saved",
    savedProfile,
    ...(explicitOverrideProfileId
      ? { overriddenProfileId: explicitOverrideProfileId }
      : {}),
    profiles: refreshedList.profiles,
    activeProfileId: refreshedList.activeProfileId,
    maxProfiles: MAX_RESUME_PROFILES,
    profileSynced: true,
    syncedCareer: syncResult.syncedCareer,
    savedMemories,
    memoryCount: savedMemories.length,
    resumeChanges: validated.resumeChanges,
    assistantReply: validated.assistantReply,
    warnings: validated.warnings,
    lockedFieldViolations: validated.lockedFieldViolations,
    jobPostingId: verifiedJobPostingId,
    jobTitle,
    jobCompany,
    jobUrl: resolvedJobUrl,
  };
}

export async function createPendingTailoredCvForUser(
  userId: string,
  input: CreatePendingTailoredCvInput,
  deps: { supabase: ExtensionAuthSupabaseClient }
): Promise<CreatePendingTailoredCvResult> {
  const { body } = input;
  const { supabase } = deps;

  const sourceProvider = parseProvider(body.sourceProvider);
  const requestedBaseProfileId = readOptionalTrimmedString(body.baseProfileId, 128);

  const jobObj =
    body.job && typeof body.job === "object" && !Array.isArray(body.job)
      ? (body.job as Record<string, unknown>)
      : null;

  const jobPostingId =
    readOptionalTrimmedString(jobObj?.id ?? body.jobPostingId, 200) ?? null;
  const jobTitle =
    readOptionalTrimmedString(jobObj?.title ?? body.jobTitle, 200) ?? null;
  const jobCompany =
    readOptionalTrimmedString(jobObj?.company ?? body.jobCompany, 150) ?? null;
  const explicitName = readOptionalTrimmedString(body.name, 120);

  const [baseResumeRow, memoriesRes] = await Promise.all([
    resolveBaseResumeRowForUser(supabase, userId, requestedBaseProfileId),
    supabase
      .from("career_memories")
      .select("*")
      .eq("user_id", userId)
      .eq("status", "verified") as Promise<{
      data: TableRow<"career_memories">[] | null;
      error: { message: string } | null;
    }>,
  ]);

  const baseStructured = baseResumeRow
    ? resolveStructuredResumeContent({
        content: baseResumeRow.content,
        structuredContent: baseResumeRow.structured_content,
        parsedSkills: baseResumeRow.parsed_skills,
      })
    : null;

  const verifiedMemories: CareerMemoryRecord[] =
    !memoriesRes.error && Array.isArray(memoriesRes.data)
      ? memoriesRes.data.map(mapCareerMemoryRow).filter((m) => m.status === "verified")
      : [];

  const jobContext: Partial<JobPosting> | undefined =
    jobTitle || jobCompany
      ? {
          ...(jobPostingId ? { id: jobPostingId } : {}),
          ...(jobTitle ? { title: jobTitle } : {}),
          ...(jobCompany ? { company: jobCompany } : {}),
        }
      : undefined;

  const selectedKeywords: string[] = [];
  if (Array.isArray(body.selectedKeywords)) {
    const seenKeywords = new Set<string>();
    for (const raw of body.selectedKeywords) {
      if (typeof raw !== "string") continue;
      const trimmed = raw.trim().slice(0, 80);
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (seenKeywords.has(key)) continue;
      seenKeywords.add(key);
      selectedKeywords.push(trimmed);
      if (selectedKeywords.length >= 60) break;
    }
  }

  const rawInput = extractRawWebAiImportInput(body);

  let validated;
  try {
    validated = parseAndValidateWebAiImport(rawInput, {
      baseStructured,
      selectedKeywords,
      verifiedMemories,
      job: jobContext,
      onePageTarget: true,
    });
  } catch (err) {
    if (
      err instanceof WebAiImportValidationError ||
      err instanceof CareerMemoryValidationError
    ) {
      throw new PendingTailoredCvValidationError(err.message);
    }
    throw new PendingTailoredCvValidationError(
      "Invalid Web AI tailored CV payload."
    );
  }

  if (!validated.tailoredResume) {
    throw new PendingTailoredCvValidationError(
      'Web AI output must include a valid "tailoredResume" object to upload a pending tailored CV.'
    );
  }

  // parseAndValidateWebAiImport already enforces and restores locked biographical,
  // contact, education, certifications, languages, and experience/project identity fields
  // from baseStructured via enforceLockedFieldsAndVerify (no redundant double re-attachment).
  const finalStructured = validated.tailoredResume;
  const finalMarkdown =
    validated.tailoredMarkdown || serializeStructuredResumeToMarkdown(finalStructured);

  const suggestedName = buildSuggestedPendingName({
    explicitName,
    jobTitle,
    jobCompany,
    sourceProvider,
  });
  const targetRole =
    jobTitle || baseResumeRow?.target_role || "";

  let verifiedJobPostingId: string | null = null;
  if (jobPostingId) {
    const { data: jobRow } = (await supabase
      .from("job_postings")
      .select("id")
      .eq("id", jobPostingId)
      .maybeSingle()) as {
      data: { id: string } | null;
      error: { message: string } | null;
    };
    if (jobRow?.id) {
      verifiedJobPostingId = jobRow.id;
    }
  }

  const insertPayload: TableInsert<"pending_tailored_cvs"> = {
    user_id: userId,
    base_resume_profile_id: baseResumeRow?.id ?? null,
    source_provider: sourceProvider,
    job_posting_id: verifiedJobPostingId,
    job_title: jobTitle,
    job_company: jobCompany,
    suggested_name: suggestedName,
    target_role: targetRole,
    tailored_resume_json: finalStructured as unknown as Json,
    tailored_markdown: finalMarkdown,
    new_career_memories_json: validated.newCareerMemories as unknown as Json,
    assistant_reply: validated.assistantReply,
    resume_changes_json: validated.resumeChanges as unknown as Json,
    warnings_json: validated.warnings as unknown as Json,
  };

  const { data: savedRow, error: insertError } = (await supabase
    .from("pending_tailored_cvs")
    .insert(insertPayload)
    .select("*")
    .single()) as {
    data: TableRow<"pending_tailored_cvs"> | null;
    error: { message: string } | null;
  };

  if (insertError || !savedRow) {
    throw new PendingTailoredCvPersistenceError(
      `Failed to save pending tailored CV: ${insertError?.message ?? "Unknown error"}`
    );
  }

  const pending = mapPendingTailoredCvRow(savedRow);

  return {
    pending,
    memoryCount: pending.newCareerMemories.length,
    warnings: validated.warnings,
    lockedFieldViolations: validated.lockedFieldViolations,
  };
}

export async function getLatestPendingTailoredCv(
  deps: PendingTailoredCvDeps = {}
): Promise<LatestPendingTailoredCvResult> {
  const supabase = await resolvePendingTailoredCvSupabase(deps);
  const user = await requirePendingTailoredCvUser(supabase);

  const { data, error } = (await supabase
    .from("pending_tailored_cvs")
    .select("*")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })) as {
    data: TableRow<"pending_tailored_cvs">[] | null;
    error: { message: string } | null;
  };

  if (error) {
    throw new PendingTailoredCvPersistenceError(
      `Failed to load pending tailored CVs: ${error.message}`,
      { cause: error }
    );
  }

  const rows = data ?? [];
  const latest = rows[0] ? mapPendingTailoredCvRow(rows[0]) : null;
  if (!latest) {
    return {
      pending: null,
      pendingCount: 0,
    };
  }

  const resumeSupabase = supabase as unknown as ResumeProfilesSupabaseClient;
  const listed = await listResumeProfiles({ supabase: resumeSupabase, user });

  return {
    pending: latest,
    pendingCount: rows.length,
    profiles: listed.profiles,
    activeProfileId: listed.activeProfileId,
  };
}

export async function acceptPendingTailoredCv(
  id: string,
  input: AcceptPendingTailoredCvInput = {},
  deps: PendingTailoredCvDeps = {}
): Promise<AcceptPendingTailoredCvResult> {
  const trimmedId = id.trim();
  if (!trimmedId) {
    throw new PendingTailoredCvValidationError("Pending tailored CV id is required.");
  }

  const supabase = await resolvePendingTailoredCvSupabase(deps);
  const user = await requirePendingTailoredCvUser(supabase);

  const { data: pendingRow, error: lookupError } = (await supabase
    .from("pending_tailored_cvs")
    .select("*")
    .eq("id", trimmedId)
    .eq("user_id", user.id)
    .maybeSingle()) as {
    data: TableRow<"pending_tailored_cvs"> | null;
    error: { message: string } | null;
  };

  if (lookupError) {
    throw new PendingTailoredCvPersistenceError(
      `Failed to load pending tailored CV: ${lookupError.message}`,
      { cause: lookupError }
    );
  }
  if (!pendingRow) {
    throw new PendingTailoredCvNotFoundError();
  }

  const pending = mapPendingTailoredCvRow(pendingRow);
  const resumeSupabase = supabase as unknown as ResumeProfilesSupabaseClient;
  const memorySupabase = supabase as unknown as CareerMemorySupabaseClient;

  // Load existing profiles to find the base Resume Profile (or current Active Resume)
  const existingList = await listResumeProfiles({ supabase: resumeSupabase, user });
  const baseProfile =
    (pending.baseResumeProfileId
      ? existingList.profiles.find((p) => p.id === pending.baseResumeProfileId)
      : undefined) ??
    existingList.profiles.find((p) => p.id === existingList.activeProfileId) ??
    existingList.profiles.find((p) => p.isActive) ??
    existingList.profiles[0] ??
    null;

  const baseStructured = baseProfile
    ? resolveStructuredResumeContent({
        content: baseProfile.content,
        structuredContent: baseProfile.structuredContent,
        parsedSkills: baseProfile.parsedSkills,
      })
    : null;

  const reattached = reattachLockedFieldsFromBaseResume(
    pending.tailoredResume,
    baseStructured
  );

  const resumeName =
    (input.name?.trim() || pending.suggestedName || "Tailored Resume").slice(0, 120);
  const targetRole =
    input.targetRole?.trim() ||
    pending.targetRole ||
    pending.jobTitle ||
    baseProfile?.targetRole ||
    "";
  const overrideProfileId = input.overrideProfileId?.trim() || undefined;

  let savedProfile: CloudResumeProfile;
  try {
    if (overrideProfileId) {
      savedProfile = await overrideResumeProfileRecord(
        overrideProfileId,
        {
          name: resumeName,
          targetRole,
          content: reattached.markdown,
          structuredContent: reattached.structured,
          parsedSkills: [...reattached.structured.skills],
          isActive: true,
          hasUserEdits: true,
          styleProfile: baseProfile?.styleProfile ?? null,
        },
        { supabase: resumeSupabase }
      );
    } else {
      savedProfile = await createResumeProfileRecord(
        {
          name: resumeName,
          targetRole,
          content: reattached.markdown,
          structuredContent: reattached.structured,
          parsedSkills: [...reattached.structured.skills],
          isActive: true,
          hasUserEdits: true,
          styleProfile: baseProfile?.styleProfile ?? null,
        },
        { supabase: resumeSupabase }
      );
    }
  } catch (err) {
    if (err instanceof ResumeProfileCapError) {
      throw new PendingTailoredCvSlotLimitError(
        err.message,
        existingList.profiles,
        existingList.activeProfileId
      );
    }
    throw err;
  }

  // Sync ONLY structured career fields to Candidate Profile (never PII/Citizenship/Language Proficiency/EEO)
  const syncResult = await syncResumeProfileToCandidateProfile(savedProfile.id, {
    supabase: resumeSupabase,
    user,
  });

  // Save captured Career Memory cards with status = "verified"
  const savedMemories: CareerMemoryRecord[] = [];
  for (const memoryPayload of pending.newCareerMemories) {
    const created = await createCareerMemory(
      {
        ...memoryPayload,
        status: "verified",
      },
      { supabase: memorySupabase }
    );
    savedMemories.push(created);
  }

  // Clear pending record after successful activation
  const { error: deleteError } = (await supabase
    .from("pending_tailored_cvs")
    .delete()
    .eq("id", pending.id)
    .eq("user_id", user.id)) as {
    error: { message: string } | null;
  };

  if (deleteError) {
    throw new PendingTailoredCvPersistenceError(
      `Failed to clear activated pending tailored CV: ${deleteError.message}`,
      { cause: deleteError }
    );
  }

  const refreshedList = await listResumeProfiles({ supabase: resumeSupabase, user });

  let resolvedJobUrl: string | null = null;
  if (pending.jobPostingId) {
    const { data: jobRow } = (await supabase
      .from("job_postings")
      .select("url")
      .eq("id", pending.jobPostingId)
      .maybeSingle()) as {
      data: { url?: string | null } | null;
      error: { message: string } | null;
    };
    if (jobRow?.url && /^https?:\/\//i.test(jobRow.url)) {
      resolvedJobUrl = jobRow.url;
    }
  }

  const reviewUrl = buildTailoredReviewUrl({
    profileId: savedProfile.id,
    jobPostingId: pending.jobPostingId,
    jobTitle: pending.jobTitle,
    jobCompany: pending.jobCompany,
    jobUrl: resolvedJobUrl,
  });

  return {
    accepted: true,
    pendingId: pending.id,
    savedProfile,
    ...(overrideProfileId ? { overriddenProfileId: overrideProfileId } : {}),
    profiles: refreshedList.profiles,
    activeProfileId: refreshedList.activeProfileId,
    maxProfiles: MAX_RESUME_PROFILES,
    profileSynced: true,
    syncedCareer: syncResult.syncedCareer,
    savedMemories,
    reviewUrl,
  };
}

export async function dismissPendingTailoredCv(
  id: string,
  deps: PendingTailoredCvDeps = {}
): Promise<DismissPendingTailoredCvResult> {
  const trimmedId = id.trim();
  if (!trimmedId) {
    throw new PendingTailoredCvValidationError("Pending tailored CV id is required.");
  }

  const supabase = await resolvePendingTailoredCvSupabase(deps);
  const user = await requirePendingTailoredCvUser(supabase);

  const { data: deletedRows, error } = (await supabase
    .from("pending_tailored_cvs")
    .delete()
    .eq("id", trimmedId)
    .eq("user_id", user.id)
    .select("id")) as {
    data: Array<{ id: string }> | null;
    error: { message: string } | null;
  };

  if (error) {
    throw new PendingTailoredCvPersistenceError(
      `Failed to dismiss pending tailored CV: ${error.message}`,
      { cause: error }
    );
  }

  if (!deletedRows || deletedRows.length === 0) {
    throw new PendingTailoredCvNotFoundError();
  }

  return {
    dismissed: true,
    deletedId: trimmedId,
  };
}
