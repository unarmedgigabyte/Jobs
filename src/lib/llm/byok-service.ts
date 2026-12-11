import type { Json, TableInsert, TableRow, TableUpdate } from "@/lib/db-types";
import {
  decryptField,
  encryptField,
  EncryptionConfigError,
  isEncryptedField,
} from "@/lib/encryption";
import { createClient } from "@/lib/supabase/server";
import {
  ALLOWED_LLM_MODELS,
  ALLOWED_LLM_PROVIDERS,
  DIRECT_PROVIDER_LABELS,
  createEmptyByokStatus,
  detectDirectProviderFromApiKey,
  getDefaultModelForProvider,
  getProviderDisplayLabel,
  isAllowedModel,
  isAllowedProvider,
  isDirectProvider,
  maskApiKey,
  resolveCurrentModelId,
  type ByokStatusResponse,
  type LLMProvider,
  type StoredByokCredentials,
  type StoredProviderCredentials,
} from "./types";
import {
  validateCustomOpenAiBaseUrl,
  type CustomOpenAiDnsLookup,
} from "./custom-openai-url";

export class ByokAuthError extends Error {
  constructor(message = "Authentication required to manage BYOK credentials.") {
    super(message);
    this.name = "ByokAuthError";
  }
}

export class ByokValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ByokValidationError";
  }
}

export class ByokNotConfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ByokNotConfiguredError";
  }
}

export class ByokPersistenceError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ByokPersistenceError";
  }
}

export interface SupabaseErrorLike {
  code?: string;
  message: string;
}

export interface SupabaseResultLike<T> {
  data: T | null;
  error: SupabaseErrorLike | null;
}

export interface ByokSupabaseClient {
  auth: {
    getUser: () => Promise<{
      data: { user: { id: string; email?: string | null } | null };
      error: unknown;
    }>;
  };
  from(table: "users"): {
    select(columns?: string): {
      eq(column: string, value: unknown): {
        maybeSingle(): PromiseLike<SupabaseResultLike<TableRow<"users">>>;
      };
    };
    upsert(
      values: TableInsert<"users"> | TableInsert<"users">[],
      options?: { onConflict?: string }
    ): PromiseLike<SupabaseResultLike<unknown>>;
    update(values: TableUpdate<"users">): {
      eq(column: string, value: unknown): PromiseLike<SupabaseResultLike<unknown>>;
    };
  };
}

export interface ByokServiceDeps {
  supabase?: ByokSupabaseClient;
  isProduction?: boolean;
  dnsLookup?: CustomOpenAiDnsLookup;
}

export async function resolveByokSupabase(
  deps: ByokServiceDeps = {}
): Promise<ByokSupabaseClient> {
  if (deps.supabase) return deps.supabase;
  return (await createClient()) as unknown as ByokSupabaseClient;
}

export async function requireByokUser(
  supabase: ByokSupabaseClient
): Promise<{ id: string; email: string }> {
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (error || !user) {
    throw new ByokAuthError();
  }
  return {
    id: user.id,
    email: user.email?.trim() || `${user.id}@users.flowfru.local`,
  };
}

function isProviderEntryConfigured(
  provider: LLMProvider,
  entry: StoredProviderCredentials | undefined
): boolean {
  if (!entry) return false;
  if (provider === "custom_openai") {
    return Boolean(entry.baseUrl?.trim());
  }
  return Boolean(entry.apiKey?.trim());
}

function parseStoredByokJson(raw: string): StoredByokCredentials | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    const obj = parsed as Record<string, unknown>;

    const providers: StoredByokCredentials["providers"] = {};
    const rawProviders =
      obj.providers && typeof obj.providers === "object"
        ? (obj.providers as Record<string, unknown>)
        : {};

    for (const provider of ALLOWED_LLM_PROVIDERS) {
      const entry = rawProviders[provider];
      if (!entry || typeof entry !== "object") continue;
      const entryObj = entry as Record<string, unknown>;
      const apiKey = typeof entryObj.apiKey === "string" ? entryObj.apiKey.trim() : "";
      const baseUrl =
        typeof entryObj.baseUrl === "string" ? entryObj.baseUrl.trim() : "";
      const model = resolveCurrentModelId(provider, entryObj.model);
      if (provider === "custom_openai") {
        if (baseUrl) {
          providers[provider] = { apiKey, model, baseUrl };
        }
      } else if (apiKey) {
        providers[provider] = { apiKey, model };
      }
    }

    const configuredProviders = ALLOWED_LLM_PROVIDERS.filter((p) =>
      isProviderEntryConfigured(p, providers[p])
    );
    if (configuredProviders.length === 0) {
      return null;
    }

    const activeProvider =
      isAllowedProvider(obj.activeProvider) &&
      isProviderEntryConfigured(obj.activeProvider, providers[obj.activeProvider])
        ? obj.activeProvider
        : configuredProviders[0];

    return {
      activeProvider,
      providers,
    };
  } catch {
    return null;
  }
}

