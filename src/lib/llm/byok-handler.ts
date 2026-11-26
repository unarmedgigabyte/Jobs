import { NextRequest, NextResponse } from "next/server";
import { EncryptionConfigError } from "@/lib/encryption";
import {
  ByokAuthError,
  ByokPersistenceError,
  ByokValidationError,
  deleteByokCredentials,
  getByokStatus,
  saveByokCredentials,
  type ByokServiceDeps,
} from "./byok-service";

function mapByokErrorToResponse(error: unknown): NextResponse {
  if (error instanceof ByokAuthError) {
    return NextResponse.json({ error: error.message }, { status: 401 });
  }
  if (error instanceof ByokValidationError) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  if (error instanceof EncryptionConfigError) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (error instanceof ByokPersistenceError) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  console.error("BYOK API error:", error);
  return NextResponse.json(
    {
      error:
        error instanceof Error
          ? error.message
          : "Unexpected error processing BYOK request.",
    },
    { status: 500 }
  );
}

export async function handleGetByok(
  _request: NextRequest,
  deps: ByokServiceDeps = {}
): Promise<NextResponse> {
  try {
    const status = await getByokStatus(deps);
    return NextResponse.json(status, { status: 200 });
  } catch (error) {
    return mapByokErrorToResponse(error);
  }
}

export async function handleSaveByok(
  request: NextRequest,
  deps: ByokServiceDeps = {}
): Promise<NextResponse> {
  try {
    let parsed: unknown;
    try {
      parsed = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Request body must be valid JSON." },
        { status: 400 }
      );
    }

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return NextResponse.json(
        { error: "Request body must be a JSON object." },
        { status: 400 }
      );
    }

    const body = parsed as Record<string, unknown>;
    const status = await saveByokCredentials(
      {
        provider: body.provider,
        model: body.model,
        apiKey: body.apiKey,
      },
      deps
    );
    return NextResponse.json(status, { status: 200 });
  } catch (error) {
    return mapByokErrorToResponse(error);
  }
}

export async function handleDeleteByok(
  request: NextRequest,
  deps: ByokServiceDeps = {}
): Promise<NextResponse> {
  try {
    const providerParam = request.nextUrl?.searchParams?.get("provider") ?? undefined;
    const status = await deleteByokCredentials(
      { provider: providerParam || undefined },
      deps
    );
    return NextResponse.json(status, { status: 200 });
  } catch (error) {
    return mapByokErrorToResponse(error);
  }
}
