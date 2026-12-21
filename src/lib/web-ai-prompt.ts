import {
  CareerMemoryValidationError,
  rankCareerMemoriesForJob,
  validateCareerMemoryPayload,
  type CareerMemoryKind,
  type CareerMemoryRecord,
  type CreateCareerMemoryInput,
  type JobMemoryMatchInput,
  type NormalizedCareerMemoryPayload,
  type RankedCareerMemory,
  type VerifiedMetric,
} from "@/lib/career-memory-types";
import {
  normalizeStructuredResume,
  resolveStructuredResumeContent,
  serializeStructuredResumeToMarkdown,
  type StructuredResumeContent,
} from "@/lib/structured-resume";
import type { JobPosting } from "@/lib/types";
import {
  cloneStructuredResume,
  extractJsonObject,
} from "@/lib/llm/structured-helpers";
import {
  TAILORABLE_SECTIONS,
  sanitizeSelectedSections,
  type TailorableSectionKey,
} from "@/lib/llm/tailoring-drawer-session";
import {
  ONE_PAGE_PROMPT_BUDGET_BLOCK,
  WRITING_RUBRIC,
} from "@/lib/llm/tailoring-harness/prompts";
import {
  enforceLockedFieldsAndVerify,
  sanitizePromptInput,
} from "@/lib/llm/tailoring-harness/verification";

export type WebAiPromptMode = "tailor" | "interview";
export type WebAiPromptDepth = "quick" | "deep";

export const WEB_AI_TOP_K_BY_DEPTH: Readonly<Record<WebAiPromptDepth, number>> = {
  quick: 3,
  deep: 6,
} as const;

export type WebAiProviderId = "gemini" | "chatgpt" | "claude";

export const DEFAULT_WEB_AI_PROVIDER_ID: WebAiProviderId = "gemini";
export const WEB_AI_PROVIDER_STORAGE_KEY = "flowfru_web_ai_provider" as const;

export interface WebAiProviderLink {
  id: WebAiProviderId;
  name: string;
  label: string;
  url: string;
  hostLabel: string;
}

export const WEB_AI_PROVIDER_LINKS: readonly WebAiProviderLink[] = [
  {
    id: "gemini",
    name: "Google Gemini",
    label: "Open Gemini",
    url: "https://gemini.google.com/app",
    hostLabel: "gemini.google.com",
  },
  {
    id: "chatgpt",
    name: "ChatGPT",
    label: "Open ChatGPT",
    url: "https://chatgpt.com/",
    hostLabel: "chatgpt.com",
  },
  {
    id: "claude",
    name: "Claude",
    label: "Open Claude",
    url: "https://claude.ai/new",
    hostLabel: "claude.ai",
  },
] as const;

export function isWebAiProviderId(value: unknown): value is WebAiProviderId {
  return value === "gemini" || value === "chatgpt" || value === "claude";
}

export function getWebAiProviderById(id: WebAiProviderId): WebAiProviderLink {
  return (
    WEB_AI_PROVIDER_LINKS.find((provider) => provider.id === id) ??
    WEB_AI_PROVIDER_LINKS[0]
  );
}

export interface WebAiProviderStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function readSavedWebAiProvider(
  storage?: WebAiProviderStorageLike | null
): WebAiProviderId {
  try {
    const resolved =
      storage ??
      (typeof window !== "undefined" && window.localStorage
        ? window.localStorage
        : null);
    const raw = resolved?.getItem(WEB_AI_PROVIDER_STORAGE_KEY);
    return isWebAiProviderId(raw) ? raw : DEFAULT_WEB_AI_PROVIDER_ID;
  } catch {
    return DEFAULT_WEB_AI_PROVIDER_ID;
  }
}

export function saveWebAiProvider(
  storage: WebAiProviderStorageLike | null | undefined,
  providerId: WebAiProviderId
): void {
  try {
    const resolved =
      storage ??
      (typeof window !== "undefined" && window.localStorage
        ? window.localStorage
        : null);
    resolved?.setItem(WEB_AI_PROVIDER_STORAGE_KEY, providerId);
  } catch {
    // Ignore storage quota / privacy mode failures
  }
}

export interface PromptYourAiReadinessInput {
  depth: WebAiPromptDepth | null;
  missingKeywordsCount: number;
  selectedKeywordsCount: number;
  noneOfTheseApply: boolean;
}

/**
 * Gates launching "Prompt Your AI": requires an explicit tailoring depth choice
 * AND keyword readiness (at least one missing keyword checked, zero missing
 * keywords, or "None of these apply" ticked).
 */
export function canLaunchPromptYourAi(
  input: PromptYourAiReadinessInput
): boolean {
  if (input.depth !== "quick" && input.depth !== "deep") {
    return false;
  }
  return (
    input.missingKeywordsCount === 0 ||
    input.selectedKeywordsCount > 0 ||
    input.noneOfTheseApply
  );
}

export interface WebAiActiveResumeInput {
  name?: string | null;
  targetRole?: string | null;
  content?: string | null;
  structuredContent?: StructuredResumeContent | null;
  parsedSkills?: string[] | null;
}

export interface BuildWebAiPromptInput {
  mode: WebAiPromptMode;
  depth?: WebAiPromptDepth;
  activeResume?: WebAiActiveResumeInput | null;
  job?: Partial<JobPosting> | null;
  selectedKeywords?: readonly string[];
  presentKeywords?: readonly string[];
  missingKeywords?: readonly string[];
  selectedSections?: readonly TailorableSectionKey[];
  careerMemories?: readonly CareerMemoryRecord[];
  focusTopic?: string | null;
  additionalNotes?: string | null;
  onePageTarget?: boolean;
}

export interface BuiltWebAiPrompt {
  prompt: string;
  selectedMemories: RankedCareerMemory[];
  totalVerifiedMemories: number;
  excludedDraftCount: number;
  topKLimit: number;
  estimatedTokens: number;
}