export function sanitizeByokStatus(
  stored: StoredByokCredentials | null
): ByokStatusResponse {
  const status = createEmptyByokStatus();
  if (!stored) return status;

  for (const provider of ALLOWED_LLM_PROVIDERS) {
    const entry = stored.providers[provider];
    if (isProviderEntryConfigured(provider, entry)) {
      status.providers[provider] = {
        configured: true,
        model: resolveCurrentModelId(provider, entry?.model),
        maskedKey: entry?.apiKey ? maskApiKey(entry.apiKey) : null,
        ...(provider === "custom_openai"
          ? { baseUrl: entry?.baseUrl ?? null }
          : {}),
      };
    }
  }

  const activeEntry = stored.providers[stored.activeProvider];
  if (isProviderEntryConfigured(stored.activeProvider, activeEntry)) {
    status.configured = true;
    status.activeProvider = stored.activeProvider;
    status.activeProviderLabel = getProviderDisplayLabel(stored.activeProvider);
    status.activeModel = status.providers[stored.activeProvider].model;
    status.maskedKey = status.providers[stored.activeProvider].maskedKey;
  }

  return status;
}

/**
 * Server-only helper that decrypts the authenticated user's BYOK credentials
 * from `users.byok_credentials_encrypted`.
 */
export async function loadDecryptedByokCredentialsForUser(
  supabase: ByokSupabaseClient,
  userId: string
): Promise<StoredByokCredentials | null> {
  const { data, error } = await supabase
    .from("users")
    .select("id, byok_credentials_encrypted")
    .eq("id", userId)
    .maybeSingle();

  if (error) {
    throw new ByokPersistenceError(
      `Failed to read BYOK credentials: ${error.message}`,
      { cause: error }
    );
  }

  const encrypted = data?.byok_credentials_encrypted;
  if (!encrypted) return null;
  if (!isEncryptedField(encrypted)) {
    return null;
  }

  try {
    const plaintext = decryptField(encrypted);
    return parseStoredByokJson(plaintext);
  } catch (err) {
    if (err instanceof EncryptionConfigError) {
      throw err;
    }
    throw new ByokPersistenceError(
      "Stored BYOK credentials could not be decrypted. Please save your BYOK Key again.",
      { cause: err }
    );
  }
}

export interface ResolveAuthorizedByokProviderParams {
  supabase: ByokSupabaseClient;
  userId: string;
  requestedProvider?: unknown;
  requestedModel?: unknown;
  missingAccountMessage?: string;
  missingProviderMessage?: (provider: LLMProvider) => string;
  isProduction?: boolean;
  dnsLookup?: CustomOpenAiDnsLookup;
}

export interface ResolvedByokProvider {
  provider: LLMProvider;
  model: string;
  apiKey: string;
  baseUrl?: string;
}

/**
 * Shared server-only helper that validates optional provider/model overrides,
 * decrypts the authenticated user's stored BYOK credentials (never trusting
 * client-supplied API keys), and returns the allowlisted provider, model, and
 * decrypted API key.
 */
