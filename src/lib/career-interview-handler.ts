import { NextResponse } from "next/server";
import {
  CareerInterviewAuthError,
  CareerInterviewByokError,
  CareerInterviewNotFoundError,
  CareerInterviewProviderError,
  CareerInterviewStateError,
  CareerInterviewValidationError,
  createCareerInterviewSession,
  deleteCareerInterviewSession,
  executeCareerInterviewTurn,
  getCareerInterviewSession,
  isCareerInterviewSessionStatus,
  listCareerInterviewSessions,
  updateCareerInterviewSession,
  type CareerInterviewDeps,
  type ListCareerInterviewSessionsFilters,
} from "@/lib/career-interview";

function mapCareerInterviewErrorToResponse(error: unknown): NextResponse {
  if (error instanceof CareerInterviewAuthError) {
    return NextResponse.json({ error: error.message }, { status: 401 });
  }
  if (error instanceof CareerInterviewValidationError) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  if (error instanceof CareerInterviewNotFoundError) {
    return NextResponse.json({ error: error.message }, { status: 404 });
  }
  if (error instanceof CareerInterviewStateError) {
    return NextResponse.json({ error: error.message }, { status: 409 });
  }
  if (error instanceof CareerInterviewByokError) {
    return NextResponse.json({ error: error.message }, { status: 422 });
  }
  if (error instanceof CareerInterviewProviderError) {
    return NextResponse.json(
      { error: error.message },
      { status: error.status }
    );
  }
  console.error("Career Interview API error:", error);
  return NextResponse.json(
    {
      error:
        error instanceof Error
          ? error.message
          : "Unexpected error managing Career Interview session.",
    },
    { status: 500 }
  );
}

async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    throw new CareerInterviewValidationError("Request body must be valid JSON.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new CareerInterviewValidationError(
      "Request body must be a JSON object."
    );
  }
  return parsed as Record<string, unknown>;
}

export async function handleListCareerInterviewSessions(
  request: Request,
  deps: CareerInterviewDeps = {}
): Promise<NextResponse> {
  try {
    const url = new URL(request.url);
    const statusParam = url.searchParams.get("status")?.trim() || undefined;
    const jobPostingIdParam =
      url.searchParams.get("jobPostingId")?.trim() || undefined;

    const filters: ListCareerInterviewSessionsFilters = {};
    if (statusParam) {
      if (!isCareerInterviewSessionStatus(statusParam)) {
        throw new CareerInterviewValidationError(
          'status filter must be "active", "paused", or "completed".'
        );
      }
      filters.status = statusParam;
    }
    if (jobPostingIdParam) {
      filters.jobPostingId = jobPostingIdParam;
    }

    const sessions = await listCareerInterviewSessions(filters, deps);
    return NextResponse.json({ sessions }, { status: 200 });
  } catch (error) {
    return mapCareerInterviewErrorToResponse(error);
  }
}

export async function handleCreateCareerInterviewSession(
  request: Request,
  deps: CareerInterviewDeps = {}
): Promise<NextResponse> {
  try {
    const body = await readJsonBody(request);
    const detail = await createCareerInterviewSession(
      {
        mode: body.mode,
        focusKind: body.focusKind,
        jobPostingId: body.jobPostingId,
        targetRoleOrProject: body.targetRoleOrProject,
        linkedCompany: body.linkedCompany,
        linkedRole: body.linkedRole,
        jobTitle: body.jobTitle,
        jobCompany: body.jobCompany,
        missingKeywords: body.missingKeywords,
        unquantifiedBullets: body.unquantifiedBullets,
      },
      deps
    );
    return NextResponse.json(detail, { status: 201 });
  } catch (error) {
    return mapCareerInterviewErrorToResponse(error);
  }
}

export async function handleGetCareerInterviewSession(
  _request: Request,
  id: string,
  deps: CareerInterviewDeps = {}
): Promise<NextResponse> {
  try {
    const detail = await getCareerInterviewSession(id, deps);
    return NextResponse.json(detail, { status: 200 });
  } catch (error) {
    return mapCareerInterviewErrorToResponse(error);
  }
}

export async function handleUpdateCareerInterviewSession(
  request: Request,
  id: string,
  deps: CareerInterviewDeps = {}
): Promise<NextResponse> {
  try {
    const body = await readJsonBody(request);
    const detail = await updateCareerInterviewSession(
      id,
      {
        status: body.status,
        targetRoleOrProject: body.targetRoleOrProject,
      },
      deps
    );
    return NextResponse.json(detail, { status: 200 });
  } catch (error) {
    return mapCareerInterviewErrorToResponse(error);
  }
}

export async function handleDeleteCareerInterviewSession(
  _request: Request,
  id: string,
  deps: CareerInterviewDeps = {}
): Promise<NextResponse> {
  try {
    const result = await deleteCareerInterviewSession(id, deps);
    return NextResponse.json({ deletedId: result.deletedId }, { status: 200 });
  } catch (error) {
    return mapCareerInterviewErrorToResponse(error);
  }
}

export async function handleCareerInterviewTurn(
  request: Request,
  id: string,
  deps: CareerInterviewDeps = {}
): Promise<NextResponse> {
  try {
    const body = await readJsonBody(request);
    const result = await executeCareerInterviewTurn(
      id,
      {
        message: body.message,
        provider: body.provider,
        model: body.model,
      },
      deps
    );
    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    return mapCareerInterviewErrorToResponse(error);
  }
}