function dedupeTrimmed(values: readonly string[] | undefined): string[] {
  if (!values || values.length === 0) return [];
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

/**
 * Selects strictly the top-K job-ranked verified Career Memory cards
 * (top 3 for Quick, top 6 for Deep), never including draft cards and never
 * dumping the candidate's full memory bank into a Web AI prompt.
 */
export function selectTopKVerifiedMemoriesForWebAi(
  memories: readonly CareerMemoryRecord[],
  job: Partial<JobPosting> | JobMemoryMatchInput | null | undefined,
  depth: WebAiPromptDepth = "quick",
  focusTopic?: string | null
): RankedCareerMemory[] {
  const limit = WEB_AI_TOP_K_BY_DEPTH[depth] ?? WEB_AI_TOP_K_BY_DEPTH.quick;
  const matchInput: JobMemoryMatchInput = job
    ? {
        title: job.title,
        company: job.company,
        requiredSkills: job.requiredSkills,
        description: job.description,
        rawText: "rawText" in job ? job.rawText : undefined,
      }
    : {
        title: focusTopic ?? undefined,
      };

  return rankCareerMemoriesForJob([...memories], matchInput, {
    verifiedOnly: true,
    limit,
  });
}

function formatRankedMemoriesForPrompt(
  ranked: readonly RankedCareerMemory[],
  totalVerified: number,
  topKLimit: number
): string {
  const header = `Showing top ${ranked.length} job-ranked verified Career Memory cards (bounded to top ${topKLimit} of ${totalVerified} verified cards):`;
  const lines = ranked.map(({ memory, matchedSkills }, index) => {
    const label =
      memory.kind === "experience_story"
        ? memory.title ?? "Experience Story"
        : memory.questionPrompt ?? "Reusable Answer";
    const roleMeta = [memory.linkedRole, memory.linkedCompany]
      .filter(Boolean)
      .join(" @ ");
    const body =
      memory.kind === "experience_story"
        ? [
            memory.context ? `Context: ${sanitizePromptInput(memory.context)}` : "",
            memory.actionsAndDecisions
              ? `Actions & Decisions: ${sanitizePromptInput(memory.actionsAndDecisions)}`
              : "",
          ]
            .filter(Boolean)
            .join(" | ")
        : `Answer: ${sanitizePromptInput(memory.answer ?? "")}`;
    const metrics =
      memory.verifiedMetrics.length > 0
        ? memory.verifiedMetrics
            .map(
              (m) =>
                `${m.value} (${m.label}${m.timeframe ? `, ${m.timeframe}` : ""})`
            )
            .join("; ")
        : "none";
    const overlap =
      matchedSkills.length > 0
        ? ` | Job skill overlap: ${matchedSkills.join(", ")}`
        : "";
    return `${index + 1}. [${memory.id}] ${label}${roleMeta ? ` (${roleMeta})` : ""}\n   ${body}\n   Verified Metrics: ${metrics}\n   Skills: ${memory.skills.join(", ") || "none"}${overlap}`;
  });

  return `${header}\n${lines.join("\n")}`;
}

function stripPiiForWebAiPrompt(structured: StructuredResumeContent): {
  editableResume: {
    summary: string;
    skills: string[];
    experience: StructuredResumeContent["experience"];
    projects: StructuredResumeContent["projects"];
  };
  readOnlyQualifications: {
    education: StructuredResumeContent["education"];
    certifications?: StructuredResumeContent["certifications"];
    languages?: StructuredResumeContent["languages"];
  };
} {
  const editableResume = {
    summary: structured.summary,
    skills: [...structured.skills],
    experience: structured.experience.map((exp) => ({
      ...exp,
      bullets: [...exp.bullets],
    })),
    projects: structured.projects.map((proj) => ({
      ...proj,
      bullets: [...proj.bullets],
    })),
  };

  const readOnlyQualifications: {
    education: StructuredResumeContent["education"];
    certifications?: StructuredResumeContent["certifications"];
    languages?: StructuredResumeContent["languages"];
  } = {
    education: structured.education.map((edu) => ({ ...edu })),
  };

  if (structured.certifications && structured.certifications.length > 0) {
    readOnlyQualifications.certifications = structured.certifications.map(
      (cert) => ({ ...cert })
    );
  }
  if (structured.languages && structured.languages.length > 0) {
    readOnlyQualifications.languages = structured.languages.map((lang) => ({
      ...lang,
    }));
  }

  return { editableResume, readOnlyQualifications };
}

function buildOutputSchemaBlock(
  mode: WebAiPromptMode,
  depth: WebAiPromptDepth,
  allowedSections: readonly TailorableSectionKey[]
): string {
  const resumeFields: string[] = [];
  if (allowedSections.includes("summary")) {
    resumeFields.push(
      `    "summary": "2-3 sentence tailored summary grounded strictly in real experience"`
    );
  }
  if (allowedSections.includes("skills")) {
    resumeFields.push(`    "skills": ["Existing Skill", "Candidate-Verified Skill"]`);
  }
  if (allowedSections.includes("experience")) {
    resumeFields.push(
      `    "experience": [{ "id": "exp-1", "title": "<LOCKED>", "company": "<LOCKED>", "location": "<LOCKED>", "startDate": "<LOCKED>", "endDate": "<LOCKED>", "current": true, "bullets": ["Action-verb XYZ/CAR bullet grounded in resume or verified context"] }]`
    );
  }
  if (allowedSections.includes("projects")) {
    resumeFields.push(
      `    "projects": [{ "id": "proj-1", "name": "<LOCKED>", "bullets": ["Grounded project outcome bullet"] }]`
    );
  }

  const tailoredResumeSnippet =
    mode === "tailor"
      ? `{\n${resumeFields.join(",\n")}\n  }`
      : `null`;

  const memoriesSnippet =
    mode === "tailor" && depth === "quick"
      ? `[]`
      : `[
    {
      "kind": "experience_story",
      "title": "Short descriptive title of the project or impact story",
      "linkedCompany": "Employer name or null",
      "linkedRole": "Role title or null",
      "context": "Problem, scale, and constraints shared by the candidate",
      "actionsAndDecisions": "Concrete technical choices, trade-offs, and ownership shared by the candidate",
      "verifiedMetrics": [
        { "value": "42%", "label": "exact metric confirmed by the candidate", "timeframe": "Q3 2025" }
      ],
      "skills": ["SQL", "dbt"]
    },
    {
      "kind": "reusable_answer",
      "questionPrompt": "Common interview or application question",
      "answer": "Concise, verified reusable answer in the candidate's voice",
      "linkedCompany": null,
      "linkedRole": null,
      "verifiedMetrics": [],
      "skills": ["Python"]
    }
  ]`;

  return `\`\`\`json
{
  "assistantReply": "Concise 1-2 sentence summary of tailored edits applied${
    mode === "tailor" && depth === "quick" ? "" : " and new experience notes captured"
  }.",
  "newCareerMemories": ${memoriesSnippet},
  "tailoredResume": ${tailoredResumeSnippet}
}
\`\`\``;
}

/**
 * Generates a neutral, PII-free Web AI prompt for Google Gemini, ChatGPT, or
 * Claude containing the candidate's contact-stripped resume, read-only
 * education/certifications/languages context, full Job Posting description,
 * candidate-selected Keyword Checklist items, and strictly top-K job-ranked
 * verified Career Memory cards when present (3 for Quick, 6 for Deep).
 */
export function buildWebAiSingleChatPrompt(
  input: BuildWebAiPromptInput
): BuiltWebAiPrompt {
  const depth: WebAiPromptDepth = input.depth === "deep" ? "deep" : "quick";
  const topKLimit = WEB_AI_TOP_K_BY_DEPTH[depth];
  const allMemories = input.careerMemories ?? [];
  const totalVerifiedMemories = allMemories.filter(
    (m) => m.status === "verified"
  ).length;
  const excludedDraftCount = allMemories.filter(
    (m) => m.status !== "verified"
  ).length;

  const selectedMemories = selectTopKVerifiedMemoriesForWebAi(
    allMemories,
    input.job,
    depth,
    input.focusTopic
  );

  const allowedSections =
    input.selectedSections && input.selectedSections.length > 0
      ? sanitizeSelectedSections(input.selectedSections)
      : [...TAILORABLE_SECTIONS];
  const frozenSections = TAILORABLE_SECTIONS.filter(
    (s) => !allowedSections.includes(s)
  );

  const selectedKeywords = dedupeTrimmed(input.selectedKeywords);
  const presentKeywords = dedupeTrimmed(input.presentKeywords);
  const missingKeywords = dedupeTrimmed(input.missingKeywords);
  const uncheckedKeywords = missingKeywords.filter(
    (kw) => !selectedKeywords.some((sel) => sel.toLowerCase() === kw.toLowerCase())
  );

  const structuredResume = input.activeResume
    ? input.activeResume.structuredContent ??
      (input.activeResume.content
        ? resolveStructuredResumeContent({
            content: input.activeResume.content,
            parsedSkills: input.activeResume.parsedSkills ?? undefined,
          })
        : null)
    : null;

  const piiStripped = structuredResume
    ? stripPiiForWebAiPrompt(structuredResume)
    : null;

  const resumeBlock = piiStripped
    ? `\`\`\`json\n${JSON.stringify(piiStripped.editableResume, null, 2)}\n\`\`\``
    : "No resume attached yet. Ask the candidate for their role, company, and scope details.";

  const hasReadOnlyQualifications = Boolean(
    piiStripped &&
      (piiStripped.readOnlyQualifications.education.length > 0 ||
        (piiStripped.readOnlyQualifications.certifications?.length ?? 0) > 0 ||
        (piiStripped.readOnlyQualifications.languages?.length ?? 0) > 0)
  );

  const readOnlyQualificationsSection =
    piiStripped && hasReadOnlyQualifications
      ? `\n### READ-ONLY QUALIFICATIONS CONTEXT (DO NOT REWRITE OR ALTER)\nUse the candidate's education, certifications, and languages below strictly as read-only context when evaluating role fit. Do NOT rewrite or mutate these locked facts:\n\`\`\`json\n${JSON.stringify(piiStripped.readOnlyQualifications, null, 2)}\n\`\`\`\n`
      : "";

  const hasJob = Boolean(
    input.job && (input.job.title || input.job.company || input.job.description)
  );
  const safeJd = input.job?.description
    ? sanitizePromptInput(input.job.description.trim())
    : "";

  const jobSection = hasJob
    ? `### TARGET JOB POSTING
- Title: ${sanitizePromptInput(input.job?.title ?? "Target Role")}
- Company: ${sanitizePromptInput(input.job?.company ?? "Target Company")}${
        input.job?.location
          ? `\n- Location: ${sanitizePromptInput(input.job.location)}`
          : ""
      }${
        presentKeywords.length > 0
          ? `\n- Keywords Already Evidenced in Resume: ${presentKeywords.join(", ")}`
          : ""
      }

Full Job Posting Description:
\`\`\`
${safeJd || "No full description text provided; focus on the role title and Keyword Checklist below."}
\`\`\``
    : `### INTERVIEW FOCUS
- Topic / Role / Question: ${sanitizePromptInput(input.focusTopic?.trim() || "Deepen a high-impact role or project from my resume")}`;

  const keywordSection = `### CANDIDATE-SELECTED KEYWORD CHECKLIST
- Candidate-Verified Keywords Allowed to Add: ${
    selectedKeywords.length > 0
      ? selectedKeywords.join(", ")
      : "NONE — do NOT claim any new skill missing from the resume unless the candidate explicitly confirms real experience."
  }${
    uncheckedKeywords.length > 0
      ? `\n- Unchecked Job Keywords (DO NOT fabricate${
          input.mode === "tailor" && depth === "deep"
            ? "; you may clarify briefly if directly relevant during the interview"
            : ""
        }): ${uncheckedKeywords.join(", ")}`
      : ""
  }`;

  const isQuickTailor = input.mode === "tailor" && depth === "quick";
  const isDeepTailor = input.mode === "tailor" && depth === "deep";

  const workflowGoal = isQuickTailor
    ? `You are acting as a senior technical recruiter and ATS resume strategist inside this Web AI chat (Gemini, ChatGPT, or Claude).
Run a single-shot direct CV rewrite:
1. Do NOT ask interview or follow-up questions.
2. Immediately tailor the candidate's resume for the target job posting in ONE direct reply, grounded strictly in the resume${
        selectedMemories.length > 0 ? ", the verified experience context cards below," : ""
      } and the candidate-selected Keyword Checklist.
3. Output ONE valid \`\`\`json\`\`\` code block matching the closing schema below so the tailored resume can be saved cleanly (unchanging personal contact details are intentionally omitted and re-attached locally).`
    : isDeepTailor
      ? `You are acting as a senior recruiter grilling a candidate before tailoring their resume for a target role (Gemini, ChatGPT, or Claude).
Run a deep, structured interactive tailoring interview:
1. Ask ONE focused question at a time targeting specific weak or unquantified bullets and job gaps in the candidate's resume.
2. For every question, provide 2–3 recommended multiple-choice answers (labeled A, B, C) tailored to the candidate's background PLUS a custom fill-in option ("D. Other / answer in your own words") so they can reply quickly or add exact details.
3. Wait for the candidate's reply after each question. There is NO fixed maximum question cap — keep probing naturally until you have full context across the key bullets and role gaps, OR until the candidate says they are ready to generate the tailored CV.
4. Once full context is gathered (or the candidate says they are ready), conclude with a SINGLE valid \`\`\`json\`\`\` code block containing BOTH \`tailoredResume\` AND \`newCareerMemories\` (capturing only newly confirmed stories, decisions, and verified metrics from this chat).`
      : `You are acting as a senior technical recruiter conducting a structured career experience interview (Gemini, ChatGPT, or Claude).
Run a concise, high-signal interview:
1. Ask ONE focused question at a time covering (a) Scope & Context, (b) Key Technical Decisions & Trade-offs, and (c) Measurable Outcomes (verified numbers only).
2. With each question, offer 2–3 recommended multiple-choice answers plus a custom fill-in option so the candidate can reply fast.
3. When full context is captured (or when the candidate says they are ready to finish), conclude with a SINGLE valid \`\`\`json\`\`\` code block containing \`newCareerMemories\` (and \`tailoredResume: null\`).`;

  const onePageNote =
    input.mode === "tailor" && input.onePageTarget !== false
      ? `\n${ONE_PAGE_PROMPT_BUDGET_BLOCK}\n`
      : "";

  const sectionLocks =
    input.mode === "tailor"
      ? `\n### SECTION LOCKS & IMMUTABLE IDENTITY FIELDS
- EDITABLE SECTIONS: ${allowedSections.join(", ")}
- READ-ONLY / LOCKED SECTIONS (DO NOT REWRITE): ${[...frozenSections, "contact", "education", "certifications", "languages"].join(", ")}
- Personal contact information (name, email, phone, location, profile URLs) is intentionally omitted and will be re-attached locally.
- NEVER mutate education entries, certifications, languages, employer names, job titles, employment dates, project names/dates/URLs, or remove existing skills.`
      : `\n### READ-ONLY QUALIFICATIONS RULE
- Personal contact information is intentionally omitted. Treat education, certifications, and languages strictly as read-only context.`;

  const notesSection = input.additionalNotes?.trim()
    ? `\n### CANDIDATE FOCUS NOTES\n${sanitizePromptInput(input.additionalNotes.trim())}\n`
    : "";

  const memoriesSection =
    selectedMemories.length > 0
      ? `\n### VERIFIED EXPERIENCE CONTEXT CARDS (${depth === "deep" ? "Deep · Top 6" : "Quick · Top 3"})\n${formatRankedMemoriesForPrompt(selectedMemories, totalVerifiedMemories, topKLimit)}\n`
      : "";

  const closingDirective = isQuickTailor
    ? "Respond now in a single reply with ONE valid ```json``` code block matching the schema above (do not ask follow-up questions)."
    : "Start now by asking ONLY Question 1 targeting the highest-impact bullet or gap above, with recommended multiple-choice options and a custom fill-in option.";

  const webAiWritingRubric =
    selectedMemories.length > 0
      ? WRITING_RUBRIC.replace(/verified Career Memory/gi, "verified experience context cards")
      : WRITING_RUBRIC.replace(/ or verified Career Memory/gi, "").replace(
          / nor verified Career Memory/gi,
          ""
        );

  const prompt = `${workflowGoal}

### STRICT TRUTHFULNESS & WRITING RULES
1. NEVER invent numbers, percentages, dollar figures, companies, job titles, dates, degrees, or unverified skills.
2. Only include numeric claims that exist in the resume${
    selectedMemories.length > 0 ? ", the verified experience context cards below," : ""
  } or what the candidate explicitly confirms during this chat.
3. Follow this Writing Rubric for tailored bullets:
${webAiWritingRubric}
${sectionLocks}${onePageNote}

${jobSection}

${keywordSection}
${memoriesSection}${notesSection}
### CANDIDATE RESUME (PERSONAL CONTACT INFO OMITTED)
${resumeBlock}
${readOnlyQualificationsSection}
### CLOSING STRUCTURED JSON OUTPUT
${
  isQuickTailor
    ? "Output ONE valid JSON object inside a ```json``` code block matching this exact schema:"
    : "When full context is gathered or the candidate says they are ready, output ONE valid JSON object inside a ```json``` code block matching this exact schema:"
}
${buildOutputSchemaBlock(input.mode, depth, allowedSections)}

${closingDirective}`;

  const estimatedTokens = Math.ceil(prompt.length / 4);

  return {
    prompt,
    selectedMemories,
    totalVerifiedMemories,
    excludedDraftCount,
    topKLimit,
    estimatedTokens,
  };
}

export function getResumePreviewMarkdown(
  resume: WebAiActiveResumeInput | null | undefined
): string {
  if (!resume) return "";
  if (resume.content?.trim()) return resume.content.trim();
  if (resume.structuredContent) {
    return serializeStructuredResumeToMarkdown(resume.structuredContent);
  }
  return "";
}

export class WebAiImportValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WebAiImportValidationError";
  }
}

