import { NextRequest, NextResponse } from "next/server";
import { EncryptionConfigError } from "@/lib/encryption";
import {
  listCareerMemories,
  type CareerMemoryRecord,
  type CareerMemorySupabaseClient,
} from "@/lib/career-memory";
import { normalizeStructuredResume } from "@/lib/structured-resume";
import type { JobPosting, ResumeProfile } from "@/lib/types";
import {
  ALLOWED_LLM_MODELS,
  ALLOWED_LLM_PROVIDERS,
  isAllowedModel,
  isAllowedProvider,
  resolveCurrentModelId,
  type LLMCompletionRequest,
  type LLMCompletionResponse,
  type LLMProvider,
} from "../types";
import {
  ByokAuthError,
  ByokPersistenceError,
  loadDecryptedByokCredentialsForUser,
  requireByokUser,
  resolveByokSupabase,
  type ByokSupabaseClient,
} from "../byok-service";
import {
  invokeProviderCompletion,
  isTimeoutError,
  LLM_REQUEST_TIMEOUT_MS,
} from "../generate-handler";
import {
  sanitizeSelectedSections,
  type TailorableSectionKey,
  type TailoringChatMessage,
} from "../tailoring-drawer-session";
import { runTailoringHarness } from "./harness";
import type { TailoringDepth } from "./types";

export interface RunTailoringHarnessDeps {
  supabase?: ByokSupabaseClient;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

class HarnessUpstreamError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "HarnessUpstreamError";
    this.status = status;
  }
}

async function loadVerifiedCareerMemoriesSafe(
  supabase: ByokSupabaseClient
): Promise<CareerMemoryRecord[]> {
  try {
    return await listCareerMemories(
      { status: "verified" },
      { supabase: supabase as unknown as CareerMemorySupabaseClient }
    );
  } catch {
    return [];
  }
}

/**
 * Authenticated server-side endpoint (`POST /api/tailoring/run`) that runs FlowFRU's
 * unified Tailoring Harness (`Quick Rewrite` `maxTurns = 1` + `Deep Tailor` `maxTurns <= 4`),
 * loading the user's encrypted BYOK Key and `verified` Career Memories strictly on the server.
 */
