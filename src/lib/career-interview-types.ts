import type {
  CareerInterviewSessionStatus,
  Json,
  TableRow,
} from "@/lib/db-types";
import type { LLMProvider } from "@/lib/llm/types";
import type { StructuredResumeContent } from "@/lib/structured-resume";
import {
  validateCareerMemoryPayload,
  type CareerMemoryRecord,
  type NormalizedCareerMemoryPayload,
} from "@/lib/career-memory-types";

export type { CareerInterviewSessionStatus };

export const CAREER_INTERVIEW_STATUSES = [
  "active",
  "paused",
  "completed",
] as const satisfies readonly CareerInterviewSessionStatus[];

export type CareerInterviewMode = "standalone" | "job_contextual";

export type CareerInterviewFocusKind = "experience_story" | "reusable_answer";

export type CareerInterviewPhase =
  | "scope"
  | "technical_decisions"
  | "measurable_outcomes"
  | "wrap_up";

export const CAREER_INTERVIEW_PHASES = [
  "scope",
  "technical_decisions",
  "measurable_outcomes",
  "wrap_up",
] as const satisfies readonly CareerInterviewPhase[];

export const CAREER_INTERVIEW_PHASE_LABELS: Record<CareerInterviewPhase, string> =
  {
    scope: "Scope",
    technical_decisions: "Technical Decisions",
    measurable_outcomes: "Measurable Outcomes",
    wrap_up: "Wrap-up",
  };

export const COMMON_INTERVIEW_PROMPTS = [
  "What is the best thing you built and why?",
  "Tell me about a high-stakes technical trade-off you made and how you evaluated alternatives.",
  "Describe a project where you measurably improved reliability, speed, cost, or revenue.",
  "Tell me about a time you unblocked a cross-functional initiative with ambiguous requirements.",
] as const;

export interface CareerInterviewMessage {
  id: string;
  role: "assistant" | "user";
  content: string;
  phase?: CareerInterviewPhase;
  emittedMemoryIds?: string[];
  createdAt: string;
}

export interface CareerInterviewTokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  turns: number;
  lastProvider?: LLMProvider | null;
  lastModel?: string | null;
}

export interface CareerInterviewSessionContext {
  mode: CareerInterviewMode;
  focusKind: CareerInterviewFocusKind;
  linkedCompany?: string | null;
  linkedRole?: string | null;
  jobTitle?: string | null;
  jobCompany?: string | null;
  missingKeywords?: string[];
  unquantifiedBullets?: string[];
  currentPhase: CareerInterviewPhase;
}

export interface CareerInterviewSessionRecord {
  id: string;
  jobPostingId: string | null;
  targetRoleOrProject: string | null;
  status: CareerInterviewSessionStatus;
  mode: CareerInterviewMode;
  currentPhase: CareerInterviewPhase;
  sessionContext: CareerInterviewSessionContext;
  messages: CareerInterviewMessage[];
  draftMemoryIds: string[];
  tokenUsage: CareerInterviewTokenUsage;
  createdAt: string;
  updatedAt: string;
}

export interface CareerInterviewSessionDetail {
  session: CareerInterviewSessionRecord;
  draftMemories: CareerMemoryRecord[];
}

export interface ParsedCareerInterviewTurn {
  phase: CareerInterviewPhase;
  assistantMessage: string;
  extractedMemories: NormalizedCareerMemoryPayload[];
  sessionCompleteSuggested: boolean;
}

export function isCareerInterviewSessionStatus(
  value: unknown
): value is CareerInterviewSessionStatus {
  return value === "active" || value === "paused" || value === "completed";
}

export function isCareerInterviewPhase(
  value: unknown
): value is CareerInterviewPhase {
  return (
    value === "scope" ||
    value === "technical_decisions" ||
    value === "measurable_outcomes" ||
    value === "wrap_up"
  );
}

export function isCareerInterviewFocusKind(
  value: unknown
): value is CareerInterviewFocusKind {
  return value === "experience_story" || value === "reusable_answer";
}

export function makeInterviewMessageId(prefix: "asst" | "usr"): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

