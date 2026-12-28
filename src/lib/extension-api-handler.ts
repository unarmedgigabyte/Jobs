import { NextRequest, NextResponse } from "next/server";
import type { Json, TableInsert, TableRow } from "@/lib/db-types";
import {
  CareerMemoryValidationError,
  mapCareerMemoryRow,
  rankCareerMemoriesForJob,
  validateCareerMemoryPayload,
  type CareerMemoryRecord,
} from "@/lib/career-memory-types";
import {
  humanizeBoardSlug,
  parseAtsBoardUrl,
} from "@/lib/discovery/board-discovery";
import {
  normalizeToDbJobPosting,
  parsePostedDateToIso,
} from "@/lib/discovery/normalize";
import { canonicalizeSourceUrl } from "@/lib/discovery/url";
import {
  decryptFieldOrEmpty,
  EncryptionConfigError,
  isEncryptedField,
} from "@/lib/encryption";
import {
  authenticateExtensionRequest,
  extensionJson,
  maskEmailAddress,
  withExtensionCors,
  type ExtensionAuthDeps,
  type ExtensionAuthSupabaseClient,
} from "@/lib/extension-auth";
import {
  ByokNotConfiguredError,
  ByokPersistenceError,
  ByokValidationError,
  resolveAuthorizedByokProvider,
  type ByokSupabaseClient,
} from "@/lib/llm/byok-service";
import {
  invokeProviderCompletion,
  isTimeoutError,
  LLM_REQUEST_TIMEOUT_MS,
} from "@/lib/llm/generate-handler";
import {
  formatPdfFilename,
  generateStructuredAtsVectorPdf,
} from "@/lib/pdf/vector-pdf";
import { mapJobPostingRow, revalidatePublicJobsFeed } from "@/lib/public-jobs";
import { hasSkillToken } from "@/lib/skill-match";
import {
  extractSyncedCareerSnapshot,
  normalizeLanguageProficiencies,
  normalizeSyncedCareerSnapshot,
  resolveStructuredResumeContent,
} from "@/lib/structured-resume";
import { normalizeScreeningDefaults } from "@/lib/screening-defaults";
import {
  extractRawWebAiImportInput,
  parseAndValidateWebAiImport,
  WebAiImportValidationError,
} from "@/lib/web-ai-prompt";

const MAX_CLIP_REQUEST_BYTES = 1024 * 1024;
const MAX_TITLE_LENGTH = 200;
const MAX_COMPANY_LENGTH = 150;
const MAX_LOCATION_LENGTH = 150;
const MAX_URL_LENGTH = 2048;
const MAX_DESCRIPTION_LENGTH = 100_000;
const MAX_SOURCE_LENGTH = 64;

export interface ExtensionApiDeps extends ExtensionAuthDeps {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

function readOptionalString(
  body: Record<string, unknown>,
  key: string,
  maxLength: number
): string | null {
  const value = body[key];
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > maxLength ? null : trimmed;
}

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function deriveCompanyFromJobUrl(rawUrl: string): string {
  const atsBoard = parseAtsBoardUrl(rawUrl);
  if (atsBoard?.company) {
    return atsBoard.company;
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return "";
  }
  const host = parsed.hostname.toLowerCase();
  if (!host || host === "localhost" || /^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
    return "";
  }

  const wdMatch = host.match(/^([a-z0-9-]+?)(?:\.wd\d+)?\.myworkdayjobs\.com$/i);
  if (wdMatch?.[1]) return humanizeBoardSlug(wdMatch[1]);

  const workableSub = host.match(/^([a-z0-9-]+)\.workable\.com$/i);
  if (workableSub?.[1] && workableSub[1] !== "apply") {
    return humanizeBoardSlug(workableSub[1]);
  }

  const careerSub = host.match(
    /^(?:careers|jobs|apply|talent|join|hiring)\.([a-z0-9-]+)\.[a-z.]+$/i
  );
  if (careerSub?.[1]) return humanizeBoardSlug(careerSub[1]);

  if (
    host.includes("linkedin.com") ||
    host.includes("indeed.com") ||
    host.includes("glassdoor.") ||
    host.includes("occ.com.mx") ||
    host.includes("computrabajo.")
  ) {
    return "";
  }

  const hostParts = host.replace(/^www\./, "").split(".").filter(Boolean);
  if (hostParts.length >= 2 && hostParts[0]) {
    return humanizeBoardSlug(hostParts[0]);
  }
  return "";
}

function normalizeClipSource(rawSource: string): string {
  const cleaned = rawSource
    .trim()
    .toLowerCase()
    .replace(/^extension:/, "")
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return cleaned ? `extension:${cleaned}` : "extension";
}

function buildDashboardJobUrl(request: NextRequest, jobId: string): string {
  const path = `/dashboard?jobId=${encodeURIComponent(jobId)}`;
  const configuredOrigin = (process.env.NEXT_PUBLIC_APP_URL ?? "").trim().replace(/\/+$/, "");
  if (configuredOrigin && isHttpUrl(configuredOrigin)) {
    return `${configuredOrigin}${path}`;
  }
  const requestOrigin = request.nextUrl?.origin;
  if (requestOrigin && requestOrigin !== "null" && isHttpUrl(requestOrigin)) {
    return `${requestOrigin}${path}`;
  }
  return path;
}

async function loadActiveResumeRow(
  supabase: ExtensionAuthSupabaseClient,
  userId: string
): Promise<TableRow<"resume_profiles"> | null> {
  const { data: activeRow } = (await supabase
    .from("resume_profiles")
    .select("*")
    .eq("user_id", userId)
    .eq("is_active", true)
    .maybeSingle()) as {
    data: TableRow<"resume_profiles"> | null;
    error: { message: string } | null;
  };
  if (activeRow) return activeRow;

  const { data: fallbackRows } = (await supabase
    .from("resume_profiles")
    .select("*")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false })
    .limit(1)) as {
    data: TableRow<"resume_profiles">[] | null;
    error: { message: string } | null;
  };
  return fallbackRows?.[0] ?? null;
}