export async function handleRunTailoringHarness(
  request: NextRequest,
  deps: RunTailoringHarnessDeps = {}
): Promise<NextResponse> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? LLM_REQUEST_TIMEOUT_MS;

  let supabase: ByokSupabaseClient;
  let user: { id: string; email: string };
  try {
    supabase = await resolveByokSupabase({ supabase: deps.supabase });
    user = await requireByokUser(supabase);
  } catch (error) {
    if (error instanceof ByokAuthError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    const parsed = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return NextResponse.json(
        { error: "Request body must be a JSON object." },
        { status: 400 }
      );
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON." },
      { status: 400 }
    );
  }

  const modeRaw = body.mode;
  const mode: TailoringDepth = modeRaw === "deep" ? "deep" : "quick";

  const baseStructured = normalizeStructuredResume(body.baseStructured);
  if (!baseStructured) {
    return NextResponse.json(
      { error: "baseStructured must be a valid structured Resume Profile." },
      { status: 400 }
    );
  }

  const rawSelectedSections = Array.isArray(body.selectedSections)
    ? (body.selectedSections as TailorableSectionKey[])
    : [];
  const selectedSections = sanitizeSelectedSections(rawSelectedSections);
  if (selectedSections.length === 0) {
    return NextResponse.json(
      { error: "Select at least one section to tailor before generating." },
      { status: 400 }
    );
  }

  const selectedKeywords = Array.isArray(body.selectedKeywords)
    ? body.selectedKeywords.filter((k): k is string => typeof k === "string")
    : [];

  const rawProfile =
    body.baseProfile && typeof body.baseProfile === "object"
      ? (body.baseProfile as Record<string, unknown>)
      : {};
  const baseProfile: Pick<
    ResumeProfile,
    "id" | "name" | "targetRole" | "content" | "parsedSkills"
  > = {
    id: typeof rawProfile.id === "string" ? rawProfile.id : "resume-base",
    name: typeof rawProfile.name === "string" ? rawProfile.name : "Base Resume",
    targetRole:
      typeof rawProfile.targetRole === "string" ? rawProfile.targetRole : "",
    content: typeof rawProfile.content === "string" ? rawProfile.content : "",
    parsedSkills: Array.isArray(rawProfile.parsedSkills)
      ? rawProfile.parsedSkills.filter((s): s is string => typeof s === "string")
      : baseStructured.skills,
  };

  const job: Partial<JobPosting> =
    body.job && typeof body.job === "object"
      ? (body.job as Partial<JobPosting>)
      : {};

  // Validate optional provider/model override (never accept plaintext apiKey from client)
  const requestedProviderRaw = body.provider;
  if (
    requestedProviderRaw !== undefined &&
    requestedProviderRaw !== null &&
    requestedProviderRaw !== "" &&
    !isAllowedProvider(requestedProviderRaw)
  ) {
    return NextResponse.json(
      {
        error: `Unsupported LLM provider. Allowed providers: ${ALLOWED_LLM_PROVIDERS.join(", ")}.`,
      },
      { status: 400 }
    );
  }
  const requestedProvider = isAllowedProvider(requestedProviderRaw)
    ? requestedProviderRaw
    : undefined;

  let stored;
  try {
    stored = await loadDecryptedByokCredentialsForUser(supabase, user.id);
  } catch (error) {
    if (
      error instanceof EncryptionConfigError ||
      error instanceof ByokPersistenceError
    ) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json(
      { error: "Unable to load encrypted BYOK credentials." },
      { status: 500 }
    );
  }

  if (!stored) {
    return NextResponse.json(
      {
        error:
          "No BYOK Key configured on your account. Click Connect to your LLM inside Customize Resume to save an encrypted Anthropic, OpenAI, or Google Gemini API key.",
      },
      { status: 422 }
    );
  }

  const provider: LLMProvider = requestedProvider ?? stored.activeProvider;
  const providerCreds = stored.providers[provider];
  if (!providerCreds?.apiKey) {
    return NextResponse.json(
      {
        error: `No BYOK Key configured for ${provider}. Click Connect to your LLM inside Customize Resume to save your encrypted ${provider} API key.`,
      },
      { status: 422 }
    );
  }

  const requestedModelRaw = body.model;
  let model: string;
  if (
    requestedModelRaw !== undefined &&
    requestedModelRaw !== null &&
    requestedModelRaw !== ""
  ) {
    if (!isAllowedModel(provider, requestedModelRaw)) {
      return NextResponse.json(
        {
          error: `Model is not in the allowlist for ${provider}. Allowed models: ${ALLOWED_LLM_MODELS[provider].join(", ")}.`,
        },
        { status: 400 }
      );
    }
    model = requestedModelRaw;
  } else {
    model = resolveCurrentModelId(provider, providerCreds.model);
  }

  // Strictly load verified Career Memories server-side (RLS-scoped to user.id)
  const verifiedMemories = await loadVerifiedCareerMemoriesSafe(supabase);

  const additionalNotes =
    typeof body.additionalNotes === "string" ? body.additionalNotes : undefined;
  const tweakInstruction =
    typeof body.tweakInstruction === "string" ? body.tweakInstruction : undefined;
  const tweakHistory = Array.isArray(body.tweakHistory)
    ? (body.tweakHistory as TailoringChatMessage[])
    : undefined;

  const scoringOptions =
    body.scoringOptions && typeof body.scoringOptions === "object"
      ? (body.scoringOptions as {
          candidateCitizenship?: string | null;
          secondaryCitizenship?: string | null;
        })
      : undefined;

  const completeLlm = async (
    llmReq: LLMCompletionRequest
  ): Promise<LLMCompletionResponse> => {
    const signal = AbortSignal.timeout(timeoutMs);
    const result = await invokeProviderCompletion({
      provider,
      apiKey: providerCreds.apiKey,
      model,
      messages: llmReq.messages,
      systemPrompt: llmReq.systemPrompt,
      temperature: llmReq.temperature ?? 0.35,
      maxTokens: llmReq.maxTokens ?? 3000,
      cacheSystemPrompt: llmReq.cacheSystemPrompt ?? true,
      fetchImpl,
      signal,
    });

    if (!result.ok || !result.payload) {
      throw new HarnessUpstreamError(
        result.error || `LLM provider error (${result.status})`,
        result.status
      );
    }
    return result.payload;
  };

  try {
    const result = await runTailoringHarness(
      {
        mode,
        baseProfile,
        baseStructured,
        job,
        selectedKeywords,
        selectedSections,
        careerMemories: verifiedMemories,
        additionalNotes,
        tweakInstruction,
        tweakHistory,
        provider,
        model,
      },
      {
        completeLlm,
        scoringOptions: scoringOptions
          ? {
              candidateCitizenship: scoringOptions.candidateCitizenship ?? undefined,
              secondaryCitizenship: scoringOptions.secondaryCitizenship ?? undefined,
            }
          : undefined,
      }
    );

    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    if (error instanceof HarnessUpstreamError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status }
      );
    }
    if (isTimeoutError(error)) {
      return NextResponse.json(
        {
          error: `LLM provider request timed out after ${Math.round(timeoutMs / 1000)} seconds. Please try again.`,
        },
        { status: 504 }
      );
    }
    const message =
      error instanceof Error
        ? error.message
        : "Failed to run Tailoring Harness.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
