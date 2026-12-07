import { NextResponse } from "next/server";
import { EncryptionConfigError } from "@/lib/encryption";
import type { ParsedCvResult } from "@/lib/cv-parser";
import {
  ByokAuthError,
  ByokNotConfiguredError,
  ByokPersistenceError,
  ByokValidationError,
  requireByokUser,
  resolveAuthorizedByokProvider,
  resolveByokSupabase,
  type ByokSupabaseClient,
} from "@/lib/llm/byok-service";
import {
  invokeProviderCompletion,
  isTimeoutError,
  LLM_REQUEST_TIMEOUT_MS,
} from "@/lib/llm/generate-handler";
import type { LLMProvider } from "@/lib/llm/types";
import {
  createLanguageProficiencyFromGeneral,
  extractContactAndLocationFromText,
  isKnownSpokenLanguage,
  normalizeStructuredResume,
  type StructuredExperienceEntry,
  type StructuredProjectEntry,
  type StructuredResumeContent,
} from "@/lib/structured-resume";

const MAX_REPARSE_TEXT_CHARS = 50_000;
const STANDALONE_YEAR_RE = /^(?:19|20)\d{2}$/;

export interface CvAiReparseDeps {
  supabase?: ByokSupabaseClient;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const SYSTEM_PROMPT = `You are a precision bilingual (English/Spanish) resume parser.
Extract the candidate's resume text into strict JSON matching this schema—no markdown commentary, no invented facts:
{
  "contact": { "fullName": "", "email": "", "phone": "", "location": "", "linkedin": "", "website": "" },
  "summary": "",
  "skills": ["atomic skill"],
  "experience": [
    { "id": "exp-1", "title": "", "company": "", "location": "", "startDate": "", "endDate": "", "current": false, "bullets": [""] }
  ],
  "education": [
    { "id": "edu-1", "school": "", "degree": "", "field": "", "startDate": "", "endDate": "", "gpa": "" }
  ],
  "projects": [
    { "id": "proj-1", "name": "", "role": "", "startDate": "", "endDate": "", "url": "", "bullets": [""] }
  ],
  "certifications": [
    { "id": "cert-1", "name": "", "issuer": "", "issueDate": "", "expirationDate": "", "credentialId": "", "url": "" }
  ],
  "languages": [
    { "language": "English", "general": "C1" }
  ]
}
Rules:
1. Never put a year (e.g. "2026") in "company". For a standalone year like "2026", set "startDate": "2026", "endDate": "2026", "current": false.
2. Keep Spanish role titles intact (e.g. "Especialista en Datos" is a title, not a company).
3. In "skills", include only specific atomic technical/domain skills (preserve parentheticals like "Python (Pandas, NumPy)"). Exclude prose sentences and category labels.
4. In "certifications", separate certification "name" from issuing organization "issuer".
5. In "languages", include ONLY spoken/written human languages with CEFR level (A1, A2, B1, B2, C1, C2, Native). Never include soft skills like "Communication".
Return ONLY valid JSON.`;

function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1));
    }
    throw new Error("AI response did not contain valid JSON.");
  }
}

function normalizeAiExperienceEntry(entry: StructuredExperienceEntry): StructuredExperienceEntry {
  let company = entry.company.trim();
  let startDate = entry.startDate.trim();
  let endDate = entry.endDate.trim();

  if (STANDALONE_YEAR_RE.test(company)) {
    if (!startDate) startDate = company;
    if (!endDate && !entry.current) endDate = company;
    company = "";
  }
  if (STANDALONE_YEAR_RE.test(startDate) && !endDate && !entry.current) {
    endDate = startDate;
  }

  return {
    ...entry,
    company,
    startDate,
    endDate,
  };
}

function normalizeAiProjectEntry(entry: StructuredProjectEntry): StructuredProjectEntry {
  const startDate = entry.startDate?.trim() ?? "";
  let endDate = entry.endDate?.trim() ?? "";
  if (STANDALONE_YEAR_RE.test(startDate) && !endDate) {
    endDate = startDate;
  }
  return {
    ...entry,
    ...(startDate ? { startDate } : {}),
    ...(endDate ? { endDate } : {}),
  };
}

function sanitizeAiStructuredResume(
  normalized: StructuredResumeContent
): StructuredResumeContent {
  return {
    ...normalized,
    experience: normalized.experience.map(normalizeAiExperienceEntry),
    projects: normalized.projects.map(normalizeAiProjectEntry),
    languages: (normalized.languages ?? []).filter((entry) =>
      isKnownSpokenLanguage(entry.language)
    ),
  };
}

