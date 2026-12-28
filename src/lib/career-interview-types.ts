import type {
  CareerInterviewSessionStatus,
  Json,
  TableRow,
} from "@/lib/db-types";
import type { LLMProvider } from "@/lib/llm/types";
import { extractJsonObject } from "@/lib/llm/structured-helpers";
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
  recommendedAnswer?: string | null;
  options?: string[];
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

export interface AutofillLearnedPromptEntry {
  title?: string | null;
  questionPrompt?: string | null;
  answer?: string | null;
  linkedCompany?: string | null;
  linkedRole?: string | null;
}

export interface CareerInterviewSessionContext {
  mode: CareerInterviewMode;
  focusKind: CareerInterviewFocusKind;
  baseProfileId?: string | null;
  linkedCompany?: string | null;
  linkedRole?: string | null;
  jobTitle?: string | null;
  jobCompany?: string | null;
  missingKeywords?: string[];
  unquantifiedBullets?: string[];
  autofillLearnedCount?: number;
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
  recommendedAnswer: string | null;
  options: string[];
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
  autofillLearnedMemories?: AutofillLearnedPromptEntry[];
}

function buildFallbackOptionsAndRecommended(
  phase: CareerInterviewPhase,
  contextHint?: string | null
): { recommendedAnswer: string; options: string[] } {
  const hint = contextHint?.trim();
  switch (phase) {
    case "scope":
      return {
        recommendedAnswer: hint
          ? `On ${hint}, I owned the end-to-end architecture and delivery for our core team, solving a major reliability and scale bottleneck.`
          : "I directly owned the core architecture and delivery, unblocking a critical bottleneck across our production systems.",
        options: [
          "I led the end-to-end architecture and rollout",
          "I owned the backend pipeline and data model",
          "I unblocked a critical production bottleneck",
          "I partnered cross-functionally to ship v1",
        ],
      };
    case "technical_decisions":
      return {
        recommendedAnswer:
          "We evaluated two main approaches and chose the simpler incremental design so we could ship safely without sacrificing p99 latency.",
        options: [
          "Chose incremental rollout over full rewrite",
          "Optimized for latency and cost predictability",
          "Added strict validation and fallback paths",
          "Simplified the schema to unblock downstream teams",
        ],
      };
    case "measurable_outcomes":
      return {
        recommendedAnswer:
          "After launch, we cut runtime by ~40% and eliminated recurring manual incidents across our weekly production runs.",
        options: [
          "Cut latency or runtime by 30–50%",
          "Reduced infra spend or manual hours",
          "Improved reliability / eliminated incidents",
          "Increased adoption or throughput across teams",
        ],
      };
    case "wrap_up":
      return {
        recommendedAnswer:
          "Those metrics and decisions are accurate—let's finalize this Draft Career Memory card or probe one more project.",
        options: [
          "That captures it—finalize this memory card",
          "Add one more metric or timeframe detail",
          "Probe another project from this role",
        ],
      };
  }
}