export async function handleGetExtensionHealth(
  request: NextRequest,
  deps: ExtensionApiDeps = {}
): Promise<NextResponse> {
  const authResult = await authenticateExtensionRequest(request, deps);
  if (!authResult.ok) return authResult.response;

  const { auth, supabase } = authResult;

  const [userRes, activeResume, careerMemoryRes] = await Promise.all([
    supabase
      .from("users")
      .select("id, email, byok_credentials_encrypted")
      .eq("id", auth.userId)
      .maybeSingle() as Promise<{
      data: Pick<
        TableRow<"users">,
        "id" | "email" | "byok_credentials_encrypted"
      > | null;
      error: { message: string } | null;
    }>,
    loadActiveResumeRow(supabase, auth.userId),
    supabase
      .from("career_memories")
      .select("id")
      .eq("user_id", auth.userId)
      .eq("status", "verified")
      .limit(1) as Promise<{
      data: Pick<TableRow<"career_memories">, "id">[] | null;
      error: { message: string } | null;
    }>,
  ]);

  if (userRes.error) {
    return extensionJson(
      request,
      { error: "Unable to load connection health." },
      500
    );
  }

  const maskedEmail = maskEmailAddress(userRes.data?.email);
  const hasByokKey = isEncryptedField(userRes.data?.byok_credentials_encrypted);
  const hasVerifiedCareerMemory =
    !careerMemoryRes.error &&
    Array.isArray(careerMemoryRes.data) &&
    careerMemoryRes.data.length > 0;

  return extensionJson(request, {
    connected: true,
    maskedEmail,
    activeResumeTitle: activeResume?.name ?? null,
    activeResume: activeResume
      ? {
          id: activeResume.id,
          name: activeResume.name,
          targetRole: activeResume.target_role,
        }
      : null,
    tokenLabel: auth.label,
    tokenPrefix: auth.tokenPrefix,
    hasByokKey,
    hasVerifiedCareerMemory,
  });
}

export async function handlePostExtensionClipJob(
  request: NextRequest,
  deps: ExtensionApiDeps = {}
): Promise<NextResponse> {
  const authResult = await authenticateExtensionRequest(request, deps);
  if (!authResult.ok) return authResult.response;

  const { auth, supabase } = authResult;

  if (Number(request.headers.get("content-length") || 0) > MAX_CLIP_REQUEST_BYTES) {
    return extensionJson(request, { error: "Clipped Job Posting is too large." }, 413);
  }

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Invalid JSON body");
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return extensionJson(
      request,
      { error: "Request body must be a JSON object." },
      400
    );
  }

  const title = readOptionalString(body, "title", MAX_TITLE_LENGTH);
  const company = readOptionalString(body, "company", MAX_COMPANY_LENGTH);
  const url = readOptionalString(body, "url", MAX_URL_LENGTH);
  const description = readOptionalString(body, "description", MAX_DESCRIPTION_LENGTH);
  const descriptionHtml = readOptionalString(
    body,
    "descriptionHtml",
    MAX_DESCRIPTION_LENGTH
  );
  const location = readOptionalString(body, "location", MAX_LOCATION_LENGTH);
  const postedAtRaw = readOptionalString(body, "postedAt", 64);
  const sourceRaw = readOptionalString(body, "source", MAX_SOURCE_LENGTH);
  const sector = readOptionalString(body, "sector", 50);

  if (!title) return extensionJson(request, { error: "Title is required." }, 400);
  if (!description) {
    return extensionJson(request, { error: "Description is required." }, 400);
  }
  if (location === null) {
    return extensionJson(request, { error: "Location is invalid." }, 400);
  }
  if (postedAtRaw === null) {
    return extensionJson(request, { error: "Posted date is invalid." }, 400);
  }
  if (sourceRaw === null) {
    return extensionJson(request, { error: "Source is invalid." }, 400);
  }
  if (sector === null) {
    return extensionJson(request, { error: "Sector is invalid." }, 400);
  }
  if (!url || !isHttpUrl(url)) {
    return extensionJson(
      request,
      { error: "A valid http(s) job URL is required." },
      400
    );
  }

  const resolvedCompany = company || deriveCompanyFromJobUrl(url);
  if (!resolvedCompany) {
    return extensionJson(request, { error: "Company is required." }, 400);
  }

  const sourceUrl = canonicalizeSourceUrl(url);
  if (!sourceUrl) {
    return extensionJson(
      request,
      { error: "A valid http(s) job URL is required." },
      400
    );
  }

  const { data: existing, error: lookupError } = (await supabase
    .from("job_postings")
    .select("*")
    .eq("source_url", sourceUrl)
    .maybeSingle()) as {
    data: TableRow<"job_postings"> | null;
    error: { message: string } | null;
  };

  if (lookupError) {
    return extensionJson(request, { error: "Could not save Job Posting." }, 500);
  }

  // Deduplicate cleanly without ever overwriting system-ingested or existing rows
  if (existing) {
    return extensionJson(
      request,
      {
        status: "duplicate",
        jobId: existing.id,
        dashboardUrl: buildDashboardJobUrl(request, existing.id),
        job: mapJobPostingRow(existing),
      },
      200
    );
  }

  const postedAt = postedAtRaw ? parsePostedDateToIso(postedAtRaw) : null;
  const normalizedSource = normalizeClipSource(sourceRaw);

  const normalizedRow = normalizeToDbJobPosting(
    {
      id: sourceUrl,
      title,
      company: resolvedCompany,
      location: location || null,
      url: sourceUrl,
      departments: [],
      postedAt,
      content: descriptionHtml || description,
      source: normalizedSource,
      sector: sector || undefined,
    },
    {
      source: normalizedSource,
      enabledSectorsOnly: false,
      fallbackSector: "tech",
    }
  );

  if (!normalizedRow) {
    return extensionJson(
      request,
      { error: "Could not normalize clipped Job Posting." },
      400
    );
  }

  const { data: saved, error: insertError } = (await supabase
    .from("job_postings")
    .insert({ ...normalizedRow, submitted_by_user_id: auth.userId })
    .select("*")
    .single()) as {
    data: TableRow<"job_postings"> | null;
    error: { code?: string; message: string } | null;
  };

  if (insertError) {
    if (insertError.code === "23505") {
      const { data: raced } = (await supabase
        .from("job_postings")
        .select("*")
        .eq("source_url", sourceUrl)
        .maybeSingle()) as {
        data: TableRow<"job_postings"> | null;
        error: { message: string } | null;
      };
      if (raced) {
        return extensionJson(
          request,
          {
            status: "duplicate",
            jobId: raced.id,
            dashboardUrl: buildDashboardJobUrl(request, raced.id),
            job: mapJobPostingRow(raced),
          },
          200
        );
      }
    }
    return extensionJson(request, { error: "Could not save Job Posting." }, 500);
  }

  if (!saved) {
    return extensionJson(request, { error: "Could not save Job Posting." }, 500);
  }

  revalidatePublicJobsFeed();
  return extensionJson(
    request,
    {
      status: "created",
      jobId: saved.id,
      dashboardUrl: buildDashboardJobUrl(request, saved.id),
      job: mapJobPostingRow(saved),
    },
    201
  );
}