const QUANTIFIED_METRIC_RE =
  /(?:\b\d+(?:[.,]\d+)?\s*(?:%|x\b|ms\b|s\b|sec\b|min\b|hrs?\b|hours?\b|days?\b|weeks?\b|months?\b|k\b|m\b|b\b|mb\b|gb\b|tb\b|pb\b|rps\b|qps\b|tps\b|\+)|[$€£]\s*\d+|\b\d{1,3}(?:,\d{3})+\b|\b\d+\s*(?:users|customers|teams|engineers|analysts|pipelines|models|tables|datasets|services|clients|countries|markets|deployments|incidents|tickets)\b)/i;

/**
 * Finds bullets across experience and projects that lack concrete numbers,
 * percentages, multipliers, latency, cost, or scale indicators.
 */
export function detectUnquantifiedBullets(
  structured: StructuredResumeContent | null | undefined,
  limit = 6
): string[] {
  if (!structured) return [];
  const results: string[] = [];
  const seen = new Set<string>();

  const consider = (raw: string) => {
    const cleaned = raw.trim().replace(/^[-•*]\s*/, "");
    if (cleaned.length < 18) return;
    if (QUANTIFIED_METRIC_RE.test(cleaned)) return;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    results.push(cleaned);
  };

  for (const exp of structured.experience ?? []) {
    for (const bullet of exp.bullets ?? []) {
      consider(bullet);
      if (results.length >= limit) return results;
    }
  }

  for (const proj of structured.projects ?? []) {
    for (const bullet of proj.bullets ?? []) {
      consider(bullet);
      if (results.length >= limit) return results;
    }
  }

  return results;
}

export interface BuildOpeningInterviewParams {
  mode: CareerInterviewMode;
  focusKind?: CareerInterviewFocusKind;
  targetRoleOrProject?: string | null;
  linkedCompany?: string | null;
  linkedRole?: string | null;
  jobTitle?: string | null;
  jobCompany?: string | null;
  missingKeywords?: string[];
  unquantifiedBullets?: string[];
}

/**
 * Builds the deterministic Phase 1 (Scope) opening message containing exactly
 * one focused question grounded in either the chosen standalone topic or the
 * target Job Posting's missing skills and unquantified bullets.
 */
export function buildOpeningInterviewMessage(
  params: BuildOpeningInterviewParams
): CareerInterviewMessage {
  const now = new Date().toISOString();
  const focusKind = params.focusKind ?? "experience_story";
  const target = params.targetRoleOrProject?.trim() || "";
  const linkedParts = [params.linkedRole?.trim(), params.linkedCompany?.trim()]
    .filter(Boolean)
    .join(" at ");

  let content: string;

  if (params.mode === "job_contextual") {
    const jobLabel =
      params.jobTitle && params.jobCompany
        ? `${params.jobTitle} at ${params.jobCompany}`
        : params.jobTitle || params.jobCompany || target || "this role";
    const missing = (params.missingKeywords ?? [])
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 3);
    const firstUnquantified = (params.unquantifiedBullets ?? [])
      .map((b) => b.trim())
      .filter(Boolean)[0];

    if (missing.length > 0) {
      content = `Let's uncover concrete evidence for ${jobLabel} around ${missing.join(", ")}. Which specific project or initiative best shows your hands-on ownership of ${missing[0]}, and what was the exact problem you were responsible for solving?`;
    } else if (firstUnquantified) {
      const clipped =
        firstUnquantified.length > 110
          ? `${firstUnquantified.slice(0, 107).trimEnd()}...`
          : firstUnquantified;
      content = `Let's deepen your story for ${jobLabel} starting with "${clipped}". What was the core problem, system scale, and your direct ownership on that project?`;
    } else {
      content = `Let's gather high-signal proof points for ${jobLabel}. Which project or role from your background is the strongest match, and what exact problem were you accountable for solving?`;
    }
  } else if (focusKind === "reusable_answer") {
    const promptTopic = target || COMMON_INTERVIEW_PROMPTS[0];
    const cleanTopic = promptTopic.replace(/\?+$/, "").trim();
    content = `Let's craft a sharp Reusable Answer for "${cleanTopic}". Which specific project or moment do you want to anchor this answer on, and what was your direct role in it?`;
  } else {
    const scopeLabel =
      target && linkedParts && !target.toLowerCase().includes(linkedParts.toLowerCase())
        ? `${target} (${linkedParts})`
        : target || linkedParts || "your chosen project or role";
    content = `Let's start with Scope for ${scopeLabel}. What specific problem or bottleneck were you brought in to solve, and what part of the system or team did you directly own?`;
  }

  return {
    id: makeInterviewMessageId("asst"),
    role: "assistant",
    content: enforceSingleFocusedQuestion(content),
    phase: "scope",
    createdAt: now,
  };
}