export interface WebAiResumeChange {
  path: string;
  section: string;
  original: string;
  rewritten: string;
}

export interface ParseWebAiImportOptions {
  baseStructured?: StructuredResumeContent | null;
  selectedSections?: readonly TailorableSectionKey[];
  selectedKeywords?: readonly string[];
  job?: Partial<JobPosting> | null;
  verifiedMemories?: readonly CareerMemoryRecord[];
  onePageTarget?: boolean;
}

export interface ParsedWebAiImport {
  newCareerMemories: NormalizedCareerMemoryPayload[];
  tailoredResume: StructuredResumeContent | null;
  tailoredMarkdown: string | null;
  assistantReply: string | null;
  resumeChanges: WebAiResumeChange[];
  warnings: string[];
  lockedFieldViolations: string[];
}

function buildProvisionalMemoryRecords(
  payloads: readonly NormalizedCareerMemoryPayload[]
): CareerMemoryRecord[] {
  const now = new Date().toISOString();
  return payloads.map((p, idx) => ({
    id: `web-ai-incoming-${idx + 1}`,
    kind: p.kind,
    title: p.title,
    linkedCompany: p.linkedCompany,
    linkedRole: p.linkedRole,
    context: p.context,
    actionsAndDecisions: p.actionsAndDecisions,
    questionPrompt: p.questionPrompt,
    answer: p.answer,
    verifiedMetrics: p.verifiedMetrics,
    skills: p.skills,
    provenance: p.provenance,
    status: "verified",
    createdAt: now,
    updatedAt: now,
  }));
}