/**
 * Returns decrypted Candidate Profile, 4-dimension Language Proficiency, Citizenship,
 * and synced Active Resume career fields for Application Autofill.
 * ADR-0007 hard invariant: NEVER queries `eeo_responses` or returns EEO/BYOK fields.
 */
export async function handleGetExtensionProfile(
  request: NextRequest,
  deps: ExtensionApiDeps = {}
): Promise<NextResponse> {
  const authResult = await authenticateExtensionRequest(request, deps);
  if (!authResult.ok) return authResult.response;

  const { auth, supabase } = authResult;

  const [userRes, profileRes, activeResume] = await Promise.all([
    supabase
      .from("users")
      .select("id, email")
      .eq("id", auth.userId)
      .maybeSingle() as Promise<{
      data: Pick<TableRow<"users">, "id" | "email"> | null;
      error: { message: string } | null;
    }>,
    supabase
      .from("profiles")
      .select("*")
      .eq("user_id", auth.userId)
      .maybeSingle() as Promise<{
      data: TableRow<"profiles"> | null;
      error: { message: string } | null;
    }>,
    loadActiveResumeRow(supabase, auth.userId),
  ]);

  if (userRes.error || profileRes.error) {
    return extensionJson(
      request,
      { error: "Unable to load Candidate Profile." },
      500
    );
  }

  const profileRow = profileRes.data;
  let phone = "";
  let address = "";
  try {
    phone = decryptFieldOrEmpty(profileRow?.phone_encrypted);
    address = decryptFieldOrEmpty(profileRow?.address_encrypted);
  } catch (err) {
    if (err instanceof EncryptionConfigError) {
      return extensionJson(request, { error: err.message }, 500);
    }
    return extensionJson(
      request,
      { error: "Unable to decrypt Candidate Profile." },
      500
    );
  }

  const activeStructured = activeResume
    ? resolveStructuredResumeContent({
        content: activeResume.content,
        structuredContent: activeResume.structured_content,
        parsedSkills: activeResume.parsed_skills,
      })
    : null;

  const rawStoredSynced =
    profileRow?.synced_career_json &&
    typeof profileRow.synced_career_json === "object" &&
    !Array.isArray(profileRow.synced_career_json)
      ? (profileRow.synced_career_json as Record<string, unknown>)
      : null;
  const storedSyncedCareer = normalizeSyncedCareerSnapshot(
    profileRow?.synced_career_json
  );
  const syncedCareer = storedSyncedCareer
    ? {
        ...storedSyncedCareer,
        ...(rawStoredSynced?.certifications === undefined &&
        activeStructured?.certifications &&
        activeStructured.certifications.length > 0
          ? { certifications: activeStructured.certifications }
          : {}),
      }
    : activeStructured
      ? {
          ...extractSyncedCareerSnapshot(
            activeStructured,
            activeResume?.target_role
          ),
          ...(activeResume?.updated_at
            ? { syncedAt: activeResume.updated_at }
            : {}),
        }
      : null;

  const fullName =
    profileRow?.full_name?.trim() ||
    activeStructured?.contact.fullName?.trim() ||
    "";
  const email =
    userRes.data?.email?.trim() || activeStructured?.contact.email?.trim() || "";
  const effectivePhone = phone || activeStructured?.contact.phone?.trim() || "";
  const linkedin =
    profileRow?.linkedin?.trim() ||
    activeStructured?.contact.linkedin?.trim() ||
    "";
  const website = activeStructured?.contact.website?.trim() || "";
  const languageProficiencies = normalizeLanguageProficiencies(
    profileRow?.languages_json
  );

  const suggestedPdfFilename = activeResume
    ? formatPdfFilename({
        candidateName: fullName || activeResume.name,
        jobTitle: activeResume.target_role || undefined,
        templateFormat: activeResume.target_role ? "name-role" : "name-resume",
      })
    : null;

  return extensionJson(request, {
    profile: {
      fullName,
      email,
      phone: effectivePhone,
      address,
      city: profileRow?.city ?? "",
      region: profileRow?.region ?? "",
      country: profileRow?.country ?? "",
      headline: profileRow?.headline ?? activeResume?.target_role ?? "",
      linkedin,
      website,
      primaryCitizenship: profileRow?.primary_citizenship ?? "MX",
      secondaryCitizenship: profileRow?.secondary_citizenship ?? "",
      applyScope:
        profileRow?.apply_scope === "worldwide" ? "worldwide" : "specific",
      applyCountries:
        profileRow?.apply_countries && profileRow.apply_countries.length > 0
          ? profileRow.apply_countries
          : ["MX"],
      employmentTypes: profileRow?.employment_types ?? [],
      languageProficiencies,
      screeningDefaults: normalizeScreeningDefaults(
        profileRow?.screening_defaults_json
      ),
      syncedResumeId: profileRow?.synced_resume_id ?? activeResume?.id ?? null,
      syncedCareer,
    },
    activeResume: activeResume
      ? {
          id: activeResume.id,
          name: activeResume.name,
          targetRole: activeResume.target_role,
          updatedAt: activeResume.updated_at,
          suggestedPdfFilename,
        }
      : null,
  });
}

