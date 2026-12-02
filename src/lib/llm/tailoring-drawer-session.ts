import type {
  CloudResumeProfile,
  JobPosting,
  MultidimensionalScoreBreakdown,
  ResumeProfile,
  StructuredExperienceEntry,
  StructuredProjectEntry,
  StructuredResumeContent,
} from "@/lib/types";
import {
  normalizeStructuredResume,
  serializeStructuredResumeToMarkdown,
} from "@/lib/structured-resume";
import {
  computeMultidimensionalMatchScore,
  type ScoringOptions,
} from "@/lib/scoring";
import {
  MAX_RESUME_PROFILES,
  ResumeProfileApiError,
  createCloudResumeProfile,
  type ResumeProfileMutationResponse,
} from "@/lib/resume-profiles-client";
import {
  buildKeywordChecklist,
  type KeywordChecklistSummary,
} from "./tailoring-engine";
import { callLLM, LlmClientError } from "./client";
import type {
  TailoringDepth,
  TailoringHarnessResult,
} from "./tailoring-harness/types";
import {
  SUPPORTED_MODELS,
  type ByokStatusResponse,
  type LLMProvider,
} from "./types";

export interface TailoringProgressStage {
  delayMs: number;
  label: string;
}

export const TAILORING_PROGRESS_STAGES: readonly TailoringProgressStage[] = [
  { delayMs: 0, label: "Preparing verified keywords & section locks…" },
  { delayMs: 700, label: "Sending resume to your connected LLM…" },
  { delayMs: 2600, label: "Tailoring unlocked resume sections…" },
  { delayMs: 7000, label: "Validating truthful output & Match Score…" },
] as const;

export const TWEAK_PROGRESS_STAGES: readonly TailoringProgressStage[] = [
  { delayMs: 0, label: "Sending tweak to unlocked sections…" },
  { delayMs: 1200, label: "Waiting for your connected LLM…" },
  { delayMs: 4500, label: "Updating resume preview & Match Score…" },
] as const;

export function getProgressStageMessage(
  stages: readonly TailoringProgressStage[],
  stepIndex: number
): string {
  if (stages.length === 0) return "Processing…";
  const clamped = Math.max(0, Math.min(stages.length - 1, stepIndex));
  return stages[clamped].label;
}

const PROVIDER_DISPLAY_NAMES: Record<LLMProvider, string> = {
  anthropic: "Claude",
  openai: "OpenAI",
  gemini: "Gemini",
};

export interface LlmConnectionBadge {
  isConnected: boolean;
  label: string;
  providerLabel: string | null;
  modelLabel: string | null;
}

export function formatLlmConnectionBadge(
  status: Pick<ByokStatusResponse, "configured" | "activeProvider" | "activeModel">
): LlmConnectionBadge {
  if (!status.configured || !status.activeProvider) {
    return {
      isConnected: false,
      label: "Connect to your LLM",
      providerLabel: null,
      modelLabel: null,
    };
  }

  const providerLabel = PROVIDER_DISPLAY_NAMES[status.activeProvider];
  const modelMeta = SUPPORTED_MODELS[status.activeProvider].find(
    (m) => m.id === status.activeModel
  );
  const modelLabel = modelMeta?.name ?? status.activeModel ?? null;

  return {
    isConnected: true,
    label: modelLabel ? `${providerLabel} · ${modelLabel}` : providerLabel,
    providerLabel,
    modelLabel,
  };
}

export const TAILORABLE_SECTIONS = [
  "summary",
  "skills",
  "experience",
  "projects",
] as const;

export type TailorableSectionKey = (typeof TAILORABLE_SECTIONS)[number];

export interface TailorableSectionMeta {
  key: TailorableSectionKey;
  label: string;
  description: string;
}

export const TAILORABLE_SECTION_META: readonly TailorableSectionMeta[] = [
  {
    key: "summary",
    label: "Summary",
    description: "Reframe your professional headline and 2–3 sentence pitch.",
  },
  {
    key: "skills",
    label: "Skills",
    description: "Prioritize relevant skills and add candidate-ticked keywords.",
  },
  {
    key: "experience",
    label: "Work Experience",
    description: "Strengthen role impact bullets with Google XYZ alignment.",
  },
  {
    key: "projects",
    label: "Projects",
    description: "Highlight relevant portfolio or technical project outcomes.",
  },
] as const;