function buildResumeDiffChanges(
  base: StructuredResumeContent,
  tailored: StructuredResumeContent
): WebAiResumeChange[] {
  const changes: WebAiResumeChange[] = [];

  if (base.summary.trim() !== tailored.summary.trim()) {
    changes.push({
      path: "summary",
      section: "Summary",
      original: base.summary,
      rewritten: tailored.summary,
    });
  }

  const baseSkillsText = base.skills.join(", ");
  const tailoredSkillsText = tailored.skills.join(", ");
  if (baseSkillsText !== tailoredSkillsText) {
    changes.push({
      path: "skills",
      section: "Skills",
      original: baseSkillsText,
      rewritten: tailoredSkillsText,
    });
  }

  base.experience.forEach((baseExp, i) => {
    const nextExp = tailored.experience[i];
    if (!nextExp) return;
    const maxLen = Math.max(baseExp.bullets.length, nextExp.bullets.length);
    for (let j = 0; j < maxLen; j++) {
      const orig = (baseExp.bullets[j] ?? "").trim();
      const next = (nextExp.bullets[j] ?? "").trim();
      if (orig !== next) {
        changes.push({
          path: `experience[${i}].bullets[${j}]`,
          section: "Work Experience",
          original: orig,
          rewritten: next,
        });
      }
    }
  });

  base.projects.forEach((baseProj, i) => {
    const nextProj = tailored.projects[i];
    if (!nextProj) return;
    const maxLen = Math.max(baseProj.bullets.length, nextProj.bullets.length);
    for (let j = 0; j < maxLen; j++) {
      const orig = (baseProj.bullets[j] ?? "").trim();
      const next = (nextProj.bullets[j] ?? "").trim();
      if (orig !== next) {
        changes.push({
          path: `projects[${i}].bullets[${j}]`,
          section: "Projects",
          original: orig,
          rewritten: next,
        });
      }
    }
  });

  return changes;
}

