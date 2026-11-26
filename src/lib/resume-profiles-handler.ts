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
  requireResumeProfilesUser,
  resolveResumeProfilesSupabase,
  updateResumeProfileRecord,
  type ResumeProfilesDeps,
} from "@/lib/resume-profiles";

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

    const profile = duplicateFromId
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
            parsedSkills: Array.isArray(body.parsedSkills)
              ? (body.parsedSkills as string[])
              : undefined,
            isActive: typeof body.isActive === "boolean" ? body.isActive : undefined,
            isMaster: typeof body.isMaster === "boolean" ? body.isMaster : undefined,
          },
          { supabase }
        );

    const list = await listResumeProfiles({ supabase });
    return NextResponse.json(
      {
        profile,
        profiles: list.profiles,
        activeProfileId: list.activeProfileId,
        maxProfiles: MAX_RESUME_PROFILES,
      },
      { status: 201 }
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

    const profile = await updateResumeProfileRecord(
      id,
      {
        name: typeof body.name === "string" ? body.name : undefined,
        targetRole: typeof body.targetRole === "string" ? body.targetRole : undefined,
        content: typeof body.content === "string" ? body.content : undefined,
        parsedSkills: Array.isArray(body.parsedSkills)
          ? (body.parsedSkills as string[])
          : undefined,
        isActive: typeof body.isActive === "boolean" ? body.isActive : undefined,
        isMaster: typeof body.isMaster === "boolean" ? body.isMaster : undefined,
      },
      { supabase }
    );

    const list = await listResumeProfiles({ supabase });
    return NextResponse.json(
      {
        profile,
        profiles: list.profiles,
        activeProfileId: list.activeProfileId,
        maxProfiles: MAX_RESUME_PROFILES,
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