export interface StructuredTailoringParams {
  baseProfile: Pick<ResumeProfile, "id" | "name" | "targetRole" | "content" | "parsedSkills">;
  baseStructured: StructuredResumeContent;
  job: Partial<JobPosting>;
  selectedKeywords: string[];
  selectedSections: TailorableSectionKey[];
  additionalNotes?: string;
  provider?: LLMProvider;
  model?: string;
}

export interface StructuredTailoringResult {
  structuredContent: StructuredResumeContent;
  content: string;
  assistantReply: string;
  modifiedSections: TailorableSectionKey[];
  rawText: string;
}

function dedupeStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(trimmed);
    }
  }
  return out;
}

export function sanitizeSelectedSections(
  sections: readonly TailorableSectionKey[]
): TailorableSectionKey[] {
  const allowed = new Set<string>(TAILORABLE_SECTIONS);
  const seen = new Set<TailorableSectionKey>();
  const out: TailorableSectionKey[] = [];
  for (const section of sections) {
    if (allowed.has(section) && !seen.has(section)) {
      seen.add(section);
      out.push(section);
    }
  }
  return out;
}

function cloneStructuredResume(
  structured: StructuredResumeContent
): StructuredResumeContent {
  return {
    contact: { ...structured.contact },
    summary: structured.summary,
    skills: [...structured.skills],
    experience: structured.experience.map((entry) => ({
      ...entry,
      bullets: [...entry.bullets],
    })),
    education: structured.education.map((entry) => ({ ...entry })),
    projects: structured.projects.map((entry) => ({
      ...entry,
      bullets: [...entry.bullets],
    })),
    ...(structured.certifications
      ? { certifications: structured.certifications.map((entry) => ({ ...entry })) }
      : {}),
    ...(structured.languages
      ? { languages: structured.languages.map((entry) => ({ ...entry })) }
      : {}),
  };
}

function formatEditableSchemaExample(selectedSections: TailorableSectionKey[]): string {
  const fields: string[] = [
    `  "assistantReply": "Concise 1-2 sentence summary of honest edits applied."`,
  ];
  if (selectedSections.includes("summary")) {
    fields.push(`  "summary": "Rewritten professional summary grounded in real experience."`);
  }
  if (selectedSections.includes("skills")) {
    fields.push(`  "skills": ["SQL", "Python", "Power BI"]`);
  }
  if (selectedSections.includes("experience")) {
    fields.push(`  "experience": [
    {
      "id": "exp-1",
      "title": "Existing Role Title",
      "company": "Existing Company",
      "location": "Existing Location",
      "startDate": "Jan 2022",
      "endDate": "Present",
      "current": true,
      "bullets": ["Tailored bullet grounded strictly in candidate experience"]
    }
  ]`);
  }
  if (selectedSections.includes("projects")) {
    fields.push(`  "projects": [
    {
      "id": "proj-1",
      "name": "Existing Project Name",
      "role": "Creator",
      "startDate": "2023",
      "endDate": "2023",
      "url": "github.com/user/project",
      "bullets": ["Tailored project bullet grounded strictly in candidate work"]
    }
  ]`);
  }
  return `{\n${fields.join(",\n")}\n}`;
}

