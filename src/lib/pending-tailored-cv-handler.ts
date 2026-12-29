import { NextRequest, NextResponse } from "next/server";
import {
  authenticateExtensionRequest,
  extensionJson,
  type ExtensionAuthDeps,
} from "@/lib/extension-auth";
import {
  acceptPendingTailoredCv,
  buildTailoredReviewUrl,
  dismissPendingTailoredCv,
  getLatestPendingTailoredCv,
  PendingTailoredCvAuthError,
  PendingTailoredCvNotFoundError,
  PendingTailoredCvPersistenceError,
  PendingTailoredCvSlotLimitError,
  PendingTailoredCvValidationError,
  uploadExtensionTailoredCvForUser,
  type PendingTailoredCvDeps,
} from "@/lib/pending-tailored-cv";
import {
  ResumeProfileAuthError,
  ResumeProfileNotFoundError,
  ResumeProfileValidationError,
} from "@/lib/resume-profiles";
import {
  CareerMemoryAuthError,
  CareerMemoryValidationError,
} from "@/lib/career-memory";

const MAX_PENDING_UPLOAD_BYTES = 1024 * 1024;

function resolveRequestOrigin(request: NextRequest): string {
  const forwardedHost = request.headers.get("x-forwarded-host");
  const forwardedProto = request.headers.get("x-forwarded-proto") || "https";
  if (forwardedHost) {
    return `${forwardedProto}://${forwardedHost}`.replace(/\/+$/, "");
  }
  try {
    return new URL(request.url).origin;
  } catch {
    return "";
  }
}

/**
 * Authenticated Browser Extension endpoint (`POST /api/extension/pending-tailored-cv`).
 * Validates Web AI JSON output, preserves locked biographical/contact fields, and:
 * - When fewer than 5 Resume Profile slots are used (or `overrideProfileId` is given),
 *   saves directly into `resume_profiles`, syncs career fields to `profiles`, and persists
 *   verified Experience Stories into `career_memories`, returning `201` + `reviewUrl`.
 * - When all 5 Resume Profile slots are full, stores the validated payload for the 5-slot
 *   overwrite picker without mutating existing profiles and returns `409` with `needsSlotSelection: true`.
 */
export async function handlePostExtensionPendingTailoredCv(
  request: NextRequest,
  deps: ExtensionAuthDeps = {}
): Promise<NextResponse> {
  const authResult = await authenticateExtensionRequest(request, deps);
  if (!authResult.ok) return authResult.response;

  const { auth, supabase } = authResult;

  if (Number(request.headers.get("content-length") || 0) > MAX_PENDING_UPLOAD_BYTES) {
    return extensionJson(
      request,
      { error: "Uploaded tailored CV payload is too large." },
      413
    );
  }

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Invalid JSON");
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return extensionJson(
      request,
      { error: "Request body must be a JSON object." },
      400
    );
  }

  const origin = resolveRequestOrigin(request);

  try {
    const result = await uploadExtensionTailoredCvForUser(
      auth.userId,
      { body },
      { supabase }
    );

    if (result.status === "slot_selection_required") {
      const slotPickerUrl = `${origin}/dashboard?slotPicker=${encodeURIComponent(result.pending.id)}`;
      return extensionJson(
        request,
        {
          ok: false,
          saved: false,
          needsSlotSelection: true,
          code: "RESUME_PROFILE_LIMIT_REACHED",
          message:
            "All 5 Resume Profile slots are full. Choose which CV slot to replace in FlowFRU.",
          maxProfiles: result.maxProfiles,
          profiles: result.profiles,
          activeProfileId: result.activeProfileId,
          pending: result.pending,
          memoryCount: result.memoryCount,
          warnings: result.warnings,
          lockedFieldViolations: result.lockedFieldViolations,
          reviewUrl: slotPickerUrl,
        },
        409
      );
    }

    const reviewUrl = buildTailoredReviewUrl({
      origin,
      profileId: result.savedProfile.id,
      baseProfileId: result.baseProfileId,
      jobPostingId: result.jobPostingId,
      jobTitle: result.jobTitle,
      jobCompany: result.jobCompany,
      jobUrl: result.jobUrl,
    });

    return extensionJson(
      request,
      {
        ok: true,
        saved: true,
        needsSlotSelection: false,
        message: "Tailored CV saved",
        savedProfile: result.savedProfile,
        ...(result.overriddenProfileId
          ? { overriddenProfileId: result.overriddenProfileId }
          : {}),
        profiles: result.profiles,
        activeProfileId: result.activeProfileId,
        maxProfiles: result.maxProfiles,
        profileSynced: result.profileSynced,
        syncedCareer: result.syncedCareer,
        savedMemories: result.savedMemories,
        memoryCount: result.memoryCount,
        resumeChanges: result.resumeChanges,
        assistantReply: result.assistantReply,
        warnings: result.warnings,
        lockedFieldViolations: result.lockedFieldViolations,
        reviewUrl,
      },
      201
    );
  } catch (err) {
    if (err instanceof PendingTailoredCvValidationError) {
      return extensionJson(request, { error: err.message }, 400);
    }
    if (err instanceof PendingTailoredCvPersistenceError) {
      return extensionJson(request, { error: err.message }, 500);
    }
    console.error("Extension tailored CV upload error:", err);
    return extensionJson(
      request,
      { error: "Unexpected error saving tailored CV." },
      500
    );
  }
}