/**
 * Builds the deterministic Phase 1 (Scope) opening message led by Burble
 * containing exactly one focused question, 1 recommended answer, and 2-4 options.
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
  const firstAutofill = params.autofillLearnedMemories?.find(
    (entry) => Boolean(entry.answer?.trim())
  );

  let content: string;
  let recommendedAnswer: string;
  let options: string[];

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
      recommendedAnswer = `At ${params.linkedCompany || "my last team"}, I used ${missing[0]} to rebuild our core workflow, cutting manual effort and stabilizing production delivery.`;
      options = [
        `Built a production system with ${missing[0]}`,
        `Migrated legacy workflows onto ${missing[0]}`,
        `Used ${missing[0]} alongside a related tool`,
        "I have adjacent experience to translate here",
      ];
    } else if (firstUnquantified) {
      const clipped =
        firstUnquantified.length > 110
          ? `${firstUnquantified.slice(0, 107).trimEnd()}...`
          : firstUnquantified;
      content = `Let's deepen your story for ${jobLabel} starting with "${clipped}". What was the core problem, system scale, and your direct ownership on that project?`;
      const fallback = buildFallbackOptionsAndRecommended("scope", jobLabel);
      recommendedAnswer = fallback.recommendedAnswer;
      options = fallback.options;
    } else {
      content = `Let's gather high-signal proof points for ${jobLabel}. Which project or role from your background is the strongest match, and what exact problem were you accountable for solving?`;
      const fallback = buildFallbackOptionsAndRecommended("scope", jobLabel);
      recommendedAnswer = fallback.recommendedAnswer;
      options = fallback.options;
    }
  } else if (firstAutofill && !target) {
    const snippet = firstAutofill.answer!.trim().slice(0, 120);
    const qLabel = firstAutofill.questionPrompt?.trim() || "your recent job application";
    content = `I noticed from your recent application answer ("${qLabel}": "${snippet}${firstAutofill.answer!.trim().length > 120 ? "..." : ""}"). What concrete scale, technical trade-off, or measurable outcome was behind that work?`;
    recommendedAnswer = `In that project, I owned the core implementation end-to-end and achieved measurable improvements in speed and reliability.`;
    options = [
      "Share the exact scale and system constraints",
      "Walk through the key technical trade-off",
      "Add the concrete metrics and timeframe",
      "Focus on a different role or project instead",
    ];
  } else if (focusKind === "reusable_answer") {
    const promptTopic = target || COMMON_INTERVIEW_PROMPTS[0];
    const cleanTopic = promptTopic.replace(/\?+$/, "").trim();
    content = `Let's craft a sharp Reusable Answer for "${cleanTopic}". Which specific project or moment do you want to anchor this answer on, and what was your direct role in it?`;
    recommendedAnswer = `I want to anchor this on a high-impact project where I owned the technical direction from ambiguous requirements through production launch.`;
    options = [
      "Anchor on a major architecture or migration",
      "Anchor on a high-stakes incident or latency fix",
      "Anchor on a cross-functional product launch",
      "Let's pick from my Active Resume roles",
    ];
  } else {
    const scopeLabel =
      target && linkedParts && !target.toLowerCase().includes(linkedParts.toLowerCase())
        ? `${target} (${linkedParts})`
        : target || linkedParts || "your chosen project or role";
    content = `Let's start with Scope for ${scopeLabel}. What specific problem or bottleneck were you brought in to solve, and what part of the system or team did you directly own?`;
    const fallback = buildFallbackOptionsAndRecommended("scope", scopeLabel);
    recommendedAnswer = fallback.recommendedAnswer;
    options = fallback.options;
  }

  return {
    id: makeInterviewMessageId("asst"),
    role: "assistant",
    content: enforceSingleFocusedQuestion(content),
    phase: "scope",
    recommendedAnswer,
    options,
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
  autofillLearnedMemories?: AutofillLearnedPromptEntry[];
}

export function buildCareerInterviewSystemPrompt(
  params: BuildCareerInterviewSystemPromptParams
): string {
  const focusKind = params.focusKind ?? "experience_story";
  const lines: string[] = [
    "You are Burble, FlowFRU's Career Interview interviewer.",
    "Your job is to grill the candidate relentlessly yet constructively in tightly structured turns to capture concrete, truthful Experience Stories in Career Memory.",
    "",
    "STRICT INTERVIEW RULES:",
    "1. Walk strictly through phases: Scope -> Technical Decisions -> Measurable Outcomes -> Wrap-up.",
    `2. Current phase before this turn: ${params.currentPhase}. Do not settle for vague summaries—probe deeper until scope, decisions, trade-offs, and verified metrics are crystal clear, then advance.`,
    "3. Ask EXACTLY ONE focused question per turn (1-2 crisp sentences). Never stack multiple questions or ramble.",
    "4. Always provide 1 realistic, concise `recommendedAnswer` (first-person, grounded in candidate context) and 2-4 clickable multiple-choice `options` (short, distinct choices the candidate can click to answer or steer the next probe).",
    "5. NEVER invent, estimate, or exaggerate numbers, percentages, timeframes, employers, or skills. Only capture facts and metrics the candidate explicitly stated.",
    "6. Whenever the candidate has shared enough concrete detail for a useful Experience Story, emit it in `extractedMemories` immediately so it appears in the live Draft Career Memory panel without blocking the conversation.",
    "7. Every emitted Experience Story is saved by the server as status='draft' and provenance='career_interview' for candidate verification.",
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
    lines.push(`ACTIVE RESUME:\n${params.activeResumeSummary}`);
  }
  if (params.existingMemoryTitles && params.existingMemoryTitles.length > 0) {
    lines.push(
      `ALREADY CAPTURED MEMORIES (do not duplicate verbatim): ${params.existingMemoryTitles.slice(0, 10).join(" | ")}`
    );
  }
  if (params.autofillLearnedMemories && params.autofillLearnedMemories.length > 0) {
    const formattedAutofill = params.autofillLearnedMemories
      .slice(0, 6)
      .map((entry) => {
        const prompt = entry.questionPrompt?.trim() || entry.title?.trim() || "Application question";
        const answer = entry.answer?.trim() || "";
        const roleTag = [entry.linkedRole, entry.linkedCompany].filter(Boolean).join(" @ ");
        return `- [${roleTag || "Application Answer"}] ${prompt}: "${answer.slice(0, 240)}"`;
      })
      .filter(Boolean);
    if (formattedAutofill.length > 0) {
      lines.push(
        `AUTOFILL-LEARNED APPLICATION ANSWERS TO PROBE DEEPER (ask deeper follow-up questions about scope, trade-offs, and metrics behind what the candidate wrote on employer ATS forms):\n${formattedAutofill.join("\n")}`
      );
    }
  }

  lines.push(
    "",
    "RESPONSE FORMAT (STRICT JSON ONLY, NO MARKDOWN OUTSIDE JSON):",
    "{",
    '  "phase": "scope" | "technical_decisions" | "measurable_outcomes" | "wrap_up",',
    '  "assistantMessage": "Brief 1-sentence acknowledgement followed by ONE focused follow-up question ending in ?",',
    '  "recommendedAnswer": "1-2 crisp first-person sentences suggesting how the candidate could answer this question",',
    '  "options": ["Option 1 (concise choice)", "Option 2", "Option 3"],',
    '  "extractedMemories": [',
    "    {",
    '      "kind": "experience_story",',
    '      "title": "Concise project/story title",',
    '      "linkedCompany": "Employer name or null (null for Cross-Career)",',
    '      "linkedRole": "Role title or null (null for Cross-Career)",',
    '      "summary": "Concise narrative of the problem, ownership, and key decisions stated by candidate",',
    '      "metrics": ["38% ETL runtime reduction", "Saved 12 hrs/week of manual QA"],',
    '      "extraNotes": "Strengths, fit angle, or extra context stated by candidate",',
    '      "skills": ["BigQuery", "dbt"]',
    "    }",
    "  ],",
    '  "sessionCompleteSuggested": false',
    "}",
    "If not enough concrete detail has been captured yet to emit a card, return `\"extractedMemories\": []`."
  );

  return lines.join("\n");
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
    const rawMetrics = Array.isArray(obj.metrics)
      ? obj.metrics
      : Array.isArray(obj.verifiedMetrics)
        ? obj.verifiedMetrics
        : Array.isArray(obj.verified_metrics)
          ? obj.verified_metrics
          : [];
    const safeMetrics: unknown[] = [];
    for (const m of rawMetrics) {
      if (typeof m === "string" && m.trim()) {
        safeMetrics.push(m.trim());
      } else if (m && typeof m === "object" && !Array.isArray(m)) {
        const rec = m as Record<string, unknown>;
        const value =
          typeof rec.value === "string"
            ? rec.value.trim()
            : String(rec.value ?? "").trim();
        const label = typeof rec.label === "string" ? rec.label.trim() : "";
        const timeframe =
          typeof rec.timeframe === "string" && rec.timeframe.trim()
            ? rec.timeframe.trim()
            : undefined;
        if (value && label) {
          safeMetrics.push(
            timeframe ? { value, label, timeframe } : { value, label }
          );
        }
      }
    }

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
        summary: obj.summary,
        metrics: safeMetrics,
        extraNotes: obj.extraNotes ?? obj.extra_notes,
        context: obj.context,
        actionsAndDecisions:
          obj.actionsAndDecisions ?? obj.actions_and_decisions,
        questionPrompt: obj.questionPrompt ?? obj.question_prompt,
        answer: obj.answer,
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

function sanitizeOptionsList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const cleaned = item.trim();
    if (!cleaned || cleaned.length > 160) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= 4) break;
  }
  return out;
}

/**
 * Incrementally extracts the decoded `assistantMessage` value from a partial
 * JSON stream so the UI can stream Burble's conversational text token-by-token
 * without exposing raw JSON syntax. Falls back to raw text if not JSON.
 */