/**
 * Extracts and strictly schema-validates a pasted Web AI JSON response
 * containing `newCareerMemories[]` and/or `tailoredResume`.
 * Enforces FlowFRU's locked biographical fields and Keyword Checklist gate on
 * `tailoredResume` when `baseStructured` is provided.
 */
export function parseAndValidateWebAiImport(
  rawInput: string | Record<string, unknown>,
  options: ParseWebAiImportOptions = {}
): ParsedWebAiImport {
  let root: Record<string, unknown> | null = null;
  if (typeof rawInput === "string") {
    const trimmed = rawInput.trim();
    if (!trimmed) {
      throw new WebAiImportValidationError(
        "Paste the Web AI JSON output before importing."
      );
    }
    root = extractJsonObject(trimmed);
  } else if (rawInput && typeof rawInput === "object" && !Array.isArray(rawInput)) {
    root = rawInput;
  }

  if (!root) {
    throw new WebAiImportValidationError(
      "Could not find a valid JSON object in the pasted Web AI output. Make sure you copied the ```json``` block."
    );
  }

  const rawMemories = root.newCareerMemories;
  const rawTailoredResume = root.tailoredResume;

  const hasMemoriesField =
    rawMemories !== undefined && rawMemories !== null;
  const hasResumeField =
    rawTailoredResume !== undefined && rawTailoredResume !== null;

  if (!hasMemoriesField && !hasResumeField) {
    throw new WebAiImportValidationError(
      'Pasted JSON must include "newCareerMemories" and/or "tailoredResume".'
    );
  }

  const newCareerMemories: NormalizedCareerMemoryPayload[] = [];
  if (hasMemoriesField) {
    if (!Array.isArray(rawMemories)) {
      throw new WebAiImportValidationError(
        '"newCareerMemories" must be a JSON array.'
      );
    }
    if (rawMemories.length > 20) {
      throw new WebAiImportValidationError(
        '"newCareerMemories" cannot exceed 20 cards in a single import.'
      );
    }
    rawMemories.forEach((item, idx) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        throw new WebAiImportValidationError(
          `newCareerMemories[${idx}] must be an object.`
        );
      }
      const record = item as Record<string, unknown>;
      try {
        const validated = validateCareerMemoryPayload({
          kind: record.kind,
          title: record.title,
          linkedCompany: record.linkedCompany,
          linkedRole: record.linkedRole,
          context: record.context,
          actionsAndDecisions: record.actionsAndDecisions,
          questionPrompt: record.questionPrompt,
          answer: record.answer,
          verifiedMetrics: record.verifiedMetrics,
          skills: record.skills,
          provenance:
            record.provenance !== undefined ? record.provenance : "career_interview",
          status: record.status !== undefined ? record.status : "verified",
        });
        newCareerMemories.push(validated);
      } catch (err) {
        const detail =
          err instanceof CareerMemoryValidationError || err instanceof Error
            ? err.message
            : "Invalid Career Memory fields.";
        throw new WebAiImportValidationError(
          `newCareerMemories[${idx}]: ${detail}`
        );
      }
    });
  }

  let tailoredResume: StructuredResumeContent | null = null;
  let tailoredMarkdown: string | null = null;
  let resumeChanges: WebAiResumeChange[] = [];
  const warnings: string[] = [];
  let lockedFieldViolations: string[] = [];

  if (hasResumeField) {
    if (
      typeof rawTailoredResume !== "object" ||
      Array.isArray(rawTailoredResume)
    ) {
      throw new WebAiImportValidationError(
        '"tailoredResume" must be a JSON object or null.'
      );
    }
    const resumeObj = rawTailoredResume as Record<string, unknown>;
    const baseStructured = options.baseStructured ?? null;

    if (baseStructured) {
      const rawContact =
        resumeObj.contact &&
        typeof resumeObj.contact === "object" &&
        !Array.isArray(resumeObj.contact)
          ? (resumeObj.contact as Record<string, unknown>)
          : null;
      const hasAnyContactValue = Boolean(
        rawContact &&
          ["fullName", "email", "phone", "location", "linkedin", "website"].some(
            (key) => typeof rawContact[key] === "string" && rawContact[key].trim().length > 0
          )
      );

      const mergedExperience = Array.isArray(resumeObj.experience)
        ? resumeObj.experience.map((item, idx) => {
            if (!item || typeof item !== "object" || Array.isArray(item)) return item;
            const rec = item as Record<string, unknown>;
            const baseEntry =
              baseStructured.experience.find(
                (e) => typeof rec.id === "string" && e.id === rec.id
              ) ?? baseStructured.experience[idx];
            if (!baseEntry) return rec;
            return {
              ...baseEntry,
              ...rec,
              title:
                typeof rec.title === "string" && rec.title.trim()
                  ? rec.title
                  : baseEntry.title,
              company:
                typeof rec.company === "string" && rec.company.trim()
                  ? rec.company
                  : baseEntry.company,
              location:
                typeof rec.location === "string" && rec.location.trim()
                  ? rec.location
                  : baseEntry.location,
              startDate:
                typeof rec.startDate === "string" && rec.startDate.trim()
                  ? rec.startDate
                  : baseEntry.startDate,
              endDate:
                typeof rec.endDate === "string" && rec.endDate.trim()
                  ? rec.endDate
                  : baseEntry.endDate,
              current:
                typeof rec.current === "boolean" ? rec.current : baseEntry.current,
            };
          })
        : baseStructured.experience;

      const mergedProjects = Array.isArray(resumeObj.projects)
        ? resumeObj.projects.map((item, idx) => {
            if (!item || typeof item !== "object" || Array.isArray(item)) return item;
            const rec = item as Record<string, unknown>;
            const baseEntry =
              baseStructured.projects.find(
                (p) => typeof rec.id === "string" && p.id === rec.id
              ) ?? baseStructured.projects[idx];
            if (!baseEntry) return rec;
            return {
              ...baseEntry,
              ...rec,
              name:
                typeof rec.name === "string" && rec.name.trim()
                  ? rec.name
                  : baseEntry.name,
              role:
                typeof rec.role === "string" && rec.role.trim()
                  ? rec.role
                  : baseEntry.role,
              startDate:
                typeof rec.startDate === "string" && rec.startDate.trim()
                  ? rec.startDate
                  : baseEntry.startDate,
              endDate:
                typeof rec.endDate === "string" && rec.endDate.trim()
                  ? rec.endDate
                  : baseEntry.endDate,
              url:
                typeof rec.url === "string" && rec.url.trim()
                  ? rec.url
                  : baseEntry.url,
            };
          })
        : baseStructured.projects;

      const candidateNormalized = normalizeStructuredResume({
        contact: hasAnyContactValue ? rawContact : baseStructured.contact,
        summary:
          typeof resumeObj.summary === "string" && resumeObj.summary.trim()
            ? resumeObj.summary
            : baseStructured.summary,
        skills: Array.isArray(resumeObj.skills)
          ? resumeObj.skills
          : baseStructured.skills,
        experience: mergedExperience,
        education:
          Array.isArray(resumeObj.education) && resumeObj.education.length > 0
            ? resumeObj.education
            : baseStructured.education,
        projects: mergedProjects,
        certifications: baseStructured.certifications,
        languages: baseStructured.languages,
      });

      if (!candidateNormalized) {
        throw new WebAiImportValidationError(
          '"tailoredResume" could not be normalized into a structured Resume Profile.'
        );
      }

      const allowedSections =
        options.selectedSections && options.selectedSections.length > 0
          ? sanitizeSelectedSections(options.selectedSections)
          : [...TAILORABLE_SECTIONS];

      const groundingMemories: CareerMemoryRecord[] = [
        ...(options.verifiedMemories ?? []).filter((m) => m.status === "verified"),
        ...buildProvisionalMemoryRecords(newCareerMemories),
      ];

      const gate = enforceLockedFieldsAndVerify({
        baseStructured,
        candidateStructured: candidateNormalized,
        selectedSections: allowedSections,
        selectedKeywords: options.selectedKeywords ?? [],
        verifiedMemories: groundingMemories,
        job: options.job ?? undefined,
        revertHardViolations: true,
        onePageTarget: options.onePageTarget ?? false,
      });

      tailoredResume = gate.sanitizedStructured;
      tailoredMarkdown = serializeStructuredResumeToMarkdown(tailoredResume);
      lockedFieldViolations = gate.lockedFieldViolations;
      for (const w of gate.bulletWarnings) {
        warnings.push(`${w.path}: ${w.reasons.join("; ")}`);
      }
      resumeChanges = buildResumeDiffChanges(baseStructured, tailoredResume);
    } else {
      const standaloneNormalized = normalizeStructuredResume(resumeObj);
      if (!standaloneNormalized) {
        throw new WebAiImportValidationError(
          '"tailoredResume" must contain valid Resume Profile fields (summary, skills, experience, or projects).'
        );
      }
      tailoredResume = cloneStructuredResume(standaloneNormalized);
      tailoredMarkdown = serializeStructuredResumeToMarkdown(tailoredResume);
    }
  }

  if (newCareerMemories.length === 0 && !tailoredResume) {
    throw new WebAiImportValidationError(
      'Pasted JSON contained no new Career Memory cards and no tailored Resume Profile updates.'
    );
  }

  const assistantReply =
    typeof root.assistantReply === "string" && root.assistantReply.trim()
      ? root.assistantReply.trim()
      : null;

  return {
    newCareerMemories,
    tailoredResume,
    tailoredMarkdown,
    assistantReply,
    resumeChanges,
    warnings,
    lockedFieldViolations,
  };
}