function mapPendingWebError(error: unknown): NextResponse {
  if (
    error instanceof PendingTailoredCvAuthError ||
    error instanceof ResumeProfileAuthError ||
    error instanceof CareerMemoryAuthError
  ) {
    return NextResponse.json({ error: error.message }, { status: 401 });
  }
  if (
    error instanceof PendingTailoredCvValidationError ||
    error instanceof ResumeProfileValidationError ||
    error instanceof CareerMemoryValidationError
  ) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  if (
    error instanceof PendingTailoredCvNotFoundError ||
    error instanceof ResumeProfileNotFoundError
  ) {
    return NextResponse.json({ error: error.message }, { status: 404 });
  }
  if (error instanceof PendingTailoredCvSlotLimitError) {
    return NextResponse.json(
      {
        error: error.message,
        code: error.code,
        maxProfiles: error.maxProfiles,
        profiles: error.profiles,
        activeProfileId: error.activeProfileId,
      },
      { status: 409 }
    );
  }
  console.error("Pending tailored CV API error:", error);
  return NextResponse.json(
    {
      error:
        error instanceof Error
          ? error.message
          : "Unexpected error managing pending tailored CVs.",
    },
    { status: 500 }
  );
}

/**
 * Authenticated FlowFRU web endpoint (`GET /api/pending-tailored-cv`) returning
 * the latest pending tailored CV waiting for the signed-in candidate's Yes/No confirmation.
 */
export async function handleGetPendingTailoredCv(
  _request: Request,
  deps: PendingTailoredCvDeps = {}
): Promise<NextResponse> {
  try {
    const result = await getLatestPendingTailoredCv(deps);
    return NextResponse.json(
      {
        pending: result.pending,
        pendingCount: result.pendingCount,
        ...(result.profiles ? { profiles: result.profiles } : {}),
        ...(result.activeProfileId !== undefined
          ? { activeProfileId: result.activeProfileId }
          : {}),
      },
      {
        status: 200,
        headers: { "Cache-Control": "no-store" },
      }
    );
  } catch (error) {
    return mapPendingWebError(error);
  }
}

async function readOptionalJsonObject(
  request: Request
): Promise<Record<string, unknown>> {
  const raw = await request.text();
  if (!raw.trim()) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new PendingTailoredCvValidationError("Request body must be valid JSON.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new PendingTailoredCvValidationError("Request body must be a JSON object.");
  }
  return parsed as Record<string, unknown>;
}

/**
 * Authenticated FlowFRU web endpoint (`POST /api/pending-tailored-cv/[id]/accept`)
 * implementing 1-click Yes activation (with optional 5-slot `overrideProfileId`).
 */
export async function handleAcceptPendingTailoredCv(
  request: Request,
  id: string,
  deps: PendingTailoredCvDeps = {}
): Promise<NextResponse> {
  try {
    const body = await readOptionalJsonObject(request);
    const result = await acceptPendingTailoredCv(
      id,
      {
        overrideProfileId:
          typeof body.overrideProfileId === "string"
            ? body.overrideProfileId
            : undefined,
        name: typeof body.name === "string" ? body.name : undefined,
        targetRole:
          typeof body.targetRole === "string" ? body.targetRole : undefined,
      },
      deps
    );
    return NextResponse.json(result, {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return mapPendingWebError(error);
  }
}

/**
 * Authenticated FlowFRU web endpoint (`DELETE /api/pending-tailored-cv/[id]`)
 * implementing 1-click No dismissal without mutating Resume Profiles, Candidate Profile,
 * or Career Memory.
 */
export async function handleDismissPendingTailoredCv(
  _request: Request,
  id: string,
  deps: PendingTailoredCvDeps = {}
): Promise<NextResponse> {
  try {
    const result = await dismissPendingTailoredCv(id, deps);
    return NextResponse.json(result, {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return mapPendingWebError(error);
  }
}
