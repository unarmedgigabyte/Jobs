import { NextResponse } from "next/server";
import {
  CareerMemoryAuthError,
  CareerMemoryValidationError,
  createCareerMemory,
  listCareerMemories,
  requireCareerMemoryUser,
  resolveCareerMemorySupabase,
  type CareerMemoryRecord,
  type CareerMemoryStatus,
  type CareerMemorySupabaseClient,
} from "@/lib/career-memory";
import {
  MAX_RESUME_PROFILES,
  ResumeProfileAuthError,
  ResumeProfileCapError,
  ResumeProfileNotFoundError,
  ResumeProfileValidationError,
  createResumeProfileRecord,
  getResumeProfileRecord,
  listResumeProfiles,
  overrideResumeProfileRecord,
  syncResumeProfileToCandidateProfile,
  updateResumeProfileRecord,
  type ResumeProfilesSupabaseClient,
} from "@/lib/resume-profiles";
import {
  normalizeStructuredResume,
  resolveStructuredResumeContent,
  serializeStructuredResumeToMarkdown,
} from "@/lib/structured-resume";
import {
  parseAndValidateWebAiImport,
  WebAiImportValidationError,
} from "@/lib/web-ai-prompt";
import type { TailorableSectionKey } from "@/lib/llm/tailoring-drawer-session";
import type { CloudResumeProfile, JobPosting, StructuredResumeContent } from "@/lib/types";

export interface WebAiImportDeps {
  supabase?: CareerMemorySupabaseClient | ResumeProfilesSupabaseClient;
}

interface ApplyResumeConfig {
  mode: "none" | "create" | "update" | "override";
  profileId?: string;
  name?: string;
  targetRole?: string;
  setActive?: boolean;
  syncToProfile?: boolean;
}

function parseApplyResumeConfig(raw: unknown): ApplyResumeConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { mode: "none" };
  }
  const obj = raw as Record<string, unknown>;
  const modeRaw = obj.mode;
  const mode: ApplyResumeConfig["mode"] =
    modeRaw === "create" || modeRaw === "update" || modeRaw === "override"
      ? modeRaw
      : "none";
  return {
    mode,
    profileId: typeof obj.profileId === "string" ? obj.profileId.trim() : undefined,
    name: typeof obj.name === "string" ? obj.name.trim() : undefined,
    targetRole: typeof obj.targetRole === "string" ? obj.targetRole.trim() : undefined,
    setActive: typeof obj.setActive === "boolean" ? obj.setActive : undefined,
    syncToProfile: typeof obj.syncToProfile === "boolean" ? obj.syncToProfile : undefined,
  };
}

function mapImportError(error: unknown): NextResponse {
  if (
    error instanceof CareerMemoryAuthError ||
    error instanceof ResumeProfileAuthError
  ) {
    return NextResponse.json({ error: error.message }, { status: 401 });
  }
  if (
    error instanceof WebAiImportValidationError ||
    error instanceof CareerMemoryValidationError ||
    error instanceof ResumeProfileValidationError
  ) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  if (error instanceof ResumeProfileNotFoundError) {
    return NextResponse.json({ error: error.message }, { status: 404 });
  }
  if (error instanceof ResumeProfileCapError) {
    return NextResponse.json(
      {
        error: error.message,
        code: error.code,
        maxProfiles: MAX_RESUME_PROFILES,
      },
      { status: 409 }
    );
  }
  console.error("Web AI import API error:", error);
  return NextResponse.json(
    {
      error:
        error instanceof Error
          ? error.message
          : "Unexpected error importing Web AI output.",
    },
    { status: 500 }
  );
}

/**
 * Authenticated endpoint (`POST /api/web-ai/import`) that validates pasted
 * Web AI JSON (`newCareerMemories[]` and/or `tailoredResume`) before writing
 * anything, persists reviewed Career Memory cards, and optionally saves/applies
 * the tailored Resume Profile.
 */