function buildParsedCvResultFromStructured(
  structured: StructuredResumeContent,
  rawText: string
): ParsedCvResult {
  const headerLines = rawText
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 8);
  const { locationInfo } = extractContactAndLocationFromText(rawText, headerLines);

  const workHistory = structured.experience.flatMap((entry) => {
    const header = [entry.title, entry.company].filter(Boolean).join(" — ");
    const dates = [entry.startDate, entry.endDate].filter(Boolean).join(" - ");
    const meta = [entry.location, dates].filter(Boolean).join(" | ");
    const line = [header, meta ? `(${meta})` : ""].filter(Boolean).join(" ");
    return [...(line ? [line] : []), ...entry.bullets.map((b) => `- ${b}`)];
  });

  const education = structured.education
    .map((entry) => {
      const degreeField = [entry.degree, entry.field].filter(Boolean).join(" ");
      const main = [degreeField, entry.school].filter(Boolean).join(" — ");
      const dates = [entry.startDate, entry.endDate].filter(Boolean).join(" - ");
      const tail = [dates, entry.gpa ? `GPA: ${entry.gpa}` : ""].filter(Boolean).join(" | ");
      return [main, tail ? `(${tail})` : ""].filter(Boolean).join(" ");
    })
    .filter(Boolean);

  const languageProficiencies = (structured.languages ?? []).map((entry, idx) =>
    createLanguageProficiencyFromGeneral(entry.language, entry.general, `lang-${idx + 1}`)
  );

  return {
    fullName: structured.contact.fullName || "Applicant",
    email: structured.contact.email,
    phone: structured.contact.phone,
    location: structured.contact.location || locationInfo.location || "Mexico",
    city: locationInfo.city,
    region: locationInfo.region,
    country: locationInfo.country || "Mexico",
    ...(structured.contact.linkedin ? { linkedin: structured.contact.linkedin } : {}),
    ...(structured.contact.website ? { website: structured.contact.website } : {}),
    summary: structured.summary,
    skills: structured.skills,
    workHistory,
    education,
    experienceEntries: structured.experience,
    educationEntries: structured.education,
    projectEntries: structured.projects,
    certificationEntries: structured.certifications ?? [],
    languageProficiencies,
    structuredContent: structured,
    rawText,
  };
}

export async function reparseCvWithAiRequest(
  request: Request,
  deps: CvAiReparseDeps = {}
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
      return NextResponse.json(
        { error: "Authentication required for Smart Re-parse with AI." },
        { status: 401 }
      );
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
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const rawText = typeof body.rawText === "string" ? body.rawText.trim() : "";
  if (!rawText) {
    return NextResponse.json(
      { error: "Resume text is required for Smart Re-parse with AI." },
      { status: 400 }
    );
  }

  const requestedProvider =
    typeof body.provider === "string" && body.provider.trim()
      ? (body.provider.trim() as LLMProvider)
      : undefined;
  const requestedModel =
    typeof body.model === "string" && body.model.trim()
      ? body.model.trim()
      : undefined;

  let resolved: Awaited<ReturnType<typeof resolveAuthorizedByokProvider>>;
  try {
    resolved = await resolveAuthorizedByokProvider({
      supabase,
      userId: user.id,
      requestedProvider,
      requestedModel,
    });
  } catch (error) {
    if (error instanceof ByokNotConfiguredError) {
      return NextResponse.json(
        {
          error:
            "No AI Connection is configured yet. Add an AI Connection in Settings to use Smart Re-parse with AI.",
        },
        { status: 422 }
      );
    }
    if (error instanceof ByokValidationError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (error instanceof EncryptionConfigError || error instanceof ByokPersistenceError) {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    return NextResponse.json(
      { error: "Failed to resolve AI Connection." },
      { status: 500 }
    );
  }

  try {
    const result = await invokeProviderCompletion({
      provider: resolved.provider,
      apiKey: resolved.apiKey,
      model: resolved.model,
      systemPrompt: SYSTEM_PROMPT,
      messages: [
        {
          role: "user",
          content: `Parse the following resume text into the JSON schema:\n\n${rawText.slice(0, MAX_REPARSE_TEXT_CHARS)}`,
        },
      ],
      temperature: 0.1,
      maxTokens: 4096,
      fetchImpl,
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!result.ok || !result.payload) {
      return NextResponse.json(
        { error: result.error || "AI provider failed to re-parse resume." },
        { status: result.status || 502 }
      );
    }

    let parsedJson: unknown;
    try {
      parsedJson = extractJsonObject(result.payload.content);
    } catch {
      return NextResponse.json(
        { error: "AI returned malformed JSON while re-parsing resume." },
        { status: 422 }
      );
    }

    const normalized = normalizeStructuredResume(parsedJson);
    if (!normalized) {
      return NextResponse.json(
        { error: "AI response did not match the expected Resume Profile schema." },
        { status: 422 }
      );
    }

    const sanitized = sanitizeAiStructuredResume(normalized);
    const cvResult = buildParsedCvResultFromStructured(sanitized, rawText);

    return NextResponse.json(
      {
        ...cvResult,
        aiReparsed: true,
        provider: resolved.provider,
        model: resolved.model,
      },
      { status: 200 }
    );
  } catch (error) {
    if (isTimeoutError(error)) {
      return NextResponse.json(
        { error: "Smart Re-parse with AI timed out. Please try again." },
        { status: 504 }
      );
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Smart Re-parse with AI failed." },
      { status: 500 }
    );
  }
}