/**
 * Strictly isolated endpoint returning decrypted EEO Response only when
 * explicitly requested for a single in-flight EEO autofill (ADR-0007).
 */
export async function handleGetExtensionEeo(
  request: NextRequest,
  deps: ExtensionApiDeps = {}
): Promise<NextResponse> {
  const authResult = await authenticateExtensionRequest(request, deps);
  if (!authResult.ok) return authResult.response;

  const { auth, supabase } = authResult;

  const { data: eeoRow, error } = (await supabase
    .from("eeo_responses")
    .select(
      "gender_encrypted, race_ethnicity_encrypted, veteran_status_encrypted, disability_status_encrypted"
    )
    .eq("user_id", auth.userId)
    .maybeSingle()) as {
    data: Pick<
      TableRow<"eeo_responses">,
      | "gender_encrypted"
      | "race_ethnicity_encrypted"
      | "veteran_status_encrypted"
      | "disability_status_encrypted"
    > | null;
    error: { message: string } | null;
  };

  if (error) {
    return extensionJson(request, { error: "Unable to load EEO Response." }, 500);
  }

  try {
    return extensionJson(
      request,
      {
        eeo: {
          gender: decryptFieldOrEmpty(eeoRow?.gender_encrypted),
          raceEthnicity: decryptFieldOrEmpty(eeoRow?.race_ethnicity_encrypted),
          veteranStatus: decryptFieldOrEmpty(eeoRow?.veteran_status_encrypted),
          disabilityStatus: decryptFieldOrEmpty(
            eeoRow?.disability_status_encrypted
          ),
        },
      },
      200,
      {
        "Cache-Control": "no-store, no-cache, max-age=0, must-revalidate",
        Pragma: "no-cache",
      }
    );
  } catch (err) {
    if (err instanceof EncryptionConfigError) {
      return extensionJson(request, { error: err.message }, 500);
    }
    return extensionJson(
      request,
      { error: "Unable to decrypt EEO Response." },
      500
    );
  }
}

function toAsciiHeaderFilename(filename: string): string {
  const ascii = filename
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7e]/g, "")
    .replace(/["\\;\r\n]/g, "")
    .trim();
  return ascii || "Resume.pdf";
}

/**
 * Generates and streams the candidate's Active Resume ATS Vector PDF bytes
 * directly on the server with its configured Content-Disposition filename.
 */
export async function handleGetExtensionActiveResumePdf(
  request: NextRequest,
  deps: ExtensionApiDeps = {}
): Promise<NextResponse> {
  const authResult = await authenticateExtensionRequest(request, deps);
  if (!authResult.ok) return authResult.response;

  const { auth, supabase } = authResult;

  const [activeResume, profileRes] = await Promise.all([
    loadActiveResumeRow(supabase, auth.userId),
    supabase
      .from("profiles")
      .select("full_name, languages_json")
      .eq("user_id", auth.userId)
      .maybeSingle() as Promise<{
      data: Pick<TableRow<"profiles">, "full_name" | "languages_json"> | null;
      error: { message: string } | null;
    }>,
  ]);

  if (!activeResume) {
    return extensionJson(
      request,
      { error: "No Active Resume found. Upload or create a Resume Profile in FlowFRU first." },
      404
    );
  }

  const structured = resolveStructuredResumeContent({
    content: activeResume.content,
    structuredContent: activeResume.structured_content,
    parsedSkills: activeResume.parsed_skills,
  });

  const candidateName =
    profileRes.data?.full_name?.trim() ||
    structured.contact.fullName?.trim() ||
    activeResume.name;
  const candidateLanguages = normalizeLanguageProficiencies(
    profileRes.data?.languages_json
  );

  const queryCompany = request.nextUrl?.searchParams.get("company")?.trim() || "";
  const queryJobTitle =
    request.nextUrl?.searchParams.get("jobTitle")?.trim() ||
    activeResume.target_role?.trim() ||
    "";

  const templateFormat =
    queryCompany && queryJobTitle
      ? "name-company-role"
      : queryJobTitle
        ? "name-role"
        : "name-resume";

  const filename = formatPdfFilename({
    candidateName,
    company: queryCompany || undefined,
    jobTitle: queryJobTitle || undefined,
    templateFormat,
  });

  const doc = generateStructuredAtsVectorPdf(structured, {
    candidateName,
    company: queryCompany || undefined,
    jobTitle: queryJobTitle || undefined,
    templateFormat,
    candidateLanguages,
  });

  const arrayBuffer = doc.output("arraybuffer");
  const pdfBytes = new Uint8Array(arrayBuffer);
  const asciiFilename = toAsciiHeaderFilename(filename);
  const encodedFilename = encodeURIComponent(filename);

  const response = new NextResponse(pdfBytes, {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Length": String(pdfBytes.byteLength),
      "Content-Disposition": `attachment; filename="${asciiFilename}"; filename*=UTF-8''${encodedFilename}`,
      "Cache-Control": "no-store",
      "X-Resume-Id": activeResume.id,
      "X-Resume-Name": toAsciiHeaderFilename(activeResume.name),
    },
  });

  return withExtensionCors(request, response);
}