export function enforceSingleFocusedQuestion(text: string): string {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  if (!normalized) {
    return "What specific problem were you solving, and what part did you directly own?";
  }

  const questionMarks = normalized.match(/\?/g)?.length ?? 0;
  if (questionMarks <= 1) {
    return normalized;
  }

  // Keep everything up to and including the first question mark so each turn
  // strictly asks one focused question without rambling multi-question walls.
  const firstQIndex = normalized.indexOf("?");
  return normalized.slice(0, firstQIndex + 1).trim();
}

export function nextInterviewPhase(
  current: CareerInterviewPhase
): CareerInterviewPhase {
  switch (current) {
    case "scope":
      return "technical_decisions";
    case "technical_decisions":
      return "measurable_outcomes";
    case "measurable_outcomes":
      return "wrap_up";
    case "wrap_up":
      return "wrap_up";
  }
}

export interface BuildCareerInterviewSystemPromptParams {
  mode: CareerInterviewMode;
  focusKind?: CareerInterviewFocusKind;
  currentPhase: CareerInterviewPhase;
  targetRoleOrProject?: string | null;
  linkedCompany?: string | null;
  linkedRole?: string | null;
  jobTitle?: string | null;
  jobCompany?: string | null;
  missingKeywords?: string[];
  unquantifiedBullets?: string[];
  activeResumeSummary?: string | null;
  existingMemoryTitles?: string[];
}