export interface GuidedQuestionCard {
  id: string;
  kind: CareerMemoryKind;
  badge: string;
  label: string;
  summary: string;
  prompts: {
    titlePlaceholder?: string;
    contextPrompt?: string;
    actionsPrompt?: string;
    metricHint: string;
    answerPrompt?: string;
  };
  defaultQuestionPrompt?: string;
}

export const GUIDED_QUESTION_CARDS: readonly GuidedQuestionCard[] = [
  {
    id: "project-impact-story",
    kind: "experience_story",
    badge: "Experience Story",
    label: "High-Impact Project",
    summary: "Capture scope, key technical trade-offs, and verified business impact.",
    prompts: {
      titlePlaceholder: "e.g. Real-Time Credit Risk Scoring Pipeline",
      contextPrompt: "What business problem, scale, or constraint triggered this project?",
      actionsPrompt: "What technical architecture, trade-offs, or decisions did you own?",
      metricHint: "Add concrete numbers you can stand behind (e.g. 42% cost drop, <200ms p99).",
    },
  },
  {
    id: "reliability-cost-optimization",
    kind: "experience_story",
    badge: "Experience Story",
    label: "Speed, Cost, or Reliability Win",
    summary: "Document a bottleneck you eliminated or an SLA you dramatically improved.",
    prompts: {
      titlePlaceholder: "e.g. Warehouse Query Cost & SLA Recovery",
      contextPrompt: "What was failing, slow, or expensive before your intervention?",
      actionsPrompt: "How did you diagnose the root cause and implement a durable fix?",
      metricHint: "Capture exact before/after metrics (e.g. 99.8% SLA, $18k/yr saved).",
    },
  },
  {
    id: "cross-functional-delivery",
    kind: "experience_story",
    badge: "Experience Story",
    label: "Cross-Functional Leadership",
    summary: "Show how you aligned stakeholders and shipped through ambiguity.",
    prompts: {
      titlePlaceholder: "e.g. Self-Serve Finance KPI Layer Rollout",
      contextPrompt: "Which teams or stakeholders were blocked and why was scope ambiguous?",
      actionsPrompt: "How did you align requirements, prioritize milestones, and drive adoption?",
      metricHint: "Note adoption or time saved (e.g. 60 weekly active users, 12 hrs/wk saved).",
    },
  },
  {
    id: "best-thing-built",
    kind: "reusable_answer",
    badge: "Reusable Answer",
    label: "Best Thing You Built",
    summary: "Prepare a sharp, verified answer for applications and interviews.",
    defaultQuestionPrompt: "What is the best thing you built and why?",
    prompts: {
      answerPrompt:
        "Explain the problem, why your design worked, and the measurable result in 3-5 sentences.",
      metricHint: "Optional verified numbers backing this answer.",
    },
  },
  {
    id: "tough-technical-tradeoff",
    kind: "reusable_answer",
    badge: "Reusable Answer",
    label: "Tough Technical Trade-Off",
    summary: "Articulate how you weigh alternatives under real-world constraints.",
    defaultQuestionPrompt:
      "Tell me about a high-stakes technical trade-off you made and how you evaluated alternatives.",
    prompts: {
      answerPrompt:
        "Compare the options you considered, why you chose your path, and how it turned out.",
      metricHint: "Optional verified numbers backing the outcome.",
    },
  },
  {
    id: "role-motivation-pitch",
    kind: "reusable_answer",
    badge: "Reusable Answer",
    label: "Career Pitch & Motivation",
    summary: "A reusable pitch tailored for open-ended ATS motivation prompts.",
    defaultQuestionPrompt:
      "Why are you looking for your next role and what kind of problems excite you most?",
    prompts: {
      answerPrompt:
        "Connect your strongest domain track record to the scale and impact you want next.",
      metricHint: "Optional career milestones or scope numbers.",
    },
  },
] as const;