export function buildStructuredTailoringPrompt(
  params: StructuredTailoringParams
): string {
  const {
    baseProfile,
    baseStructured,
    job,
    selectedKeywords,
    additionalNotes,
  } = params;

  const allowedSections = sanitizeSelectedSections(params.selectedSections);
  const frozenSections = TAILORABLE_SECTIONS.filter(
    (s) => !allowedSections.includes(s)
  );
  const verifiedTickedKeywords = dedupeStrings(selectedKeywords);

  const baseMarkdown =
    baseProfile.content?.trim() ||
    serializeStructuredResumeToMarkdown(baseStructured);
  const checklist = buildKeywordChecklist(
    {
      content: baseMarkdown,
      parsedSkills:
        baseStructured.skills.length > 0
          ? baseStructured.skills
          : baseProfile.parsedSkills ?? [],
    },
    job
  );

  const verifiedSkillsBlock =
    verifiedTickedKeywords.length > 0
      ? `Candidate-Verified Keywords:\n- ${verifiedTickedKeywords.join(", ")}\nWeave ONLY these candidate-confirmed keywords naturally into editable sections where genuinely supported.`
      : "Candidate-Verified Keywords: NONE. Do NOT introduce any new skills missing from the base resume — strictly sharpen phrasing and Google XYZ impact using skills already evidenced in the base resume.";

  return `You are an Executive ATS Resume Strategist and Career Optimization Coach.

Tailor the candidate's structured Resume Profile for the target Job Posting while obeying strict truthfulness and section-lock constraints.

### STRICT TRUTHFULNESS GUARDRAILS:
1. Never invent companies, job titles, employment dates, degrees, certifications, metrics, or skills not supported by the base resume or explicitly listed under Candidate-Verified Keywords below.
2. If a skill appears in the Job Description but is NOT already in the base resume and NOT in Candidate-Verified Keywords below, DO NOT add or claim it.
3. Preserve exact employer names, dates, Spanish diacritics, proper nouns, and technical tokens (C++, C#, .NET, Power BI, SQL).
4. Apply the Google XYZ Impact Formula where helpful without inventing numbers.

### SECTION LOCKS:
- EDITABLE SECTIONS (you may revise ONLY these): ${allowedSections.join(", ")}
- FROZEN / READ-ONLY SECTIONS (DO NOT MODIFY — omit from output or leave verbatim): ${[...frozenSections, "contact", "education"].join(", ")}

### TARGET JOB POSTING:
- Title: ${job.title || "Target Role"}
- Company: ${job.company || "Target Company"}
${job.location ? `- Location: ${job.location}\n` : ""}${checklist.presentKeywords.length > 0 ? `- Skills Already Evidenced in Base Resume: ${checklist.presentKeywords.join(", ")}\n` : ""}
### CANDIDATE-VERIFIED KEYWORDS (FROM KEYWORD CHECKLIST):
${verifiedSkillsBlock}

### TARGET JOB DESCRIPTION:
\`\`\`
${job.description?.trim() || "Align with the target role title and candidate-verified skills above."}
\`\`\`

### CANDIDATE'S BASE STRUCTURED RESUME (${baseProfile.name}):
\`\`\`json
${JSON.stringify(baseStructured, null, 2)}
\`\`\`
${additionalNotes?.trim() ? `\n### CANDIDATE FOCUS NOTES:\n${additionalNotes.trim()}\n` : ""}
### REQUIRED OUTPUT FORMAT:
Return a single valid JSON object inside a \`\`\`json\`\`\` code block containing \`assistantReply\` plus ONLY the editable sections (${allowedSections.join(", ")}):

\`\`\`json
${formatEditableSchemaExample(allowedSections)}
\`\`\`
`;
}

function extractJsonObject(rawText: string): Record<string, unknown> | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  // 1. Check ```json ... ``` fenced blocks
  const fencedRe = /```(?:json)?\s*([\s\S]*?)\s*```/gi;
  let match: RegExpExecArray | null;
  while ((match = fencedRe.exec(trimmed)) !== null) {
    try {
      const parsed = JSON.parse(match[1].trim());
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // keep trying
    }
  }

  // 2. Direct JSON object fallback
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      const parsed = JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // fall through
    }
  }

  return null;
}

function mergeExperienceEntries(
  baseEntries: StructuredExperienceEntry[],
  incomingEntries: StructuredExperienceEntry[]
): StructuredExperienceEntry[] {
  if (incomingEntries.length === 0) return baseEntries.map((e) => ({ ...e, bullets: [...e.bullets] }));

  return baseEntries.map((matchedBase, idx) => {
    const inc =
      incomingEntries.find((e) => e.id && matchedBase.id && e.id === matchedBase.id) ??
      incomingEntries[idx];

    return {
      id: matchedBase.id || `exp-${idx + 1}`,
      title: matchedBase.title,
      company: matchedBase.company,
      location: matchedBase.location,
      startDate: matchedBase.startDate,
      endDate: matchedBase.endDate,
      current: matchedBase.current,
      bullets:
        inc && inc.bullets.length > 0
          ? inc.bullets
          : [...matchedBase.bullets],
    };
  });
}