const MAX_QUESTION_LENGTH = 2000;
const MAX_JOB_DESCRIPTION_DRAFT_LENGTH = 25_000;
const MAX_PREVIOUS_DRAFT_LENGTH = 10_000;
const MAX_REFINEMENT_LENGTH = 1000;
const MAX_GROUNDED_MEMORIES = 6;
const MAX_REUSABLE_ANSWERS = 3;

const QUESTION_STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "can",
  "do",
  "for",
  "from",
  "have",
  "how",
  "in",
  "is",
  "it",
  "of",
  "on",
  "or",
  "our",
  "that",
  "the",
  "this",
  "to",
  "us",
  "what",
  "why",
  "with",
  "you",
  "your",
]);

function extractQuestionKeywords(text: string): string[] {
  const matches = text.toLowerCase().match(/[\p{L}\p{N}_+#.-]{3,}/gu) ?? [];
  const seen = new Set<string>();
  const keywords: string[] = [];
  for (const token of matches) {
    if (QUESTION_STOP_WORDS.has(token) || seen.has(token)) continue;
    seen.add(token);
    keywords.push(token);
  }
  return keywords;
}

function selectTopGroundedMemories(
  verifiedMemories: CareerMemoryRecord[],
  params: {
    question: string;
    jobTitle: string;
    company: string;
    jobDescription: string;
  }
): CareerMemoryRecord[] {
  const onlyVerified = verifiedMemories.filter((m) => m.status === "verified");
  if (onlyVerified.length === 0) return [];

  const questionKeywords = extractQuestionKeywords(params.question);
  const combinedDescription = [params.question, params.jobDescription]
    .filter(Boolean)
    .join("\n");

  const reusableRanked = rankCareerMemoriesForJob(
    onlyVerified,
    {
      title: params.jobTitle || params.question,
      company: params.company,
      description: combinedDescription,
    },
    { kind: "reusable_answer", verifiedOnly: true }
  )
    .map((entry) => {
      const promptCorpus = [
        entry.memory.questionPrompt,
        entry.memory.answer,
        ...entry.memory.skills,
      ]
        .filter(Boolean)
        .join(" ");
      let questionOverlap = 0;
      for (const kw of questionKeywords) {
        if (hasSkillToken(promptCorpus, kw)) questionOverlap++;
      }
      return {
        memory: entry.memory,
        score: entry.score + questionOverlap * 15,
      };
    })
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return b.memory.updatedAt.localeCompare(a.memory.updatedAt);
    });

  const storyRanked = rankCareerMemoriesForJob(
    onlyVerified,
    {
      title: params.jobTitle || params.question,
      company: params.company,
      description: combinedDescription,
    },
    { kind: "experience_story", verifiedOnly: true }
  );

  // Prioritize matching reusable_answer cards first, then experience_story cards
  const selectedReusable = reusableRanked
    .filter((entry) => entry.score > 0)
    .slice(0, MAX_REUSABLE_ANSWERS)
    .map((entry) => entry.memory);

  const remainingSlots = Math.max(
    0,
    MAX_GROUNDED_MEMORIES - selectedReusable.length
  );
  const selectedStories = storyRanked
    .slice(0, remainingSlots)
    .map((entry) => entry.memory);

  const combined = [...selectedReusable, ...selectedStories];
  if (combined.length < MAX_GROUNDED_MEMORIES && selectedReusable.length === 0) {
    const remaining = MAX_GROUNDED_MEMORIES - combined.length;
    for (const entry of reusableRanked.slice(0, remaining)) {
      if (!combined.some((m) => m.id === entry.memory.id)) {
        combined.unshift(entry.memory);
      }
    }
  }

  return combined.slice(0, MAX_GROUNDED_MEMORIES);
}

function formatMemoryForPrompt(memory: CareerMemoryRecord, index: number): string {
  if (memory.kind === "reusable_answer") {
    return [
      `[Memory ${index + 1} — Verified Reusable Answer]`,
      `Prompt: ${memory.questionPrompt ?? ""}`,
      `Verified Answer: ${memory.answer ?? ""}`,
      memory.skills.length > 0 ? `Skills: ${memory.skills.join(", ")}` : null,
    ]
      .filter(Boolean)
      .join("\n");
  }

  const metricsText =
    memory.verifiedMetrics.length > 0
      ? memory.verifiedMetrics
          .map((m) =>
            `${m.label}: ${m.value}${m.timeframe ? ` (${m.timeframe})` : ""}`
          )
          .join("; ")
      : "";

  return [
    `[Memory ${index + 1} — Verified Experience Story]`,
    `Title: ${memory.title ?? ""}`,
    memory.linkedRole || memory.linkedCompany
      ? `Role/Company: ${[memory.linkedRole, memory.linkedCompany].filter(Boolean).join(" @ ")}`
      : null,
    memory.context ? `Context: ${memory.context}` : null,
    memory.actionsAndDecisions
      ? `Actions & Decisions: ${memory.actionsAndDecisions}`
      : null,
    metricsText ? `Verified Metrics: ${metricsText}` : null,
    memory.skills.length > 0 ? `Skills: ${memory.skills.join(", ")}` : null,
  ]
    .filter(Boolean)
    .join("\n");
}