export function buildCareerInterviewSystemPrompt(
  params: BuildCareerInterviewSystemPromptParams
): string {
  const focusKind = params.focusKind ?? "experience_story";
  const lines: string[] = [
    "You are FlowFRU's Career Interview Agent.",
    "Your job is to interview a candidate in tightly structured turns to capture concrete, truthful Career Memory cards (Experience Stories and Reusable Answers).",
    "",
    "STRICT INTERVIEW RULES:",
    "1. Walk strictly through phases: Scope -> Technical Decisions -> Measurable Outcomes -> Wrap-up.",
    `2. Current phase before this turn: ${params.currentPhase}. Advance logically as soon as the current phase has enough detail.`,
    "3. Ask EXACTLY ONE focused question per turn (1-2 crisp sentences). Never stack multiple questions or ramble.",
    "4. NEVER invent, estimate, or exaggerate numbers, percentages, timeframes, employers, or skills. Only capture facts and metrics the candidate explicitly stated.",
    "5. Whenever the candidate has shared enough concrete detail for a useful Experience Story or Reusable Answer, emit it in `extractedMemories` immediately so it appears in the live Draft Career Memory panel without blocking the conversation.",
    "6. Every emitted memory is saved by the server as status='draft' and provenance='career_interview' for candidate verification.",
    "",
    `INTERVIEW MODE: ${params.mode === "job_contextual" ? "Job-Contextual (Deepen with Career Interview)" : "Standalone Career Memory Interview"}`,
    `TARGET FOCUS KIND: ${focusKind}`,
  ];

  if (params.targetRoleOrProject) {
    lines.push(`TARGET ROLE OR PROJECT: ${params.targetRoleOrProject}`);
  }
  if (params.linkedRole || params.linkedCompany) {
    lines.push(
      `LINKED ROLE/COMPANY: ${[params.linkedRole, params.linkedCompany].filter(Boolean).join(" — ")}`
    );
  }
  if (params.jobTitle || params.jobCompany) {
    lines.push(
      `TARGET JOB POSTING: ${[params.jobTitle, params.jobCompany].filter(Boolean).join(" at ")}`
    );
  }
  if (params.missingKeywords && params.missingKeywords.length > 0) {
    lines.push(
      `JOB KEYWORD CHECKLIST GAPS TO PROBE: ${params.missingKeywords.join(", ")}`
    );
  }
  if (params.unquantifiedBullets && params.unquantifiedBullets.length > 0) {
    lines.push(
      `UNQUANTIFIED ACTIVE RESUME BULLETS TO PROBE:\n- ${params.unquantifiedBullets.join("\n- ")}`
    );
  }
  if (params.activeResumeSummary) {
    lines.push(`ACTIVE RESUME SNAPSHOT:\n${params.activeResumeSummary}`);
  }
  if (params.existingMemoryTitles && params.existingMemoryTitles.length > 0) {
    lines.push(
      `ALREADY CAPTURED MEMORIES (do not duplicate verbatim): ${params.existingMemoryTitles.slice(0, 10).join(" | ")}`
    );
  }

  lines.push(
    "",
    "RESPONSE FORMAT (STRICT JSON ONLY, NO MARKDOWN OUTSIDE JSON):",
    "{",
    '  "phase": "scope" | "technical_decisions" | "measurable_outcomes" | "wrap_up",',
    '  "assistantMessage": "Brief 1-sentence acknowledgement followed by ONE focused follow-up question ending in ?",',
    '  "extractedMemories": [',
    "    {",
    '      "kind": "experience_story",',
    '      "title": "Concise project/story title",',
    '      "linkedCompany": "Employer name or null",',
    '      "linkedRole": "Role title or null",',
    '      "context": "Problem, scale, and constraints stated by candidate",',
    '      "actionsAndDecisions": "Key technical/product decisions and trade-offs stated by candidate",',
    '      "verifiedMetrics": [{ "value": "38%", "label": "ETL runtime reduction", "timeframe": "Q3 2025" }],',
    '      "skills": ["BigQuery", "dbt"]',
    "    },",
    "    {",
    '      "kind": "reusable_answer",',
    '      "questionPrompt": "Common application question",',
    '      "answer": "Clear first-person answer grounded strictly in candidate statements",',
    '      "linkedCompany": "Optional company or null",',
    '      "linkedRole": "Optional role or null",',
    '      "verifiedMetrics": [],',
    '      "skills": ["SQL"]',
    "    }",
    "  ],",
    '  "sessionCompleteSuggested": false',
    "}",
    "If not enough concrete detail has been captured yet to emit a card, return `\"extractedMemories\": []`."
  );

  return lines.join("\n");
}

function extractJsonObjectString(rawText: string): string | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  // 1. Markdown fenced JSON block
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    const candidate = fenceMatch[1].trim();
    if (candidate.startsWith("{") && candidate.endsWith("}")) {
      return candidate;
    }
  }

  // 2. Direct JSON object
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    return trimmed;
  }

  // 3. First balanced-ish {...} span
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }

  return null;
}

function sanitizeExtractedMemories(
  rawList: unknown,
  fallbackCompany?: string | null,
  fallbackRole?: string | null
): NormalizedCareerMemoryPayload[] {
  if (!Array.isArray(rawList)) return [];

  const valid: NormalizedCareerMemoryPayload[] = [];
  for (const item of rawList.slice(0, 4)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;

    // Normalize snake_case or camelCase fields defensively
    const rawMetrics = Array.isArray(obj.verifiedMetrics)
      ? obj.verifiedMetrics
      : Array.isArray(obj.verified_metrics)
        ? obj.verified_metrics
        : [];
    const safeMetrics = rawMetrics
      .filter(
        (m): m is Record<string, unknown> =>
          Boolean(m) && typeof m === "object" && !Array.isArray(m)
      )
      .map((m) => ({
        value: typeof m.value === "string" ? m.value.trim() : String(m.value ?? "").trim(),
        label: typeof m.label === "string" ? m.label.trim() : "",
        timeframe:
          typeof m.timeframe === "string" && m.timeframe.trim()
            ? m.timeframe.trim()
            : undefined,
      }))
      .filter((m) => m.value.length > 0 && m.label.length > 0);

    const rawSkills = Array.isArray(obj.skills)
      ? obj.skills.filter((s): s is string => typeof s === "string")
      : [];

    try {
      // HARD INVARIANT (ADR-0006): AI extractions from Career Interview MUST
      // always persist with provenance="career_interview" and status="draft".
      const validated = validateCareerMemoryPayload({
        kind: obj.kind,
        title: obj.title,
        linkedCompany:
          obj.linkedCompany ?? obj.linked_company ?? fallbackCompany ?? null,
        linkedRole: obj.linkedRole ?? obj.linked_role ?? fallbackRole ?? null,
        context: obj.context,
        actionsAndDecisions:
          obj.actionsAndDecisions ?? obj.actions_and_decisions,
        questionPrompt: obj.questionPrompt ?? obj.question_prompt,
        answer: obj.answer,
        verifiedMetrics: safeMetrics,
        skills: rawSkills,
        provenance: "career_interview",
        status: "draft",
      });
      valid.push(validated);
    } catch {
      // Skip malformed partial extractions without breaking the interview flow
    }
  }

  return valid;
}