export interface GuidedQuestionCardSubmission {
  cardId: string;
  title?: string | null;
  linkedCompany?: string | null;
  linkedRole?: string | null;
  context?: string | null;
  actionsAndDecisions?: string | null;
  questionPrompt?: string | null;
  answer?: string | null;
  verifiedMetrics?: VerifiedMetric[];
  skills?: string[];
}

/**
 * Validates a `$0` Built-In Guided Question Card response and converts it into
 * a ready-to-save verified Career Memory payload (zero API key required).
 */
export function buildCareerMemoryFromGuidedCard(
  input: GuidedQuestionCardSubmission
): NormalizedCareerMemoryPayload {
  const card = GUIDED_QUESTION_CARDS.find((c) => c.id === input.cardId);
  if (!card) {
    throw new CareerMemoryValidationError(
      `Unknown Guided Question Card "${input.cardId}".`
    );
  }

  const rawPayload: CreateCareerMemoryInput =
    card.kind === "experience_story"
      ? {
          kind: "experience_story",
          title: input.title,
          linkedCompany: input.linkedCompany ?? null,
          linkedRole: input.linkedRole ?? null,
          context: input.context ?? null,
          actionsAndDecisions: input.actionsAndDecisions ?? null,
          verifiedMetrics: input.verifiedMetrics ?? [],
          skills: input.skills ?? [],
          provenance: "manual",
          status: "verified",
        }
      : {
          kind: "reusable_answer",
          title: input.title ?? null,
          linkedCompany: input.linkedCompany ?? null,
          linkedRole: input.linkedRole ?? null,
          questionPrompt:
            input.questionPrompt?.trim() || card.defaultQuestionPrompt || "",
          answer: input.answer ?? "",
          verifiedMetrics: input.verifiedMetrics ?? [],
          skills: input.skills ?? [],
          provenance: "manual",
          status: "verified",
        };

  return validateCareerMemoryPayload(rawPayload);
}