function describeGroundedMemoryLabel(memory: CareerMemoryRecord): string {
  if (memory.kind === "reusable_answer") {
    return memory.questionPrompt?.trim() || "Reusable Answer";
  }
  return memory.title?.trim() || "Experience Story";
}

/**
 * Drafts an open-ended ATS application answer server-side using the candidate's
 * encrypted BYOK Key, target job context, verified Career Memory, and optional
 * iterative refinement instruction. Never modifies Resume Profiles and never
 * returns plaintext BYOK Keys.
 */
export async function handlePostExtensionDraftAnswer(
  request: NextRequest,
  deps: ExtensionApiDeps = {}
): Promise<NextResponse> {
  const authResult = await authenticateExtensionRequest(request, deps);
  if (!authResult.ok) return authResult.response;

  const { auth, supabase } = authResult;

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

  const question = readOptionalString(body, "question", MAX_QUESTION_LENGTH);
  const jobTitle = readOptionalString(body, "jobTitle", MAX_TITLE_LENGTH);
  const company = readOptionalString(body, "company", MAX_COMPANY_LENGTH);
  const jobDescription = readOptionalString(
    body,
    "jobDescription",
    MAX_JOB_DESCRIPTION_DRAFT_LENGTH
  );
  const previousDraft = readOptionalString(
    body,
    "previousDraft",
    MAX_PREVIOUS_DRAFT_LENGTH
  );
  const refinementInstruction = readOptionalString(
    body,
    "refinementInstruction",
    MAX_REFINEMENT_LENGTH
  );

  if (!question) {
    return extensionJson(request, { error: "Question is required." }, 400);
  }
  if (
    jobTitle === null ||
    company === null ||
    jobDescription === null ||
    previousDraft === null ||
    refinementInstruction === null
  ) {
    return extensionJson(request, { error: "Invalid request fields." }, 400);
  }

  const maxLength =
    typeof body.maxLength === "number" &&
    Number.isFinite(body.maxLength) &&
    body.maxLength > 0
      ? Math.min(5000, Math.round(body.maxLength))
      : undefined;
  const wordLimit =
    typeof body.wordLimit === "number" &&
    Number.isFinite(body.wordLimit) &&
    body.wordLimit > 0
      ? Math.min(1000, Math.round(body.wordLimit))
      : undefined;

  // Validate optional provider/model override & decrypt server-stored BYOK Key
  let resolvedByok;
  try {
    resolvedByok = await resolveAuthorizedByokProvider({
      supabase: supabase as unknown as ByokSupabaseClient,
      userId: auth.userId,
      requestedProvider: body.provider,
      requestedModel: body.model,
      missingAccountMessage:
        "No BYOK Key configured on your FlowFRU account. Configure an encrypted Anthropic, OpenAI, or Google Gemini BYOK Key in FlowFRU first.",
      missingProviderMessage: (p) => `No BYOK Key configured for ${p}.`,
    });
  } catch (err) {
    if (err instanceof ByokValidationError) {
      return extensionJson(request, { error: err.message }, 400);
    }
    if (err instanceof ByokNotConfiguredError) {
      return extensionJson(request, { error: err.message }, 422);
    }
    if (
      err instanceof EncryptionConfigError ||
      err instanceof ByokPersistenceError
    ) {
      return extensionJson(request, { error: err.message }, 500);
    }
    return extensionJson(
      request,
      { error: "Unable to load encrypted BYOK credentials." },
      500
    );
  }

  const { provider, model, apiKey, baseUrl } = resolvedByok;

  // Load ONLY verified Career Memories and read-only Active Resume summary
  const [memoriesRes, activeResume] = await Promise.all([
    supabase
      .from("career_memories")
      .select("*")
      .eq("user_id", auth.userId)
      .eq("status", "verified") as Promise<{
      data: TableRow<"career_memories">[] | null;
      error: { message: string } | null;
    }>,
    loadActiveResumeRow(supabase, auth.userId),
  ]);

  if (memoriesRes.error) {
    return extensionJson(
      request,
      { error: "Unable to load verified Career Memory." },
      500
    );
  }

  const verifiedMemories = (memoriesRes.data ?? [])
    .map(mapCareerMemoryRow)
    .filter((m) => m.status === "verified");

  const groundedMemories = selectTopGroundedMemories(verifiedMemories, {
    question,
    jobTitle,
    company,
    jobDescription,
  });

  const activeStructured = activeResume
    ? resolveStructuredResumeContent({
        content: activeResume.content,
        structuredContent: activeResume.structured_content,
        parsedSkills: activeResume.parsed_skills,
      })
    : null;

  const resumeContextLines: string[] = [];
  if (activeStructured) {
    if (activeStructured.summary) {
      resumeContextLines.push(`Summary: ${activeStructured.summary}`);
    }
    if (activeStructured.skills.length > 0) {
      resumeContextLines.push(
        `Skills: ${activeStructured.skills.slice(0, 25).join(", ")}`
      );
    }
    if (activeStructured.experience.length > 0) {
      const roles = activeStructured.experience
        .slice(0, 4)
        .map((exp) =>
          `${exp.title} at ${exp.company}${exp.startDate ? ` (${exp.startDate}–${exp.current ? "Present" : exp.endDate})` : ""}`
        );
      resumeContextLines.push(`Recent Roles: ${roles.join("; ")}`);
    }
  }

  const systemPrompt = [
    "You draft concise, truthful first-person answers to employer ATS application questions for the candidate.",
    "STRICT GROUNDING RULES:",
    "- Use ONLY verifiable facts, projects, skills, roles, and numbers present in the candidate's Verified Career Memory and Active Resume context below.",
    "- NEVER invent metrics, employers, degrees, dates, or tools not grounded in the provided context.",
    "- Output ONLY the plain answer text ready to paste into an application textarea (no markdown headings, no preamble, no meta commentary).",
  ].join("\n");

  const userSections: string[] = [
    `ATS Application Question:\n${question}`,
  ];

  if (jobTitle || company || jobDescription) {
    userSections.push(
      [
        "Target Job Context:",
        jobTitle ? `Role: ${jobTitle}` : null,
        company ? `Company: ${company}` : null,
        jobDescription
          ? `Description excerpt:\n${jobDescription.slice(0, 4000)}`
          : null,
      ]
        .filter(Boolean)
        .join("\n")
    );
  }

  if (groundedMemories.length > 0) {
    userSections.push(
      `Verified Career Memory (prioritized reusable answers first, then experience stories):\n${groundedMemories
        .map((m, idx) => formatMemoryForPrompt(m, idx))
        .join("\n\n")}`
    );
  } else {
    userSections.push(
      "Verified Career Memory: None available. Rely strictly on the Active Resume context without inventing metrics."
    );
  }

  if (resumeContextLines.length > 0) {
    userSections.push(`Active Resume Context:\n${resumeContextLines.join("\n")}`);
  }

  const lengthConstraints: string[] = [];
  if (wordLimit) lengthConstraints.push(`Target at most ${wordLimit} words.`);
  if (maxLength) {
    lengthConstraints.push(`Stay strictly under ${maxLength} characters.`);
  }
  if (lengthConstraints.length > 0) {
    userSections.push(`Length Constraints: ${lengthConstraints.join(" ")}`);
  }

  if (previousDraft) {
    userSections.push(`Previous Draft:\n${previousDraft}`);
  }
  if (refinementInstruction) {
    userSections.push(
      `Candidate Refinement Instruction:\n${refinementInstruction}\nRevise the draft to follow this instruction while staying 100% grounded in verified facts.`
    );
  }

  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? LLM_REQUEST_TIMEOUT_MS;

  try {
    const signal = AbortSignal.timeout(timeoutMs);
    const completion = await invokeProviderCompletion({
      provider,
      apiKey,
      model,
      baseUrl,
      messages: [{ role: "user", content: userSections.join("\n\n") }],
      systemPrompt,
      temperature: 0.3,
      maxTokens: 1024,
      fetchImpl,
      signal,
    });

    if (!completion.ok || !completion.payload) {
      return extensionJson(
        request,
        {
          error:
            completion.error || `LLM provider error (${completion.status})`,
        },
        completion.status
      );
    }

    return extensionJson(request, {
      draft: completion.payload.content.trim(),
      provider: completion.payload.provider,
      model: completion.payload.model,
      usage: completion.payload.usage,
      groundedMemories: groundedMemories.map((m) => ({
        id: m.id,
        kind: m.kind,
        label: describeGroundedMemoryLabel(m),
      })),
    });
  } catch (err) {
    if (isTimeoutError(err)) {
      return extensionJson(
        request,
        { error: "Answer drafting timed out. Please try again." },
        504
      );
    }
    return extensionJson(
      request,
      { error: "Failed to communicate with the selected LLM provider." },
      502
    );
  }
}