function mergeProjectEntries(
  baseEntries: StructuredProjectEntry[],
  incomingEntries: StructuredProjectEntry[]
): StructuredProjectEntry[] {
  if (incomingEntries.length === 0) return baseEntries.map((p) => ({ ...p, bullets: [...p.bullets] }));

  return baseEntries.map((matchedBase, idx) => {
    const inc =
      incomingEntries.find((p) => p.id && matchedBase.id && p.id === matchedBase.id) ??
      incomingEntries[idx];

    const merged: StructuredProjectEntry = {
      id: matchedBase.id || `proj-${idx + 1}`,
      name: matchedBase.name,
      bullets:
        inc && inc.bullets.length > 0
          ? inc.bullets
          : [...matchedBase.bullets],
    };
    if (matchedBase.role) merged.role = matchedBase.role;
    if (matchedBase.startDate) merged.startDate = matchedBase.startDate;
    if (matchedBase.endDate) merged.endDate = matchedBase.endDate;
    if (matchedBase.url) merged.url = matchedBase.url;
    return merged;
  });
}

/**
 * Parses LLM structured tailoring output and deterministically enforces section
 * locks: `contact`, `education`, and any unticked section ALWAYS remain 100%
 * verbatim from `baseStructured`.
 */
export function parseAndMergeStructuredTailoring(
  rawText: string,
  baseStructured: StructuredResumeContent,
  selectedSections: readonly TailorableSectionKey[]
): StructuredTailoringResult {
  const parsed = extractJsonObject(rawText);
  if (!parsed) {
    throw new Error(
      "The AI model did not return valid structured JSON. Please try again or rephrase your instruction."
    );
  }

  const allowedSections = sanitizeSelectedSections(selectedSections);
  const next = cloneStructuredResume(baseStructured);
  const modifiedSections: TailorableSectionKey[] = [];

  // Normalize only the known structured keys from parsed JSON
  const normalizedIncoming = normalizeStructuredResume({
    contact: {},
    ...(typeof parsed.summary === "string" ? { summary: parsed.summary } : {}),
    ...(Array.isArray(parsed.skills) ? { skills: parsed.skills } : {}),
    ...(Array.isArray(parsed.experience) ? { experience: parsed.experience } : {}),
    ...(Array.isArray(parsed.projects) ? { projects: parsed.projects } : {}),
  });

  if (
    allowedSections.includes("summary") &&
    typeof parsed.summary === "string" &&
    parsed.summary.trim().length > 0 &&
    normalizedIncoming
  ) {
    if (normalizedIncoming.summary !== baseStructured.summary) {
      modifiedSections.push("summary");
    }
    next.summary = normalizedIncoming.summary;
  }

  if (
    allowedSections.includes("skills") &&
    Array.isArray(parsed.skills) &&
    normalizedIncoming &&
    normalizedIncoming.skills.length > 0
  ) {
    const changed =
      JSON.stringify(normalizedIncoming.skills) !==
      JSON.stringify(baseStructured.skills);
    if (changed) {
      modifiedSections.push("skills");
    }
    next.skills = normalizedIncoming.skills;
  }

  if (
    allowedSections.includes("experience") &&
    Array.isArray(parsed.experience) &&
    normalizedIncoming &&
    normalizedIncoming.experience.length > 0
  ) {
    const mergedExp = mergeExperienceEntries(
      baseStructured.experience,
      normalizedIncoming.experience
    );
    if (JSON.stringify(mergedExp) !== JSON.stringify(baseStructured.experience)) {
      modifiedSections.push("experience");
    }
    next.experience = mergedExp;
  }

  if (
    allowedSections.includes("projects") &&
    Array.isArray(parsed.projects) &&
    normalizedIncoming &&
    normalizedIncoming.projects.length > 0
  ) {
    const mergedProj = mergeProjectEntries(
      baseStructured.projects,
      normalizedIncoming.projects
    );
    if (JSON.stringify(mergedProj) !== JSON.stringify(baseStructured.projects)) {
      modifiedSections.push("projects");
    }
    next.projects = mergedProj;
  }

  const content = serializeStructuredResumeToMarkdown(next);
  const assistantReplyRaw =
    typeof parsed.assistantReply === "string"
      ? parsed.assistantReply.trim()
      : typeof parsed.message === "string"
        ? parsed.message.trim()
        : "";

  const assistantReply =
    assistantReplyRaw ||
    (modifiedSections.length > 0
      ? `Tailored ${modifiedSections.join(", ")} to strengthen alignment with the target Job Posting.`
      : "Reviewed your Resume Profile — no additional edits were needed in the selected sections.");

  return {
    structuredContent: next,
    content,
    assistantReply,
    modifiedSections,
    rawText,
  };
}