export function extractStreamingAssistantMessageText(partialRaw: string): string {
  const trimmedStart = partialRaw.trimStart();
  if (!trimmedStart) return "";

  const looksLikeJson =
    trimmedStart.startsWith("{") ||
    trimmedStart.startsWith("```json") ||
    trimmedStart.startsWith("```");

  if (!looksLikeJson) {
    return partialRaw;
  }

  const keyMatch = /"assistantMessage"\s*:\s*"/i.exec(trimmedStart);
  if (!keyMatch) {
    return "";
  }

  let i = keyMatch.index + keyMatch[0].length;
  let result = "";
  while (i < trimmedStart.length) {
    const ch = trimmedStart[i];
    if (ch === "\\") {
      if (i + 1 >= trimmedStart.length) break;
      const next = trimmedStart[i + 1];
      if (next === '"') result += '"';
      else if (next === "\\") result += "\\";
      else if (next === "n") result += "\n";
      else if (next === "r") result += "\r";
      else if (next === "t") result += "\t";
      else if (next === "/") result += "/";
      else if (next === "u" && i + 5 < trimmedStart.length) {
        const hex = trimmedStart.slice(i + 2, i + 6);
        const code = Number.parseInt(hex, 16);
        if (!Number.isNaN(code)) {
          result += String.fromCharCode(code);
          i += 6;
          continue;
        }
        result += next;
      } else {
        result += next;
      }
      i += 2;
      continue;
    }
    if (ch === '"') {
      break;
    }
    result += ch;
    i += 1;
  }

  return result;
}