/**
 * Saves a candidate-finalized open-ended ATS answer into `career_memories`
 * with kind="reusable_answer", provenance="autofill_learned", status="verified".
 */
export async function handlePostExtensionLearnAnswer(
  request: NextRequest,
  deps: ExtensionApiDeps = {}
): Promise<NextResponse> {
  const authResult = await authenticateExtensionRequest(request, deps);
  if (!authResult.ok) return authResult.response;

  const { auth, supabase } = authResult;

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

  const questionPrompt =
    typeof body.questionPrompt === "string"
      ? body.questionPrompt
      : typeof body.question === "string"
        ? body.question
        : "";
  const answer = typeof body.answer === "string" ? body.answer : "";

  let validated;
  try {
    validated = validateCareerMemoryPayload({
      kind: "reusable_answer",
      questionPrompt,
      answer,
      skills: body.skills,
      provenance: "autofill_learned",
      status: "verified",
    });
  } catch (err) {
    if (err instanceof CareerMemoryValidationError) {
      return extensionJson(request, { error: err.message }, 400);
    }
    return extensionJson(request, { error: "Invalid Career Memory payload." }, 400);
  }

  const insertPayload: TableInsert<"career_memories"> = {
    user_id: auth.userId,
    kind: "reusable_answer",
    title: null,
    linked_company: null,
    linked_role: null,
    context: null,
    actions_and_decisions: null,
    question_prompt: validated.questionPrompt,
    answer: validated.answer,
    verified_metrics: [] as unknown as Json,
    skills: validated.skills,
    provenance: "autofill_learned",
    status: "verified",
  };

  const { data: savedRow, error } = (await supabase
    .from("career_memories")
    .insert(insertPayload)
    .select("*")
    .single()) as {
    data: TableRow<"career_memories"> | null;
    error: { message: string } | null;
  };

  if (error || !savedRow) {
    return extensionJson(
      request,
      { error: "Failed to save answer to Career Memory." },
      500
    );
  }

  return extensionJson(
    request,
    { memory: mapCareerMemoryRow(savedRow) },
    201
  );
}

