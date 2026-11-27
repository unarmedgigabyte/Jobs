import { NextResponse } from "next/server";
import {
  MAX_RESUME_PROFILES,
  ResumeProfileAuthError,
  ResumeProfileCapError,
  ResumeProfileNotFoundError,
  ResumeProfileValidationError,
  createResumeProfileRecord,
  deleteResumeProfileRecord,
  duplicateResumeProfileRecord,
  getResumeProfileRecord,
  listResumeProfiles,
  overrideResumeProfileRecord,
  requireResumeProfilesUser,
  resolveResumeProfilesSupabase,
  syncResumeProfileToCandidateProfile,
  updateResumeProfileRecord,
  type ProfileSyncResult,
  type ResumeProfilesDeps,
} from "@/lib/resume-profiles";
import type { StructuredResumeContent } from "@/lib/structured-resume";

function mapResumeProfileErrorToResponse(error: unknown): NextResponse {
  if (error instanceof ResumeProfileAuthError) {
    return NextResponse.json({ error: error.message }, { status: 401 });
  }
  if (error instanceof ResumeProfileValidationError) {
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
  console.error("Resume profiles API error:", error);
  return NextResponse.json(
    {
      error:
        error instanceof Error
          ? error.message
          : "Unexpected error managing Resume Profiles.",
    },
    { status: 500 }
  );
}

export async function handleListResumeProfiles(
  _request: Request,
  deps: ResumeProfilesDeps = {}
): Promise<NextResponse> {
  try {
    const result = await listResumeProfiles(deps);
    return NextResponse.json(
      {
        profiles: result.profiles,
        activeProfileId: result.activeProfileId,
        maxProfiles: MAX_RESUME_PROFILES,
      },
      { status: 200 }
    );
  } catch (error) {
    return mapResumeProfileErrorToResponse(error);
  }
}

async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    throw new ResumeProfileValidationError("Request body must be valid JSON.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ResumeProfileValidationError("Request body must be a JSON object.");
  }
  return parsed as Record<string, unknown>;
}

function readStructuredContent(body: Record<string, unknown>): StructuredResumeContent | undefined {
  if (body.structuredContent === undefined) return undefined;
  return body.structuredContent as StructuredResumeContent;
}

type ResumeProfilesSupabase = Awaited<ReturnType<typeof resolveResumeProfilesSupabase>>;
type ResumeProfileRecord = Awaited<ReturnType<typeof getResumeProfileRecord>>;

/**
 * Shared tail of create/override/update: optionally syncs the saved Resume
 * Profile to the Candidate Profile, then returns the refreshed profile list.
 */
async function respondWithProfileList(
  supabase: ResumeProfilesSupabase,
  profile: ResumeProfileRecord,
  syncToProfile: boolean,
  status: number,
  extra: Record<string, unknown> = {}
): Promise<NextResponse> {
  let syncResult: ProfileSyncResult | null = null;
  if (syncToProfile) {
    syncResult = await syncResumeProfileToCandidateProfile(profile.id, { supabase });
  }

  const list = await listResumeProfiles({ supabase });
  return NextResponse.json(
    {
      profile,
      profiles: list.profiles,
      activeProfileId: list.activeProfileId,
      maxProfiles: MAX_RESUME_PROFILES,
      ...extra,
      ...(syncResult
        ? { profileSynced: true, syncedCareer: syncResult.syncedCareer }
        : {}),
    },
    { status }
  );
}