export async function handleImportWebAiOutput(
  request: Request,
  deps: WebAiImportDeps = {}
): Promise<NextResponse> {
  try {
    const supabase = await resolveCareerMemorySupabase({
      supabase: deps.supabase as CareerMemorySupabaseClient | undefined,
    });
    await requireCareerMemoryUser(supabase);
    const resumeSupabase = supabase as unknown as ResumeProfilesSupabaseClient;

    let body: Record<string, unknown>;
    try {
      const parsed = await request.json();
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new WebAiImportValidationError("Request body must be a JSON object.");
      }
      body = parsed as Record<string, unknown>;
    } catch (err) {
      if (err instanceof WebAiImportValidationError) throw err;
      throw new WebAiImportValidationError("Request body must be valid JSON.");
    }

    // Resolve base structured resume for locked-field protection when provided or referenced
    let baseStructured: StructuredResumeContent | null = null;
    if (body.baseStructured && typeof body.baseStructured === "object") {
      baseStructured = normalizeStructuredResume(body.baseStructured);
    } else if (typeof body.baseProfileId === "string" && body.baseProfileId.trim()) {
      const baseProfile = await getResumeProfileRecord(body.baseProfileId.trim(), {
        supabase: resumeSupabase,
      });
      baseStructured = resolveStructuredResumeContent({
        content: baseProfile.content,
        structuredContent: baseProfile.structuredContent,
        parsedSkills: baseProfile.parsedSkills,
      });
    }

    // Load existing verified Career Memories for numeric grounding checks
    let verifiedMemories: CareerMemoryRecord[] = [];
    try {
      verifiedMemories = await listCareerMemories(
        { status: "verified" },
        { supabase }
      );
    } catch {
      verifiedMemories = [];
    }

    const selectedSections = Array.isArray(body.selectedSections)
      ? (body.selectedSections as TailorableSectionKey[])
      : undefined;
    const selectedKeywords = Array.isArray(body.selectedKeywords)
      ? body.selectedKeywords.filter((k): k is string => typeof k === "string")
      : undefined;
    const job =
      body.job && typeof body.job === "object" && !Array.isArray(body.job)
        ? (body.job as Partial<JobPosting>)
        : undefined;
    const onePageTarget =
      typeof body.onePageTarget === "boolean" ? body.onePageTarget : false;

    const rawInput: string | Record<string, unknown> =
      typeof body.rawOutput === "string"
        ? body.rawOutput
        : {
            ...(body.newCareerMemories !== undefined
              ? { newCareerMemories: body.newCareerMemories }
              : {}),
            ...(body.tailoredResume !== undefined
              ? { tailoredResume: body.tailoredResume }
              : {}),
            ...(typeof body.assistantReply === "string"
              ? { assistantReply: body.assistantReply }
              : {}),
          };

    // Strict schema validation + locked-field gate BEFORE any database writes
    const validated = parseAndValidateWebAiImport(rawInput, {
      baseStructured,
      selectedSections,
      selectedKeywords,
      job,
      verifiedMemories,
      onePageTarget,
    });

    const saveMemories = body.saveMemories !== false;
    const defaultStatus: CareerMemoryStatus | undefined =
      body.memoryStatus === "draft" || body.memoryStatus === "verified"
        ? body.memoryStatus
        : undefined;

    const savedMemories: CareerMemoryRecord[] = [];
    if (saveMemories && validated.newCareerMemories.length > 0) {
      for (const payload of validated.newCareerMemories) {
        const created = await createCareerMemory(
          {
            ...payload,
            status: defaultStatus ?? payload.status,
          },
          { supabase }
        );
        savedMemories.push(created);
      }
    }

    const applyResume = parseApplyResumeConfig(body.applyResume);
    let savedProfile: CloudResumeProfile | null = null;
    let profiles: CloudResumeProfile[] | undefined;
    let activeProfileId: string | null | undefined;
    let profileSynced = false;

    if (applyResume.mode !== "none" && validated.tailoredResume) {
      const markdown =
        validated.tailoredMarkdown ||
        serializeStructuredResumeToMarkdown(validated.tailoredResume);
      const resumeName =
        applyResume.name ||
        (job?.title && job?.company
          ? `${job.title} — ${job.company}`
          : "Tailored Resume (Web AI)");
      const targetRole = applyResume.targetRole || job?.title || "";

      if (applyResume.mode === "update" && applyResume.profileId) {
        savedProfile = await updateResumeProfileRecord(
          applyResume.profileId,
          {
            ...(applyResume.name ? { name: applyResume.name } : {}),
            ...(targetRole ? { targetRole } : {}),
            content: markdown,
            structuredContent: validated.tailoredResume,
            parsedSkills: [...validated.tailoredResume.skills],
            ...(applyResume.setActive !== undefined
              ? { isActive: applyResume.setActive }
              : {}),
            hasUserEdits: true,
          },
          { supabase: resumeSupabase }
        );
      } else if (applyResume.mode === "override" && applyResume.profileId) {
        savedProfile = await overrideResumeProfileRecord(
          applyResume.profileId,
          {
            name: resumeName,
            targetRole,
            content: markdown,
            structuredContent: validated.tailoredResume,
            parsedSkills: [...validated.tailoredResume.skills],
            isActive: applyResume.setActive ?? true,
            hasUserEdits: true,
          },
          { supabase: resumeSupabase }
        );
      } else {
        savedProfile = await createResumeProfileRecord(
          {
            name: resumeName,
            targetRole,
            content: markdown,
            structuredContent: validated.tailoredResume,
            parsedSkills: [...validated.tailoredResume.skills],
            isActive: applyResume.setActive ?? true,
            hasUserEdits: true,
          },
          { supabase: resumeSupabase }
        );
      }

      if (applyResume.syncToProfile && savedProfile) {
        await syncResumeProfileToCandidateProfile(savedProfile.id, {
          supabase: resumeSupabase,
        });
        profileSynced = true;
      }

      const listed = await listResumeProfiles({ supabase: resumeSupabase });
      profiles = listed.profiles;
      activeProfileId = listed.activeProfileId;
    }

    const status = savedMemories.length > 0 || savedProfile ? 201 : 200;
    return NextResponse.json(
      {
        savedMemories,
        tailoredResume: validated.tailoredResume,
        tailoredMarkdown: validated.tailoredMarkdown,
        resumeChanges: validated.resumeChanges,
        assistantReply: validated.assistantReply,
        warnings: validated.warnings,
        lockedFieldViolations: validated.lockedFieldViolations,
        ...(savedProfile ? { savedProfile, profiles, activeProfileId, profileSynced } : {}),
      },
      { status }
    );
  } catch (error) {
    return mapImportError(error);
  }
}