function buildAppUrl(request: NextRequest, path: string): string {
  const configuredOrigin = (process.env.NEXT_PUBLIC_APP_URL ?? "").trim().replace(/\/+$/, "");
  if (configuredOrigin && isHttpUrl(configuredOrigin)) {
    return `${configuredOrigin}${path}`;
  }
  const requestOrigin = request.nextUrl?.origin;
  if (requestOrigin && requestOrigin !== "null" && isHttpUrl(requestOrigin)) {
    return `${requestOrigin}${path}`;
  }
  return path;
}

const ALLOWED_WEB_AI_SOURCE_PROVIDERS = new Set(["gemini", "chatgpt", "claude"]);

/**
 * Authenticated extension endpoint (`POST /api/extension/web-ai-import`) for
 * explicit user-triggered Human-in-the-Loop Web AI active-tab capture.
 *
 * - Validates `newCareerMemories[]` and/or `tailoredResume` strictly against
 *   FlowFRU's schema and locked biographical field guard before any DB write.
 * - Persists captured Career Memory cards as `draft` by default for user review
 *   in FlowFRU `/memory` (scoped strictly to `auth.userId`).
 * - NEVER mutates `resume_profiles` directly from the Browser Extension
 *   (ADR-0007 / GLOSSARY web-only tailoring boundary): returns validated
 *   `tailoredResume`, `tailoredMarkdown`, `resumeChanges`, and `reviewUrl`.
 */
export async function handlePostExtensionWebAiImport(
  request: NextRequest,
  deps: ExtensionApiDeps = {}
): Promise<NextResponse> {
  const authResult = await authenticateExtensionRequest(request, deps);
  if (!authResult.ok) return authResult.response;

  const { auth, supabase } = authResult;

  if (Number(request.headers.get("content-length") || 0) > MAX_CLIP_REQUEST_BYTES) {
    return extensionJson(request, { error: "Captured Web AI payload is too large." }, 413);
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

  const rawProvider =
    typeof body.sourceProvider === "string"
      ? body.sourceProvider.trim().toLowerCase()
      : "";
  const sourceProvider = ALLOWED_WEB_AI_SOURCE_PROVIDERS.has(rawProvider)
    ? rawProvider
    : null;

  const [activeResume, memoriesRes] = await Promise.all([
    loadActiveResumeRow(supabase, auth.userId),
    supabase
      .from("career_memories")
      .select("*")
      .eq("user_id", auth.userId)
      .eq("status", "verified") as Promise<{
      data: TableRow<"career_memories">[] | null;
      error: { message: string } | null;
    }>,
  ]);

  const baseStructured = activeResume
    ? resolveStructuredResumeContent({
        content: activeResume.content,
        structuredContent: activeResume.structured_content,
        parsedSkills: activeResume.parsed_skills,
      })
    : null;

  const verifiedMemories = !memoriesRes.error && Array.isArray(memoriesRes.data)
    ? memoriesRes.data.map(mapCareerMemoryRow).filter((m) => m.status === "verified")
    : [];

  const rawInput = extractRawWebAiImportInput(body);

  let validated;
  try {
    validated = parseAndValidateWebAiImport(rawInput, {
      baseStructured,
      verifiedMemories,
    });
  } catch (err) {
    if (
      err instanceof WebAiImportValidationError ||
      err instanceof CareerMemoryValidationError
    ) {
      return extensionJson(request, { error: err.message }, 400);
    }
    return extensionJson(request, { error: "Invalid Web AI capture payload." }, 400);
  }

  const saveMemories = body.saveMemories !== false;
  // ADR-0006 & ADR-0007: Every extension-captured Career Memory card must enter as "draft"
  // and pass through the FlowFRU web review gate before becoming "verified".
  const targetStatus = "draft" as const;

  const savedMemories: CareerMemoryRecord[] = [];
  if (saveMemories && validated.newCareerMemories.length > 0) {
    for (const payload of validated.newCareerMemories) {
      const insertRow: TableInsert<"career_memories"> = {
        user_id: auth.userId,
        kind: payload.kind,
        title: payload.title,
        linked_company: payload.linkedCompany,
        linked_role: payload.linkedRole,
        context: payload.context,
        actions_and_decisions: payload.actionsAndDecisions,
        question_prompt: payload.questionPrompt,
        answer: payload.answer,
        verified_metrics: payload.verifiedMetrics as unknown as Json,
        skills: payload.skills,
        provenance: payload.provenance,
        status: targetStatus,
      };
      const { data: savedRow, error: insertError } = (await supabase
        .from("career_memories")
        .insert(insertRow)
        .select("*")
        .single()) as {
        data: TableRow<"career_memories"> | null;
        error: { message: string } | null;
      };
      if (insertError || !savedRow) {
        return extensionJson(
          request,
          { error: "Unable to save captured Career Memory cards for review." },
          500
        );
      }
      savedMemories.push(mapCareerMemoryRow(savedRow));
    }
  }

  const reviewPath =
    savedMemories.length > 0 || Boolean(validated.tailoredResume)
      ? `/memory?review=extension${sourceProvider ? `&source=${encodeURIComponent(sourceProvider)}` : ""}`
      : "/dashboard";

  return extensionJson(
    request,
    {
      ok: true,
      sourceProvider,
      memoryCount: savedMemories.length,
      savedMemories,
      tailoredResume: validated.tailoredResume,
      tailoredMarkdown: validated.tailoredMarkdown,
      resumeChanges: validated.resumeChanges,
      assistantReply: validated.assistantReply,
      warnings: validated.warnings,
      lockedFieldViolations: validated.lockedFieldViolations,
      reviewUrl: buildAppUrl(request, reviewPath),
    },
    savedMemories.length > 0 ? 201 : 200
  );
}