export function parseCareerInterviewTurnResponse(
  rawText: string,
  currentPhase: CareerInterviewPhase,
  defaults?: { linkedCompany?: string | null; linkedRole?: string | null }
): ParsedCareerInterviewTurn {
  const jsonSlice = extractJsonObjectString(rawText);
  if (jsonSlice) {
    try {
      const parsed = JSON.parse(jsonSlice) as Record<string, unknown>;
      const phase = isCareerInterviewPhase(parsed.phase)
        ? parsed.phase
        : nextInterviewPhase(currentPhase);
      const rawMessage =
        typeof parsed.assistantMessage === "string" && parsed.assistantMessage.trim()
          ? parsed.assistantMessage
          : typeof parsed.question === "string" && parsed.question.trim()
            ? parsed.question
            : "";

      const assistantMessage = enforceSingleFocusedQuestion(
        rawMessage ||
          "Thanks for those details. What measurable outcome or metric best demonstrates the impact of that work?"
      );

      const extractedMemories = sanitizeExtractedMemories(
        parsed.extractedMemories ?? parsed.extracted_memories,
        defaults?.linkedCompany,
        defaults?.linkedRole
      );

      return {
        phase,
        assistantMessage,
        extractedMemories,
        sessionCompleteSuggested: Boolean(parsed.sessionCompleteSuggested),
      };
    } catch {
      // Fall through to plain-text graceful fallback
    }
  }

  const cleanedPlain = rawText.replace(/```[\s\S]*?```/g, "").trim();
  return {
    phase: nextInterviewPhase(currentPhase),
    assistantMessage: enforceSingleFocusedQuestion(
      cleanedPlain ||
        "Thanks for sharing that. What was the key technical decision or trade-off you had to make?"
    ),
    extractedMemories: [],
    sessionCompleteSuggested: false,
  };
}

function parseStoredMessages(raw: Json): CareerInterviewMessage[] {
  if (!Array.isArray(raw)) return [];
  const out: CareerInterviewMessage[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const role =
      obj.role === "assistant" || obj.role === "user" ? obj.role : null;
    const content = typeof obj.content === "string" ? obj.content : "";
    if (!role || !content) continue;
    out.push({
      id: typeof obj.id === "string" && obj.id ? obj.id : makeInterviewMessageId(role === "assistant" ? "asst" : "usr"),
      role,
      content,
      phase: isCareerInterviewPhase(obj.phase) ? obj.phase : undefined,
      emittedMemoryIds: Array.isArray(obj.emittedMemoryIds)
        ? obj.emittedMemoryIds.filter((x): x is string => typeof x === "string")
        : undefined,
      createdAt:
        typeof obj.createdAt === "string" && obj.createdAt
          ? obj.createdAt
          : new Date().toISOString(),
    });
  }
  return out;
}

function readSafeNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : 0;
}