export async function resolveAuthorizedByokProvider(
  params: ResolveAuthorizedByokProviderParams
): Promise<ResolvedByokProvider> {
  const { supabase, userId, requestedProvider: rawProvider, requestedModel: rawModel } =
    params;

  if (
    rawProvider !== undefined &&
    rawProvider !== null &&
    rawProvider !== "" &&
    !isAllowedProvider(rawProvider)
  ) {
    throw new ByokValidationError(
      `Unsupported LLM provider. Allowed providers: ${ALLOWED_LLM_PROVIDERS.join(", ")}.`
    );
  }

  const requestedProvider: LLMProvider | undefined = isAllowedProvider(rawProvider)
    ? rawProvider
    : undefined;

  const hasRequestedModel =
    rawModel !== undefined && rawModel !== null && rawModel !== "";
  const normalizedRequestedModel =
    typeof rawModel === "string" ? rawModel.trim() : rawModel;

  // Fail fast with 400 when caller explicitly supplied both provider and disallowed model
  if (
    requestedProvider &&
    hasRequestedModel &&
    !isAllowedModel(requestedProvider, normalizedRequestedModel)
  ) {
    throw new ByokValidationError(
      `Model is not in the allowlist for ${requestedProvider}. Allowed models: ${ALLOWED_LLM_MODELS[requestedProvider].join(", ")}.`
    );
  }

  let stored: StoredByokCredentials | null;
  try {
    stored = await loadDecryptedByokCredentialsForUser(supabase, userId);
  } catch (error) {
    if (
      error instanceof EncryptionConfigError ||
      error instanceof ByokPersistenceError
    ) {
      throw error;
    }
    throw new ByokPersistenceError("Unable to load encrypted BYOK credentials.", {
      cause: error,
    });
  }

  if (!stored) {
    throw new ByokNotConfiguredError(
      params.missingAccountMessage ??
        "No AI Connection configured on your account. Paste a Google Gemini, Anthropic, or OpenAI API key in AI Connection settings."
    );
  }

  const provider: LLMProvider = requestedProvider ?? stored.activeProvider;
  const providerCreds = stored.providers[provider];

  if (!isProviderEntryConfigured(provider, providerCreds)) {
    throw new ByokNotConfiguredError(
      params.missingProviderMessage
        ? params.missingProviderMessage(provider)
        : `No AI Connection configured for ${provider}. Open AI Connection settings to configure ${provider}.`
    );
  }

  let validatedBaseUrl: string | undefined;
  if (provider === "custom_openai") {
    const urlCheck = await validateCustomOpenAiBaseUrl(providerCreds?.baseUrl, {
      isProduction: params.isProduction,
      dnsLookup: params.dnsLookup,
    });
    if (!urlCheck.ok) {
      throw new ByokValidationError(urlCheck.error);
    }
    validatedBaseUrl = urlCheck.baseUrl;
  }

  const model = hasRequestedModel
    ? normalizedRequestedModel
    : resolveCurrentModelId(provider, providerCreds?.model);

  if (!isAllowedModel(provider, model)) {
    throw new ByokValidationError(
      `Model is not in the allowlist for ${provider}. Allowed models: ${ALLOWED_LLM_MODELS[provider].join(", ")}.`
    );
  }

  return {
    provider,
    model,
    apiKey: providerCreds?.apiKey ?? "",
    ...(validatedBaseUrl ? { baseUrl: validatedBaseUrl } : {}),
  };
}

export async function getByokStatus(
  deps: ByokServiceDeps = {}
): Promise<ByokStatusResponse> {
  const supabase = await resolveByokSupabase(deps);
  const user = await requireByokUser(supabase);
  const stored = await loadDecryptedByokCredentialsForUser(supabase, user.id);
  return sanitizeByokStatus(stored);
}

export interface SaveByokInput {
  provider?: unknown;
  model?: unknown;
  apiKey?: unknown;
  baseUrl?: unknown;
}