export async function handleCreateResumeProfile(
  request: Request,
  deps: ResumeProfilesDeps = {}
): Promise<NextResponse> {
  try {
    const supabase = await resolveResumeProfilesSupabase(deps);
    await requireResumeProfilesUser(supabase);
    const body = await readJsonBody(request);

    const duplicateFromId =
      typeof body.duplicateFromId === "string" ? body.duplicateFromId.trim() : "";
    const overrideProfileId =
      typeof body.overrideProfileId === "string" ? body.overrideProfileId.trim() : "";
    const syncToProfile = body.syncToProfile === true;

    const isOverride = Boolean(overrideProfileId);
    const profile = isOverride
      ? await overrideResumeProfileRecord(
          overrideProfileId,
          {
            name: typeof body.name === "string" ? body.name : "",
            targetRole: typeof body.targetRole === "string" ? body.targetRole : undefined,
            content: typeof body.content === "string" ? body.content : undefined,
            structuredContent: readStructuredContent(body),
            parsedSkills: Array.isArray(body.parsedSkills)
              ? (body.parsedSkills as string[])
              : undefined,
            isActive: typeof body.isActive === "boolean" ? body.isActive : undefined,
            isMaster: typeof body.isMaster === "boolean" ? body.isMaster : undefined,
          },
          { supabase }
        )
      : duplicateFromId
        ? await duplicateResumeProfileRecord(
            duplicateFromId,
            {
              name: typeof body.name === "string" ? body.name : undefined,
              isActive: typeof body.isActive === "boolean" ? body.isActive : undefined,
            },
            { supabase }
          )
        : await createResumeProfileRecord(
            {
              name: typeof body.name === "string" ? body.name : "",
              targetRole: typeof body.targetRole === "string" ? body.targetRole : undefined,
              content: typeof body.content === "string" ? body.content : undefined,
              structuredContent: readStructuredContent(body),
              parsedSkills: Array.isArray(body.parsedSkills)
                ? (body.parsedSkills as string[])
                : undefined,
              isActive: typeof body.isActive === "boolean" ? body.isActive : undefined,
              isMaster: typeof body.isMaster === "boolean" ? body.isMaster : undefined,
            },
            { supabase }
          );

    return await respondWithProfileList(
      supabase,
      profile,
      syncToProfile,
      isOverride ? 200 : 201,
      isOverride ? { overriddenProfileId: overrideProfileId } : {}
    );
  } catch (error) {
    return mapResumeProfileErrorToResponse(error);
  }
}

export async function handleGetResumeProfile(
  _request: Request,
  id: string,
  deps: ResumeProfilesDeps = {}
): Promise<NextResponse> {
  try {
    const profile = await getResumeProfileRecord(id, deps);
    return NextResponse.json({ profile }, { status: 200 });
  } catch (error) {
    return mapResumeProfileErrorToResponse(error);
  }
}

export async function handleUpdateResumeProfile(
  request: Request,
  id: string,
  deps: ResumeProfilesDeps = {}
): Promise<NextResponse> {
  try {
    const supabase = await resolveResumeProfilesSupabase(deps);
    await requireResumeProfilesUser(supabase);
    const body = await readJsonBody(request);
    const syncToProfile = body.syncToProfile === true;

    const profile = await updateResumeProfileRecord(
      id,
      {
        name: typeof body.name === "string" ? body.name : undefined,
        targetRole: typeof body.targetRole === "string" ? body.targetRole : undefined,
        content: typeof body.content === "string" ? body.content : undefined,
        structuredContent: readStructuredContent(body),
        parsedSkills: Array.isArray(body.parsedSkills)
          ? (body.parsedSkills as string[])
          : undefined,
        isActive: typeof body.isActive === "boolean" ? body.isActive : undefined,
        isMaster: typeof body.isMaster === "boolean" ? body.isMaster : undefined,
      },
      { supabase }
    );

    return await respondWithProfileList(supabase, profile, syncToProfile, 200);
  } catch (error) {
    return mapResumeProfileErrorToResponse(error);
  }
}

export async function handleSyncResumeToProfile(
  _request: Request,
  id: string,
  deps: ResumeProfilesDeps = {}
): Promise<NextResponse> {
  try {
    const result = await syncResumeProfileToCandidateProfile(id, deps);
    return NextResponse.json(
      {
        profileSynced: true,
        resumeProfileId: result.resumeProfileId,
        headline: result.headline,
        syncedCareer: result.syncedCareer,
      },
      { status: 200 }
    );
  } catch (error) {
    return mapResumeProfileErrorToResponse(error);
  }
}

export async function handleDeleteResumeProfile(
  _request: Request,
  id: string,
  deps: ResumeProfilesDeps = {}
): Promise<NextResponse> {
  try {
    const result = await deleteResumeProfileRecord(id, deps);
    return NextResponse.json(
      {
        deletedId: result.deletedId,
        profiles: result.profiles,
        activeProfileId: result.activeProfileId,
        maxProfiles: MAX_RESUME_PROFILES,
      },
      { status: 200 }
    );
  } catch (error) {
    return mapResumeProfileErrorToResponse(error);
  }
}
