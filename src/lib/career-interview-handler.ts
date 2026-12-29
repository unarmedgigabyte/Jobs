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
        baseProfileId: body.baseProfileId,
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

function wantsSseStream(request: Request, body: Record<string, unknown>): boolean {
  if (body.stream === true) return true;
  const accept = request.headers.get("accept") ?? "";
  if (accept.includes("text/event-stream")) return true;
  try {
    const url = new URL(request.url);
    return url.searchParams.get("stream") === "1";
  } catch {
    return false;
  }
}

function formatSseEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

export async function handleCareerInterviewTurn(
  request: Request,
  id: string,
  deps: CareerInterviewDeps = {}
): Promise<Response> {
  try {
    const body = await readJsonBody(request);
    const streamMode = wantsSseStream(request, body);

    if (!streamMode) {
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
    }

    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (event: string, data: unknown) => {
          controller.enqueue(encoder.encode(formatSseEvent(event, data)));
        };

        try {
          send("status", { stage: "thinking" });
          const result = await executeCareerInterviewTurn(
            id,
            {
              message: body.message,
              provider: body.provider,
              model: body.model,
            },
            deps,
            {
              onToken: (delta) => {
                send("token", { text: delta });
              },
            }
          );
          send("done", result);
        } catch (err) {
          const errRes = mapCareerInterviewErrorToResponse(err);
          const errBody = await errRes.json().catch(() => ({
            error: "Unexpected error during Career Interview turn.",
          }));
          send("error", {
            error:
              typeof (errBody as { error?: unknown }).error === "string"
                ? (errBody as { error: string }).error
                : "Career Interview turn failed.",
            status: errRes.status,
          });
        } finally {
          controller.close();
        }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  } catch (error) {
    return mapCareerInterviewErrorToResponse(error);
  }
}
