import { NextRequest, NextResponse } from "next/server";
import { EncryptionConfigError } from "@/lib/encryption";
import {
  ALLOWED_LLM_MODELS,
  ALLOWED_LLM_PROVIDERS,
  DIRECT_PROVIDER_LABELS,
  detectDirectProviderFromApiKey,
  getDefaultModelForProvider,
  getProviderDisplayLabel,
  isAllowedModel,
  isAllowedProvider,
  isDirectProvider,
  type LLMProvider,
} from "./types";
import {
  ByokAuthError,
  ByokPersistenceError,
  ByokValidationError,
  deleteByokCredentials,
  getByokStatus,
  loadDecryptedByokCredentialsForUser,
  requireByokUser,
  resolveByokSupabase,
  saveByokCredentials,
  type ByokServiceDeps,
} from "./byok-service";
import {
  invokeProviderCompletion,
  isOpenAiReasoningOrGpt5Model,
  isTimeoutError,
} from "./generate-handler";
import { validateCustomOpenAiBaseUrl } from "./custom-openai-url";

export const BYOK_TEST_TIMEOUT_MS = 15_000;

export interface TestByokDeps extends ByokServiceDeps {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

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
        baseUrl: body.baseUrl,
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

/**
 * Authenticated live provider connection check (`POST /api/byok/test`).
 * Verifies either a candidate plaintext `apiKey` (before persisting) or the
 * user's server-side encrypted BYOK Key decrypted from Supabase.
 */
export async function handleTestByok(
  request: NextRequest,
  deps: TestByokDeps = {}
): Promise<NextResponse> {
  try {
    const supabase = await resolveByokSupabase(deps);
    const user = await requireByokUser(supabase);

    let parsed: unknown;
    try {
      parsed = await request.json();
    } catch {
      return NextResponse.json(
        { ok: false, error: "Request body must be valid JSON." },
        { status: 400 }
      );
    }

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return NextResponse.json(
        { ok: false, error: "Request body must be a JSON object." },
        { status: 400 }
      );
    }

    const body = parsed as Record<string, unknown>;
    const candidateApiKey =
      typeof body.apiKey === "string" ? body.apiKey.trim() : "";
    const candidateBaseUrl =
      typeof body.baseUrl === "string" ? body.baseUrl.trim() : "";

    const rawProviderProvided =
      body.provider !== undefined &&
      body.provider !== null &&
      !(typeof body.provider === "string" && !body.provider.trim());

    let stored = null;
    let provider: LLMProvider;

    if (rawProviderProvided) {
      if (body.provider === "openrouter") {
        return NextResponse.json(
          {
            ok: false,
            error:
              "OpenRouter is no longer supported. Paste a direct API key from Google Gemini (AIza...), Anthropic (sk-ant-...), or OpenAI (sk-proj-... / sk-...).",
          },
          { status: 400 }
        );
      }
      if (!isAllowedProvider(body.provider)) {
        return NextResponse.json(
          {
            ok: false,
            error: `Invalid LLM provider. Supported providers: ${ALLOWED_LLM_PROVIDERS.join(", ")}.`,
          },
          { status: 400 }
        );
      }
      provider = body.provider;
      if (isDirectProvider(provider) && candidateApiKey) {
        const detected = detectDirectProviderFromApiKey(candidateApiKey);
        if (!detected.ok) {
          return NextResponse.json(
            { ok: false, error: detected.error, code: detected.code },
            { status: 400 }
          );
        }
        if (detected.provider !== provider) {
          return NextResponse.json(
            {
              ok: false,
              error: `This API key belongs to ${detected.providerLabel}, not ${DIRECT_PROVIDER_LABELS[provider]}. Paste a matching key or let FlowFRU auto-detect the provider.`,
            },
            { status: 400 }
          );
        }
      }
    } else if (candidateApiKey) {
      const detected = detectDirectProviderFromApiKey(candidateApiKey);
      if (!detected.ok) {
        return NextResponse.json(
          { ok: false, error: detected.error, code: detected.code },
          { status: 400 }
        );
      }
      provider = detected.provider;
    } else {
      stored = await loadDecryptedByokCredentialsForUser(supabase, user.id);
      if (!stored?.activeProvider) {
        return NextResponse.json(
          {
            ok: false,
            error:
              "No AI Connection configured yet. Paste a Google Gemini (AIza...), Anthropic (sk-ant-...), or OpenAI (sk-proj-... / sk-...) API key to test.",
          },
          { status: 422 }
        );
      }
      provider = stored.activeProvider;
    }

    if (
      !stored &&
      (!candidateApiKey ||
        (provider === "custom_openai" && !candidateBaseUrl) ||
        body.model === undefined ||
        body.model === null ||
        body.model === "")
    ) {
      stored = await loadDecryptedByokCredentialsForUser(supabase, user.id);
    }

    const providerLabel = getProviderDisplayLabel(provider);

    const storedProviderCreds = stored?.providers[provider];
    const requestedModel =
      body.model !== undefined && body.model !== null && body.model !== ""
        ? typeof body.model === "string"
          ? body.model.trim()
          : body.model
        : storedProviderCreds?.model ?? getDefaultModelForProvider(provider);

    if (!isAllowedModel(provider, requestedModel)) {
      return NextResponse.json(
        {
          ok: false,
          error: `Model is not allowlisted for ${provider}. Allowed models: ${ALLOWED_LLM_MODELS[provider].join(", ")}.`,
        },
        { status: 400 }
      );
    }

    let validatedBaseUrl: string | undefined;
    if (provider === "custom_openai") {
      const effectiveBaseUrl = candidateBaseUrl || storedProviderCreds?.baseUrl || "";
      const urlCheck = await validateCustomOpenAiBaseUrl(effectiveBaseUrl, {
        isProduction: deps.isProduction,
        dnsLookup: deps.dnsLookup,
      });
      if (!urlCheck.ok) {
        return NextResponse.json(
          { ok: false, error: urlCheck.error },
          { status: 400 }
        );
      }
      validatedBaseUrl = urlCheck.baseUrl;
    }

    const effectiveApiKey = candidateApiKey || storedProviderCreds?.apiKey || "";
    if (!effectiveApiKey && provider !== "custom_openai") {
      return NextResponse.json(
        {
          ok: false,
          error: `No BYOK Key configured for ${provider}. Paste your ${provider} API key to test the connection.`,
        },
        { status: 422 }
      );
    }

    const fetchImpl = deps.fetchImpl ?? fetch;
    const timeoutMs = deps.timeoutMs ?? BYOK_TEST_TIMEOUT_MS;
    const startedAt = Date.now();

    try {
      const signal = AbortSignal.timeout(timeoutMs);
      const maxTokens = isOpenAiReasoningOrGpt5Model(provider, requestedModel)
        ? 128
        : 20;

      const result = await invokeProviderCompletion({
        provider,
        apiKey: effectiveApiKey,
        model: requestedModel,
        ...(validatedBaseUrl ? { baseUrl: validatedBaseUrl } : {}),
        messages: [
          { role: "user", content: "Respond strictly with the single word: OK" },
        ],
        temperature: 0,
        maxTokens,
        fetchImpl,
        signal,
      });

      const latencyMs = Math.max(0, Date.now() - startedAt);

      if (!result.ok) {
        // Never return 401 for upstream key errors (401 is reserved for FlowFRU auth)
        const mappedStatus =
          result.status === 429
            ? 429
            : result.status >= 500
              ? 502
              : 422;
        return NextResponse.json(
          {
            ok: false,
            provider,
            providerLabel,
            model: requestedModel,
            error:
              result.error ||
              `Connection to ${providerLabel} (${requestedModel}) failed with status ${result.status}.`,
          },
          { status: mappedStatus }
        );
      }

      return NextResponse.json(
        {
          ok: true,
          provider,
          providerLabel,
          model: requestedModel,
          latencyMs,
          message: `Connected successfully to ${providerLabel} (${requestedModel}).`,
        },
        { status: 200 }
      );
    } catch (error: unknown) {
      if (isTimeoutError(error)) {
        return NextResponse.json(
          {
            ok: false,
            provider,
            providerLabel,
            model: requestedModel,
            error: `Connection test to ${providerLabel} timed out after ${Math.round(timeoutMs / 1000)} seconds. Please check your key or try again.`,
          },
          { status: 504 }
        );
      }
      console.error("AI Connection test error:", error);
      return NextResponse.json(
        {
          ok: false,
          provider,
          providerLabel,
          model: requestedModel,
          error: `Could not reach ${providerLabel}. Please check your network and try again.`,
        },
        { status: 502 }
      );
    }
  } catch (error) {
    return mapByokErrorToResponse(error);
  }
}
