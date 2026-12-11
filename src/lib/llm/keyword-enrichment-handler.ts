import { NextRequest, NextResponse } from "next/server";
import { EncryptionConfigError } from "@/lib/encryption";
import { extractJobKeywords } from "@/lib/scoring";
import type { JobPosting } from "@/lib/types";
import {
  ByokAuthError,
  ByokNotConfiguredError,
  ByokPersistenceError,
  ByokValidationError,
  requireByokUser,
  resolveAuthorizedByokProvider,
  resolveByokSupabase,
  type ByokSupabaseClient,
} from "./byok-service";
import {
  invokeProviderCompletion,
  isTimeoutError,
  LLM_REQUEST_TIMEOUT_MS,
} from "./generate-handler";
import {
  buildKeywordEnrichmentPrompt,
  KEYWORD_ENRICHMENT_SYSTEM_PROMPT,
  parseGroundedEnrichedKeywords,
  type KeywordEnrichmentResponse,
} from "./keyword-enrichment";

export interface EnrichKeywordsDeps {
  supabase?: ByokSupabaseClient;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/**
 * Authenticated endpoint (`POST /api/tailoring/enrich-keywords`) that layers optional
 * LLM keyword enrichment on top of FlowFRU's $0 deterministic baseline when the user
 * has an active AI Connection. Falls back cleanly to the deterministic baseline with
 * `usedLlm: false` when no AI Connection is configured.
 */
export async function handleEnrichKeywords(
  request: NextRequest,
  deps: EnrichKeywordsDeps = {}
): Promise<NextResponse> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? Math.min(LLM_REQUEST_TIMEOUT_MS, 25_000);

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

  const job: Partial<JobPosting> =
    body.job && typeof body.job === "object"
      ? (body.job as Partial<JobPosting>)
      : {};

  const baselineKeywords = extractJobKeywords(job);

  // If no AI Connection is configured, return the $0 deterministic baseline cleanly
  let resolvedByok;
  try {
    resolvedByok = await resolveAuthorizedByokProvider({
      supabase,
      userId: user.id,
      requestedProvider: body.provider,
      requestedModel: body.model,
    });
  } catch (error) {
    if (error instanceof ByokNotConfiguredError) {
      const payload: KeywordEnrichmentResponse = {
        usedLlm: false,
        baselineKeywords,
        enrichedKeywords: [],
      };
      return NextResponse.json(payload, { status: 200 });
    }
    if (error instanceof ByokValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (
      error instanceof EncryptionConfigError ||
      error instanceof ByokPersistenceError
    ) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json(
      { error: "Unable to resolve AI Connection credentials." },
      { status: 500 }
    );
  }

  const { provider, model, apiKey, baseUrl } = resolvedByok;
  const prompt = buildKeywordEnrichmentPrompt(job, baselineKeywords);

  try {
    const signal = AbortSignal.timeout(timeoutMs);
    const completion = await invokeProviderCompletion({
      provider,
      apiKey,
      model,
      baseUrl,
      systemPrompt: KEYWORD_ENRICHMENT_SYSTEM_PROMPT,
      messages: [{ role: "user", content: prompt }],
      temperature: 0.1,
      maxTokens: 350,
      cacheSystemPrompt: false,
      fetchImpl,
      signal,
    });

    if (!completion.ok || !completion.payload) {
      return NextResponse.json(
        {
          error:
            completion.error ||
            `Keyword enrichment provider error (${completion.status})`,
        },
        { status: completion.status }
      );
    }

    const enrichedKeywords = parseGroundedEnrichedKeywords(
      completion.payload.content,
      job,
      baselineKeywords
    );

    const payload: KeywordEnrichmentResponse = {
      usedLlm: true,
      baselineKeywords,
      enrichedKeywords,
      provider: completion.payload.provider,
      model: completion.payload.model,
    };
    return NextResponse.json(payload, { status: 200 });
  } catch (error) {
    if (isTimeoutError(error)) {
      return NextResponse.json(
        { error: "AI keyword enrichment timed out. Deterministic keywords remain active." },
        { status: 504 }
      );
    }
    const message =
      error instanceof Error ? error.message : "Failed to enrich keywords.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