export interface TailoringScoreSnapshot {
  score: number;
  breakdown: MultidimensionalScoreBreakdown;
  checklist: KeywordChecklistSummary;
}

/**
 * Evaluates a structured + markdown resume snapshot against a Job Posting
 * to produce live Before/After Match Score and remaining missing keywords.
 */
export function evaluateTailoredResumeScore(
  structuredContent: StructuredResumeContent,
  markdownContent: string,
  profileMeta: Pick<ResumeProfile, "id" | "name" | "targetRole">,
  job: Partial<JobPosting>,
  scoringOptions?: ScoringOptions
): TailoringScoreSnapshot {
  const effectiveMarkdown =
    markdownContent.trim() || serializeStructuredResumeToMarkdown(structuredContent);
  const parsedSkills = [...structuredContent.skills];

  const ephemeralProfile: ResumeProfile = {
    id: profileMeta.id,
    name: profileMeta.name,
    targetRole: profileMeta.targetRole,
    content: effectiveMarkdown,
    structuredContent,
    parsedSkills,
    updatedAt: new Date().toISOString(),
  };

  const breakdown = computeMultidimensionalMatchScore(
    ephemeralProfile,
    job,
    scoringOptions
  );
  const checklist = buildKeywordChecklist(
    {
      content: effectiveMarkdown,
      parsedSkills,
    },
    job
  );

  return {
    score: breakdown.overall,
    breakdown,
    checklist,
  };
}

export interface TailoringChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  updatedSections?: TailorableSectionKey[];
  scoreAfter?: number;
}

export interface TweakChatTurnParams {
  currentStructured: StructuredResumeContent;
  currentContent: string;
  baseProfile: Pick<ResumeProfile, "id" | "name" | "targetRole">;
  job: Partial<JobPosting>;
  selectedKeywords: string[];
  selectedSections: TailorableSectionKey[];
  history: TailoringChatMessage[];
  instruction: string;
  provider?: LLMProvider;
  model?: string;
}

export function buildTweakChatPrompt(params: TweakChatTurnParams): string {
  const {
    currentStructured,
    job,
    selectedKeywords,
    history,
    instruction,
  } = params;

  const allowedSections = sanitizeSelectedSections(params.selectedSections);
  const frozenSections = TAILORABLE_SECTIONS.filter(
    (s) => !allowedSections.includes(s)
  );
  const verifiedTickedKeywords = dedupeStrings(selectedKeywords);

  const recentHistory = history
    .slice(-6)
    .map((m) => `${m.role === "user" ? "Candidate" : "Assistant"}: ${m.content}`)
    .join("\n");

  const verifiedSkillsLine =
    verifiedTickedKeywords.length > 0
      ? `Candidate-Verified Keywords allowed: ${verifiedTickedKeywords.join(", ")}`
      : "Candidate-Verified Keywords allowed: NONE (do not introduce new unverified skills).";

  return `You are continuing an interactive FlowFRU Tailoring Session via AI Tweak Chat.

Apply the candidate's follow-up instruction to the CURRENT tailored structured resume while strictly honoring section locks and truthfulness.

### STRICT RULES:
1. Never fabricate employers, dates, degrees, metrics, or skills not already in the current resume or listed as Candidate-Verified Keywords.
2. EDITABLE SECTIONS (you may modify ONLY these): ${allowedSections.join(", ")}
3. FROZEN / READ-ONLY SECTIONS (DO NOT MODIFY): ${[...frozenSections, "contact", "education"].join(", ")}
4. Return ONLY the sections you change (plus \`assistantReply\`); unchanged editable sections may be omitted or returned verbatim.
5. ${verifiedSkillsLine}

### TARGET JOB POSTING:
- Title: ${job.title || "Target Role"}
- Company: ${job.company || "Target Company"}

### CURRENT TAILORED STRUCTURED RESUME:
\`\`\`json
${JSON.stringify(currentStructured, null, 2)}
\`\`\`
${recentHistory ? `\n### RECENT CHAT CONTEXT:\n${recentHistory}\n` : ""}
### CANDIDATE TWEAK INSTRUCTION:
${instruction.trim()}

### REQUIRED OUTPUT FORMAT:
Return a single valid JSON object inside a \`\`\`json\`\`\` code block with \`assistantReply\` and any modified keys from (${allowedSections.join(", ")}):

\`\`\`json
${formatEditableSchemaExample(allowedSections)}
\`\`\`
`;
}