/**
 * Extracts either a raw Web AI output string or a structured import object
 * from an HTTP JSON body shared between web paste-back and extension capture.
 */
export function extractRawWebAiImportInput(
  body: Record<string, unknown>
): string | Record<string, unknown> {
  if (typeof body.rawOutput === "string") {
    return body.rawOutput;
  }
  return {
    ...(body.newCareerMemories !== undefined
      ? { newCareerMemories: body.newCareerMemories }
      : {}),
    ...(body.tailoredResume !== undefined
      ? { tailoredResume: body.tailoredResume }
      : {}),
    ...(typeof body.assistantReply === "string"
      ? { assistantReply: body.assistantReply }
      : {}),
  };
}

export const EXTENSION_CAPTURE_HASH_PREFIX = "#flowfru-capture=";
export const MAX_EXTENSION_CAPTURE_HASH_BYTES = 16 * 1024;

export interface ExtensionWebAiCapturePayload {
  sourceProvider: string | null;
  memoryCount: number;
  assistantReply: string | null;
  tailoredResume: Partial<StructuredResumeContent> | null;
}

function encodeUtf8ToBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let base64 = "";
  if (typeof Buffer !== "undefined") {
    base64 = Buffer.from(bytes).toString("base64");
  } else if (typeof btoa === "function") {
    let bin = "";
    for (let i = 0; i < bytes.length; i++) {
      bin += String.fromCharCode(bytes[i]);
    }
    base64 = btoa(bin);
  }
  return base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeBase64UrlToUtf8(encoded: string): string | null {
  const cleaned = encoded.trim();
  if (!cleaned || !/^[A-Za-z0-9_-]+$/.test(cleaned)) return null;
  const padded = cleaned
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(cleaned.length / 4) * 4, "=");
  try {
    if (typeof Buffer !== "undefined") {
      return Buffer.from(padded, "base64").toString("utf8");
    }
    if (typeof atob === "function") {
      const bin = atob(padded);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) {
        bytes[i] = bin.charCodeAt(i);
      }
      return new TextDecoder().decode(bytes);
    }
    return null;
  } catch {
    return null;
  }
}

export function encodeExtensionCaptureHash(
  payload: ExtensionWebAiCapturePayload
): { hash: string | null; tooLarge: boolean; byteLength: number } {
  const encoded = encodeUtf8ToBase64Url(JSON.stringify(payload));
  const fullHash = `${EXTENSION_CAPTURE_HASH_PREFIX}${encoded}`;
  const byteLength = new TextEncoder().encode(fullHash).length;
  if (byteLength > MAX_EXTENSION_CAPTURE_HASH_BYTES) {
    return { hash: null, tooLarge: true, byteLength };
  }
  return { hash: fullHash, tooLarge: false, byteLength };
}

/**
 * Parses `#flowfru-capture=<utf8-base64url>` safely on the web review page.
 * Rejects oversized (>16KB), malformed, or empty payloads.
 */
export function parseExtensionCaptureHash(
  rawHash: string | null | undefined
): ExtensionWebAiCapturePayload | null {
  if (typeof rawHash !== "string") return null;
  const trimmed = rawHash.trim();
  if (!trimmed) return null;
  const normalized = trimmed.startsWith("#") ? trimmed : `#${trimmed}`;
  if (!normalized.startsWith(EXTENSION_CAPTURE_HASH_PREFIX)) return null;
  if (new TextEncoder().encode(normalized).length > MAX_EXTENSION_CAPTURE_HASH_BYTES) {
    return null;
  }

  const encodedPart = normalized.slice(EXTENSION_CAPTURE_HASH_PREFIX.length);
  const decoded = decodeBase64UrlToUtf8(encodedPart);
  if (!decoded) return null;

  try {
    const parsed = JSON.parse(decoded) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const tailoredResume =
      parsed.tailoredResume &&
      typeof parsed.tailoredResume === "object" &&
      !Array.isArray(parsed.tailoredResume)
        ? (parsed.tailoredResume as Partial<StructuredResumeContent>)
        : null;
    const memoryCount =
      typeof parsed.memoryCount === "number" && Number.isFinite(parsed.memoryCount)
        ? Math.max(0, Math.floor(parsed.memoryCount))
        : 0;
    const sourceProvider =
      typeof parsed.sourceProvider === "string" && parsed.sourceProvider.trim()
        ? parsed.sourceProvider.trim()
        : null;
    const assistantReply =
      typeof parsed.assistantReply === "string" && parsed.assistantReply.trim()
        ? parsed.assistantReply.trim()
        : null;

    if (!tailoredResume && memoryCount === 0 && !assistantReply) {
      return null;
    }

    return {
      sourceProvider,
      memoryCount,
      assistantReply,
      tailoredResume,
    };
  } catch {
    return null;
  }
}

/**
 * Serializes a parsed extension capture payload into a JSON block that can
 * preload the WebAiPromptModal paste-back importer (omitting newCareerMemories
 * because those are already saved as draft cards in Career Memory).
 */
export function serializeExtensionCaptureForImporter(
  payload: ExtensionWebAiCapturePayload
): string {
  return JSON.stringify(
    {
      ...(payload.assistantReply ? { assistantReply: payload.assistantReply } : {}),
      newCareerMemories: [],
      tailoredResume: payload.tailoredResume,
    },
    null,
    2
  );
}