export async function saveByokCredentials(
  input: SaveByokInput,
  deps: ByokServiceDeps = {}
): Promise<ByokStatusResponse> {
  const supabase = await resolveByokSupabase(deps);
  const user = await requireByokUser(supabase);

  const providedApiKey =
    typeof input.apiKey === "string" ? input.apiKey.trim() : "";

  // Load any existing credentials so users can switch models/providers or keep keys per provider
  let existing: StoredByokCredentials | null = null;
  try {
    existing = await loadDecryptedByokCredentialsForUser(supabase, user.id);
  } catch (err) {
    if (err instanceof EncryptionConfigError) {
      throw err;
    }
    existing = null;
  }

  const rawProviderProvided =
    input.provider !== undefined &&
    input.provider !== null &&
    !(typeof input.provider === "string" && !input.provider.trim());

  let provider: LLMProvider;
  if (rawProviderProvided) {
    if (input.provider === "openrouter") {
      throw new ByokValidationError(
        "OpenRouter is no longer supported. Paste a direct API key from Google Gemini (AIza...), Anthropic (sk-ant-...), or OpenAI (sk-proj-... / sk-...)."
      );
    }
    if (!isAllowedProvider(input.provider)) {
      throw new ByokValidationError(
        `Invalid LLM provider. Supported providers: ${ALLOWED_LLM_PROVIDERS.join(", ")}.`
      );
    }
    provider = input.provider;
    if (isDirectProvider(provider) && providedApiKey) {
      const detected = detectDirectProviderFromApiKey(providedApiKey);
      if (!detected.ok) {
        throw new ByokValidationError(detected.error);
      }
      if (detected.provider !== provider) {
        throw new ByokValidationError(
          `This API key belongs to ${detected.providerLabel}, not ${DIRECT_PROVIDER_LABELS[provider]}. Paste a matching key or let FlowFRU auto-detect the provider.`
        );
      }
    }
  } else if (providedApiKey) {
    const detected = detectDirectProviderFromApiKey(providedApiKey);
    if (!detected.ok) {
      throw new ByokValidationError(detected.error);
    }
    provider = detected.provider;
  } else if (existing?.activeProvider) {
    provider = existing.activeProvider;
  } else {
    throw new ByokValidationError(
      "Paste an API key from Google Gemini (AIza...), Anthropic (sk-ant-...), or OpenAI (sk-proj-... / sk-...)."
    );
  }

  const requestedModel =
    input.model === undefined || input.model === null || input.model === ""
      ? getDefaultModelForProvider(provider)
      : typeof input.model === "string"
        ? input.model.trim()
        : input.model;

  if (!isAllowedModel(provider, requestedModel)) {
    throw new ByokValidationError(
      `Model is not allowlisted for ${provider}. Allowed models: ${ALLOWED_LLM_MODELS[provider].join(", ")}.`
    );
  }

  const effectiveApiKey =
    input.apiKey === null
      ? ""
      : providedApiKey || existing?.providers[provider]?.apiKey || "";

  let validatedBaseUrl: string | undefined;
  if (provider === "custom_openai") {
    const providedBaseUrl =
      typeof input.baseUrl === "string" ? input.baseUrl.trim() : "";
    const effectiveBaseUrl =
      providedBaseUrl || existing?.providers.custom_openai?.baseUrl || "";
    const urlCheck = await validateCustomOpenAiBaseUrl(effectiveBaseUrl, {
      isProduction: deps.isProduction,
      dnsLookup: deps.dnsLookup,
    });
    if (!urlCheck.ok) {
      throw new ByokValidationError(urlCheck.error);
    }
    validatedBaseUrl = urlCheck.baseUrl;
  } else if (!effectiveApiKey) {
    throw new ByokValidationError(
      `An API key is required to configure ${provider}.`
    );
  }

  const nextStored: StoredByokCredentials = {
    activeProvider: provider,
    providers: {
      ...(existing?.providers ?? {}),
      [provider]: {
        apiKey: effectiveApiKey,
        model: requestedModel,
        ...(validatedBaseUrl ? { baseUrl: validatedBaseUrl } : {}),
      },
    },
  };

  // Strict server-side envelope encryption — throws EncryptionConfigError if ENCRYPTION_MASTER_KEY is missing/invalid
  const encryptedEnvelope = encryptField(JSON.stringify(nextStored)) as unknown as Json;

  const { error } = await supabase.from("users").upsert(
    {
      id: user.id,
      email: user.email,
      byok_credentials_encrypted: encryptedEnvelope,
    },
    { onConflict: "id" }
  );

  if (error) {
    throw new ByokPersistenceError(
      `Failed to save encrypted BYOK credentials: ${error.message}`,
      { cause: error }
    );
  }

  return sanitizeByokStatus(nextStored);
}

export async function deleteByokCredentials(
  options: { provider?: unknown } = {},
  deps: ByokServiceDeps = {}
): Promise<ByokStatusResponse> {
  const supabase = await resolveByokSupabase(deps);
  const user = await requireByokUser(supabase);

  if (options.provider !== undefined && options.provider !== null && options.provider !== "") {
    if (!isAllowedProvider(options.provider)) {
      throw new ByokValidationError(
        `Invalid LLM provider. Supported providers: ${ALLOWED_LLM_PROVIDERS.join(", ")}.`
      );
    }

    const existing = await loadDecryptedByokCredentialsForUser(supabase, user.id);
    if (existing) {
      const nextProviders = { ...existing.providers };
      delete nextProviders[options.provider];
      const remaining = ALLOWED_LLM_PROVIDERS.filter((p) =>
        isProviderEntryConfigured(p, nextProviders[p])
      );
      if (remaining.length > 0) {
        const nextStored: StoredByokCredentials = {
          activeProvider: remaining.includes(existing.activeProvider)
            ? existing.activeProvider
            : remaining[0],
          providers: nextProviders,
        };
        const encryptedEnvelope = encryptField(
          JSON.stringify(nextStored)
        ) as unknown as Json;
        const { error } = await supabase.from("users").upsert(
          {
            id: user.id,
            email: user.email,
            byok_credentials_encrypted: encryptedEnvelope,
          },
          { onConflict: "id" }
        );
        if (error) {
          throw new ByokPersistenceError(
            `Failed to update BYOK credentials: ${error.message}`,
            { cause: error }
          );
        }
        return sanitizeByokStatus(nextStored);
      }
    }
  }

  const { error } = await supabase.from("users").upsert(
    {
      id: user.id,
      email: user.email,
      byok_credentials_encrypted: null,
    },
    { onConflict: "id" }
  );

  if (error) {
    throw new ByokPersistenceError(
      `Failed to clear BYOK credentials: ${error.message}`,
      { cause: error }
    );
  }

  return createEmptyByokStatus();
}