const TAILORING_SYSTEM_PROMPT =
  "You are an honest, precision ATS resume tailoring strategist. Respond strictly with valid JSON inside a ```json``` code block. Never fabricate unverified skills, companies, dates, or degrees, and never modify frozen sections.";

/**
 * Runs Stage 1 section-constrained structured tailoring exclusively through the
 * authenticated server-side BYOK proxy (`/api/llm/generate`).
 */
export async function runStructuredTailoring(
  params: StructuredTailoringParams,
  fetchImpl: typeof fetch = fetch
): Promise<StructuredTailoringResult> {
  const allowedSections = sanitizeSelectedSections(params.selectedSections);
  if (allowedSections.length === 0) {
    throw new Error("Select at least one section to tailor before generating.");
  }

  const prompt = buildStructuredTailoringPrompt({
    ...params,
    selectedSections: allowedSections,
  });

  const response = await callLLM(
    {
      provider: params.provider,
      model: params.model,
      messages: [{ role: "user", content: prompt }],
      systemPrompt: TAILORING_SYSTEM_PROMPT,
      temperature: 0.35,
    },
    fetchImpl
  );

  return parseAndMergeStructuredTailoring(
    response.content,
    params.baseStructured,
    allowedSections
  );
}

/**
 * Runs a Stage 2 AI Tweak Chat follow-up turn exclusively through the
 * authenticated server-side BYOK proxy (`/api/llm/generate`).
 */
export async function runTweakChatTurn(
  params: TweakChatTurnParams,
  fetchImpl: typeof fetch = fetch
): Promise<StructuredTailoringResult> {
  const trimmedInstruction = params.instruction.trim();
  if (!trimmedInstruction) {
    throw new Error("Enter a tweak instruction to refine your resume.");
  }

  const allowedSections = sanitizeSelectedSections(params.selectedSections);
  if (allowedSections.length === 0) {
    throw new Error("At least one resume section must be unlocked to apply AI tweaks.");
  }

  const prompt = buildTweakChatPrompt({
    ...params,
    instruction: trimmedInstruction,
    selectedSections: allowedSections,
  });

  const response = await callLLM(
    {
      provider: params.provider,
      model: params.model,
      messages: [{ role: "user", content: prompt }],
      systemPrompt: TAILORING_SYSTEM_PROMPT,
      temperature: 0.35,
    },
    fetchImpl
  );

  return parseAndMergeStructuredTailoring(
    response.content,
    params.currentStructured,
    allowedSections
  );
}

export interface UseTailoredCvPlan {
  needsOverridePicker: boolean;
  defaultOverrideProfileId: string | null;
  defaultCvTitle: string;
}

export function buildDefaultTailoredCvTitle(
  baseProfileName: string,
  job: Partial<JobPosting>
): string {
  const company = job.company?.trim();
  const title = job.title?.trim();
  const baseName = baseProfileName.trim() || "Tailored Resume";

  if (company && title) {
    const candidate = `${title} — ${company}`;
    return candidate.length <= 72 ? candidate : `${baseName} (${company})`.slice(0, 72);
  }
  if (company) {
    return `${baseName} (${company})`.slice(0, 72);
  }
  if (title) {
    return `${title} — Tailored`.slice(0, 72);
  }
  return `${baseName} (Tailored)`.slice(0, 72);
}