export function parseStoredTokenUsageAndContext(
  raw: Json,
  jobPostingId: string | null
): {
  tokenUsage: CareerInterviewTokenUsage;
  sessionContext: CareerInterviewSessionContext;
} {
  const obj =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};

  const tokenUsage: CareerInterviewTokenUsage = {
    promptTokens: readSafeNumber(obj.promptTokens),
    completionTokens: readSafeNumber(obj.completionTokens),
    totalTokens: readSafeNumber(obj.totalTokens),
    turns: readSafeNumber(obj.turns),
    lastProvider:
      obj.lastProvider === "anthropic" ||
      obj.lastProvider === "openai" ||
      obj.lastProvider === "gemini"
        ? obj.lastProvider
        : null,
    lastModel: typeof obj.lastModel === "string" ? obj.lastModel : null,
  };

  const ctxRaw =
    obj.sessionContext &&
    typeof obj.sessionContext === "object" &&
    !Array.isArray(obj.sessionContext)
      ? (obj.sessionContext as Record<string, unknown>)
      : {};

  const mode: CareerInterviewMode =
    ctxRaw.mode === "job_contextual" || ctxRaw.mode === "standalone"
      ? ctxRaw.mode
      : jobPostingId
        ? "job_contextual"
        : "standalone";

  const focusKind: CareerInterviewFocusKind = isCareerInterviewFocusKind(
    ctxRaw.focusKind
  )
    ? ctxRaw.focusKind
    : "experience_story";

  const currentPhase: CareerInterviewPhase = isCareerInterviewPhase(
    ctxRaw.currentPhase
  )
    ? ctxRaw.currentPhase
    : "scope";

  const sessionContext: CareerInterviewSessionContext = {
    mode,
    focusKind,
    linkedCompany:
      typeof ctxRaw.linkedCompany === "string" ? ctxRaw.linkedCompany : null,
    linkedRole:
      typeof ctxRaw.linkedRole === "string" ? ctxRaw.linkedRole : null,
    jobTitle: typeof ctxRaw.jobTitle === "string" ? ctxRaw.jobTitle : null,
    jobCompany:
      typeof ctxRaw.jobCompany === "string" ? ctxRaw.jobCompany : null,
    missingKeywords: Array.isArray(ctxRaw.missingKeywords)
      ? ctxRaw.missingKeywords.filter((s): s is string => typeof s === "string")
      : [],
    unquantifiedBullets: Array.isArray(ctxRaw.unquantifiedBullets)
      ? ctxRaw.unquantifiedBullets.filter(
          (s): s is string => typeof s === "string"
        )
      : [],
    currentPhase,
  };

  return { tokenUsage, sessionContext };
}

export function serializeTokenUsageAndContext(
  tokenUsage: CareerInterviewTokenUsage,
  sessionContext: CareerInterviewSessionContext
): Json {
  return {
    promptTokens: tokenUsage.promptTokens,
    completionTokens: tokenUsage.completionTokens,
    totalTokens: tokenUsage.totalTokens,
    turns: tokenUsage.turns,
    lastProvider: tokenUsage.lastProvider ?? null,
    lastModel: tokenUsage.lastModel ?? null,
    sessionContext: {
      mode: sessionContext.mode,
      focusKind: sessionContext.focusKind,
      linkedCompany: sessionContext.linkedCompany ?? null,
      linkedRole: sessionContext.linkedRole ?? null,
      jobTitle: sessionContext.jobTitle ?? null,
      jobCompany: sessionContext.jobCompany ?? null,
      missingKeywords: sessionContext.missingKeywords ?? [],
      unquantifiedBullets: sessionContext.unquantifiedBullets ?? [],
      currentPhase: sessionContext.currentPhase,
    },
  } as unknown as Json;
}

export function mapCareerInterviewSessionRow(
  row: TableRow<"career_interview_sessions">
): CareerInterviewSessionRecord {
  const { tokenUsage, sessionContext } = parseStoredTokenUsageAndContext(
    row.token_usage_json,
    row.job_posting_id
  );
  const messages = parseStoredMessages(row.messages_json);

  return {
    id: row.id,
    jobPostingId: row.job_posting_id,
    targetRoleOrProject: row.target_role_or_project,
    status: row.status,
    mode: sessionContext.mode,
    currentPhase: sessionContext.currentPhase,
    sessionContext,
    messages,
    draftMemoryIds: Array.isArray(row.draft_memory_ids)
      ? row.draft_memory_ids
      : [],
    tokenUsage,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
