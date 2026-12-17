import { NextRequest, NextResponse } from "next/server";
import {
  authenticateExtensionRequest,
  extensionJson,
  type ExtensionAuthDeps,
} from "@/lib/extension-auth";
import {
  acceptPendingTailoredCv,
  createPendingTailoredCvForUser,
  dismissPendingTailoredCv,
  getLatestPendingTailoredCv,
  PendingTailoredCvAuthError,
  PendingTailoredCvNotFoundError,
  PendingTailoredCvPersistenceError,
  PendingTailoredCvSlotLimitError,
  PendingTailoredCvValidationError,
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

/**
 * Authenticated Browser Extension endpoint (`POST /api/extension/pending-tailored-cv`).
 * Validates Web AI JSON output, preserves locked biographical/contact fields, and
 * persists a user-scoped pending tailored CV without mutating Resume Profiles,
 * Candidate Profile, or Career Memory.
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

  try {
    const result = await createPendingTailoredCvForUser(
      auth.userId,
      { body },
      { supabase }
    );

    return extensionJson(
      request,
      {
        ok: true,
        message: "CV info saved",
        pending: result.pending,
        memoryCount: result.memoryCount,
        warnings: result.warnings,
        lockedFieldViolations: result.lockedFieldViolations,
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
    console.error("Extension pending tailored CV upload error:", err);
    return extensionJson(
      request,
      { error: "Unexpected error saving pending tailored CV." },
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