/**
 * Computes whether clicking "Use this CV for this job" requires the inline
 * 5-CV slot-override picker (defaulting to the base Resume Profile tailored from).
 */
export function planUseTailoredCv(input: {
  profiles: readonly Pick<CloudResumeProfile, "id" | "name">[];
  baseProfile: Pick<ResumeProfile, "id" | "name">;
  job: Partial<JobPosting>;
}): UseTailoredCvPlan {
  const { profiles, baseProfile, job } = input;
  const needsOverridePicker = profiles.length >= MAX_RESUME_PROFILES;
  const baseInProfiles = profiles.some((p) => p.id === baseProfile.id);
  const defaultOverrideProfileId = baseInProfiles
    ? baseProfile.id
    : profiles[0]?.id ?? null;

  return {
    needsOverridePicker,
    defaultOverrideProfileId,
    defaultCvTitle: buildDefaultTailoredCvTitle(baseProfile.name, job),
  };
}

export interface CommitUseTailoredCvInput {
  name: string;
  targetRole?: string;
  structuredContent: StructuredResumeContent;
  content: string;
  overrideProfileId?: string;
}

/**
 * Atomically saves (or overrides a 5/5 slot) the tailored Resume Profile,
 * promotes it to Active Resume, and syncs career-only fields into Candidate
 * Profile in a single authenticated `POST /api/resumes` round-trip.
 */
export async function commitUseTailoredCv(
  input: CommitUseTailoredCvInput,
  fetchImpl?: typeof fetch
): Promise<ResumeProfileMutationResponse> {
  const payload = {
    name: input.name.trim() || "Tailored Resume",
    targetRole: input.targetRole?.trim() || undefined,
    structuredContent: input.structuredContent,
    content:
      input.content.trim() ||
      serializeStructuredResumeToMarkdown(input.structuredContent),
    parsedSkills: [...input.structuredContent.skills],
    isActive: true,
    syncToProfile: true,
    ...(input.overrideProfileId
      ? { overrideProfileId: input.overrideProfileId }
      : {}),
  };

  if (!fetchImpl) {
    return createCloudResumeProfile(payload);
  }

  const res = await fetchImpl("/api/resumes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    const errObj =
      data && typeof data === "object"
        ? (data as { error?: string; code?: string })
        : {};
    throw new ResumeProfileApiError(
      errObj.error || `Failed to save tailored Resume Profile (${res.status}).`,
      res.status,
      errObj.code
    );
  }

  return data as ResumeProfileMutationResponse;
}

export interface RunTailoringHarnessClientInput {
  mode: TailoringDepth;
  baseProfile: Pick<ResumeProfile, "id" | "name" | "targetRole" | "content" | "parsedSkills">;
  baseStructured: StructuredResumeContent;
  job: Partial<JobPosting>;
  selectedKeywords: string[];
  selectedSections: TailorableSectionKey[];
  additionalNotes?: string;
  tweakInstruction?: string;
  tweakHistory?: TailoringChatMessage[];
  scoringOptions?: {
    candidateCitizenship?: string | null;
    secondaryCitizenship?: string | null;
  };
  provider?: LLMProvider;
  model?: string;
}

/**
 * Invokes FlowFRU's unified server-side Tailoring Harness (`POST /api/tailoring/run`)
 * supporting both Quick Rewrite (`maxTurns = 1`) and Deep Tailor (`maxTurns <= 4`
 * with max 1 automatic critic self-repair turn). Plaintext BYOK Keys and verified
 * Career Memories are loaded strictly on the server.
 */
export async function runTailoringHarnessClient(
  input: RunTailoringHarnessClientInput,
  fetchImpl: typeof fetch = fetch
): Promise<TailoringHarnessResult> {
  const allowedSections = sanitizeSelectedSections(input.selectedSections);
  if (allowedSections.length === 0) {
    throw new Error("Select at least one section to tailor before generating.");
  }

  const res = await fetchImpl("/api/tailoring/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...input,
      selectedSections: allowedSections,
    }),
  });

  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    const errObj =
      data && typeof data === "object" ? (data as { error?: string }) : {};
    throw new LlmClientError(
      errObj.error || `Tailoring Harness request failed (${res.status}).`,
      res.status
    );
  }

  return data as TailoringHarnessResult;
}