export function parseCareerInterviewTurnResponse(
  rawText: string,
  currentPhase: CareerInterviewPhase,
  defaults?: { linkedCompany?: string | null; linkedRole?: string | null }
): ParsedCareerInterviewTurn {
  const parsed = extractJsonObject(rawText);
  if (parsed) {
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

    const fallback = buildFallbackOptionsAndRecommended(phase);
    const rawRecommended =
      typeof parsed.recommendedAnswer === "string" && parsed.recommendedAnswer.trim()
        ? parsed.recommendedAnswer.trim()
        : typeof parsed.recommended_answer === "string" && parsed.recommended_answer.trim()
          ? parsed.recommended_answer.trim()
          : fallback.recommendedAnswer;

    const parsedOptions = sanitizeOptionsList(parsed.options);
    const options =
      parsedOptions.length >= 2
        ? parsedOptions
        : fallback.options;

    const extractedMemories = sanitizeExtractedMemories(
      parsed.extractedMemories ?? parsed.extracted_memories,
      defaults?.linkedCompany,
      defaults?.linkedRole
    );

    return {
      phase,
      assistantMessage,
      recommendedAnswer: rawRecommended,
      options,
      extractedMemories,
      sessionCompleteSuggested: Boolean(parsed.sessionCompleteSuggested),
    };
  }

  const cleanedPlain = rawText.replace(/```[\s\S]*?```/g, "").trim();
  const nextPhase = nextInterviewPhase(currentPhase);
  const fallback = buildFallbackOptionsAndRecommended(nextPhase);
  return {
    phase: nextPhase,
    assistantMessage: enforceSingleFocusedQuestion(
      cleanedPlain ||
        "Thanks for sharing that. What was the key technical decision or trade-off you had to make?"
    ),
    recommendedAnswer: fallback.recommendedAnswer,
    options: fallback.options,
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
    const recommendedAnswer =
      typeof obj.recommendedAnswer === "string" && obj.recommendedAnswer.trim()
        ? obj.recommendedAnswer.trim()
        : undefined;
    const options = sanitizeOptionsList(obj.options);
    out.push({
      id: typeof obj.id === "string" && obj.id ? obj.id : makeInterviewMessageId(role === "assistant" ? "asst" : "usr"),
      role,
      content,
      phase: isCareerInterviewPhase(obj.phase) ? obj.phase : undefined,
      ...(recommendedAnswer ? { recommendedAnswer } : {}),
      ...(options.length > 0 ? { options } : {}),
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
    baseProfileId:
      typeof ctxRaw.baseProfileId === "string" ? ctxRaw.baseProfileId : null,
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
    autofillLearnedCount: readSafeNumber(ctxRaw.autofillLearnedCount),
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
      baseProfileId: sessionContext.baseProfileId ?? null,
      linkedCompany: sessionContext.linkedCompany ?? null,
      linkedRole: sessionContext.linkedRole ?? null,
      jobTitle: sessionContext.jobTitle ?? null,
      jobCompany: sessionContext.jobCompany ?? null,
      missingKeywords: sessionContext.missingKeywords ?? [],
      unquantifiedBullets: sessionContext.unquantifiedBullets ?? [],
      autofillLearnedCount: sessionContext.autofillLearnedCount ?? 0,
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
