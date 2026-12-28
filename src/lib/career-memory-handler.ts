import { NextResponse } from "next/server";
import {
  CareerMemoryAuthError,
  CareerMemoryNotFoundError,
  CareerMemoryValidationError,
  createCareerMemory,
  deleteCareerMemory,
  getCareerMemoryById,
  isCareerMemoryKind,
  isCareerMemoryStatus,
  listCareerMemories,
  updateCareerMemory,
  verifyCareerMemoriesBatch,
  type CareerMemoryDeps,
  type CareerMemoryFilters,
} from "@/lib/career-memory";

function mapCareerMemoryErrorToResponse(error: unknown): NextResponse {
  if (error instanceof CareerMemoryAuthError) {
    return NextResponse.json({ error: error.message }, { status: 401 });
  }
  if (error instanceof CareerMemoryValidationError) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  if (error instanceof CareerMemoryNotFoundError) {
    return NextResponse.json({ error: error.message }, { status: 404 });
  }
  console.error("Career Memory API error:", error);
  return NextResponse.json(
    {
      error:
        error instanceof Error
          ? error.message
          : "Unexpected error managing Career Memory.",
    },
    { status: 500 }
  );
}

async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    throw new CareerMemoryValidationError("Request body must be valid JSON.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new CareerMemoryValidationError("Request body must be a JSON object.");
  }
  return parsed as Record<string, unknown>;
}

export async function handleListCareerMemories(
  request: Request,
  deps: CareerMemoryDeps = {}
): Promise<NextResponse> {
  try {
    const url = new URL(request.url);
    const kindParam = url.searchParams.get("kind")?.trim() || undefined;
    const statusParam = url.searchParams.get("status")?.trim() || undefined;
    const skillParam = url.searchParams.get("skill")?.trim() || undefined;
    const searchParam = url.searchParams.get("search")?.trim() || undefined;

    const filters: CareerMemoryFilters = {};
    if (kindParam) {
      if (!isCareerMemoryKind(kindParam)) {
        throw new CareerMemoryValidationError(
          'kind filter must be "experience_story" or "reusable_answer".'
        );
      }
      filters.kind = kindParam;
    }
    if (statusParam) {
      if (!isCareerMemoryStatus(statusParam)) {
        throw new CareerMemoryValidationError(
          'status filter must be "draft" or "verified".'
        );
      }
      filters.status = statusParam;
    }
    if (skillParam) filters.skill = skillParam;
    if (searchParam) filters.search = searchParam;

    const memories = await listCareerMemories(filters, deps);
    return NextResponse.json({ memories }, { status: 200 });
  } catch (error) {
    return mapCareerMemoryErrorToResponse(error);
  }
}

export async function handleCreateCareerMemory(
  request: Request,
  deps: CareerMemoryDeps = {}
): Promise<NextResponse> {
  try {
    const body = await readJsonBody(request);
    const memory = await createCareerMemory(
      {
        kind: body.kind,
        title: body.title,
        linkedCompany: body.linkedCompany,
        linkedRole: body.linkedRole,
        summary: body.summary,
        metrics: body.metrics,
        extraNotes: body.extraNotes,
        extra_notes: body.extra_notes,
        context: body.context,
        actionsAndDecisions: body.actionsAndDecisions,
        questionPrompt: body.questionPrompt,
        answer: body.answer,
        verifiedMetrics: body.verifiedMetrics,
        skills: body.skills,
        autoExtractSkills:
          typeof body.autoExtractSkills === "boolean"
            ? body.autoExtractSkills
            : undefined,
        provenance: body.provenance,
        status: body.status,
      },
      deps
    );
    return NextResponse.json({ memory }, { status: 201 });
  } catch (error) {
    return mapCareerMemoryErrorToResponse(error);
  }
}

export async function handleGetCareerMemory(
  _request: Request,
  id: string,
  deps: CareerMemoryDeps = {}
): Promise<NextResponse> {
  try {
    const memory = await getCareerMemoryById(id, deps);
    return NextResponse.json({ memory }, { status: 200 });
  } catch (error) {
    return mapCareerMemoryErrorToResponse(error);
  }
}

export async function handleUpdateCareerMemory(
  request: Request,
  id: string,
  deps: CareerMemoryDeps = {}
): Promise<NextResponse> {
  try {
    const body = await readJsonBody(request);
    const memory = await updateCareerMemory(
      id,
      {
        kind: body.kind,
        title: body.title,
        linkedCompany: body.linkedCompany,
        linkedRole: body.linkedRole,
        summary: body.summary,
        metrics: body.metrics,
        extraNotes: body.extraNotes,
        extra_notes: body.extra_notes,
        context: body.context,
        actionsAndDecisions: body.actionsAndDecisions,
        questionPrompt: body.questionPrompt,
        answer: body.answer,
        verifiedMetrics: body.verifiedMetrics,
        skills: body.skills,
        autoExtractSkills:
          typeof body.autoExtractSkills === "boolean"
            ? body.autoExtractSkills
            : undefined,
        provenance: body.provenance,
        status: body.status,
      },
      deps
    );
    return NextResponse.json({ memory }, { status: 200 });
  } catch (error) {
    return mapCareerMemoryErrorToResponse(error);
  }
}

export async function handleDeleteCareerMemory(
  _request: Request,
  id: string,
  deps: CareerMemoryDeps = {}
): Promise<NextResponse> {
  try {
    const result = await deleteCareerMemory(id, deps);
    return NextResponse.json({ deletedId: result.deletedId }, { status: 200 });
  } catch (error) {
    return mapCareerMemoryErrorToResponse(error);
  }
}

export async function handleVerifyCareerMemoriesBatch(
  request: Request,
  deps: CareerMemoryDeps = {}
): Promise<NextResponse> {
  try {
    const body = await readJsonBody(request);
    const result = await verifyCareerMemoriesBatch(body.ids, deps);
    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    return mapCareerMemoryErrorToResponse(error);
  }
}
