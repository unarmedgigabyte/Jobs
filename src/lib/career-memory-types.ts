import type {
  CareerMemoryKind,
  CareerMemoryProvenance,
  CareerMemoryStatus,
  Json,
  TableRow,
} from "@/lib/db-types";
import {
  createSkillMatcher,
  hasSkillToken,
  stripDiacritics,
} from "@/lib/skill-match";
import {
  BILINGUAL_SKILL_ALIASES,
  TECHNICAL_SKILLS_CATALOG,
} from "@/lib/skill-taxonomy";
import {
  resolveStructuredResumeContent,
  type StructuredResumeContent,
} from "@/lib/structured-resume";

export type { CareerMemoryKind, CareerMemoryProvenance, CareerMemoryStatus };

export const CAREER_MEMORY_KINDS = [
  "experience_story",
] as const satisfies readonly CareerMemoryKind[];

export const CROSS_CAREER_GROUP_LABEL = "Cross-Career" as const;

export const CAREER_MEMORY_PROVENANCES = [
  "career_interview",
  "manual",
  "autofill_learned",
] as const satisfies readonly CareerMemoryProvenance[];

export const CAREER_MEMORY_STATUSES = [
  "draft",
  "verified",
] as const satisfies readonly CareerMemoryStatus[];

export interface LegacyVerifiedMetric {
  value: string;
  label: string;
  timeframe?: string;
}

/**
 * Verified metrics are stored and edited as simple 1-line readable strings.
 * Legacy 3-part `{ value, label, timeframe }` objects remain accepted for
 * transparent read/migration compatibility.
 */
export type VerifiedMetric = string | LegacyVerifiedMetric;

export interface CareerMemoryRecord {
  id: string;
  kind: CareerMemoryKind;
  title: string | null;
  linkedCompany: string | null;
  linkedRole: string | null;
  /** Primary Experience Story narrative (persisted in `context`). */
  summary?: string | null;
  /** Simple 1-line verified metric bullets (persisted in `verified_metrics`). */
  metrics?: string[];
  /** Extra Notes / Fit Angle (persisted in `actions_and_decisions`). */
  extraNotes?: string | null;
  /** Legacy alias mirroring `summary`. */
  context: string | null;
  /** Legacy alias mirroring `extraNotes`. */
  actionsAndDecisions: string | null;
  questionPrompt: string | null;
  answer: string | null;
  /** Normalized 1-line metric strings (accepts legacy objects in fixtures). */
  verifiedMetrics: VerifiedMetric[];
  skills: string[];
  provenance: CareerMemoryProvenance;
  status: CareerMemoryStatus;
  createdAt: string;
  updatedAt: string;
}

export interface CareerMemoryFilters {
  kind?: CareerMemoryKind;
  status?: CareerMemoryStatus;
  skill?: string;
  search?: string;
}

export interface CreateCareerMemoryInput {
  kind?: unknown;
  title?: unknown;
  linkedCompany?: unknown;
  linkedRole?: unknown;
  summary?: unknown;
  metrics?: unknown;
  extraNotes?: unknown;
  extra_notes?: unknown;
  context?: unknown;
  actionsAndDecisions?: unknown;
  questionPrompt?: unknown;
  answer?: unknown;
  verifiedMetrics?: unknown;
  skills?: unknown;
  autoExtractSkills?: boolean;
  provenance?: unknown;
  status?: unknown;
}

export interface UpdateCareerMemoryInput {
  kind?: unknown;
  title?: unknown;
  linkedCompany?: unknown;
  linkedRole?: unknown;
  summary?: unknown;
  metrics?: unknown;
  extraNotes?: unknown;
  extra_notes?: unknown;
  context?: unknown;
  actionsAndDecisions?: unknown;
  questionPrompt?: unknown;
  answer?: unknown;
  verifiedMetrics?: unknown;
  skills?: unknown;
  autoExtractSkills?: boolean;
  provenance?: unknown;
  status?: unknown;
}

export interface NormalizedCareerMemoryPayload {
  kind: "experience_story";
  title: string;
  linkedCompany: string | null;
  linkedRole: string | null;
  summary: string | null;
  metrics: string[];
  extraNotes: string | null;
  context: string | null;
  actionsAndDecisions: string | null;
  questionPrompt: null;
  answer: null;
  verifiedMetrics: string[];
  skills: string[];
  provenance: CareerMemoryProvenance;
  status: CareerMemoryStatus;
}

export class CareerMemoryValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CareerMemoryValidationError";
  }
}

export function isCareerMemoryKind(value: unknown): value is CareerMemoryKind {
  return value === "experience_story" || value === "reusable_answer";
}

export function isCareerMemoryProvenance(
  value: unknown
): value is CareerMemoryProvenance {
  return (
    value === "career_interview" ||
    value === "manual" ||
    value === "autofill_learned"
  );
}

export function isCareerMemoryStatus(
  value: unknown
): value is CareerMemoryStatus {
  return value === "draft" || value === "verified";
}

const CANONICAL_TAXONOMY_BY_LOWER: ReadonlyMap<string, string> = (() => {
  const map = new Map<string, string>();
  for (const skill of TECHNICAL_SKILLS_CATALOG) {
    const key = skill.toLowerCase();
    if (!map.has(key)) map.set(key, skill);
  }
  return map;
})();

/**
 * Formats a 1-line string metric or legacy 3-part `{ value, label, timeframe }`
 * object into a single clean readable string without data loss.
 */
export function formatVerifiedMetric(metric: VerifiedMetric): string {
  if (typeof metric === "string") {
    return metric.trim().replace(/\s+/g, " ");
  }
  if (!metric || typeof metric !== "object") return "";
  const value = typeof metric.value === "string" ? metric.value.trim() : "";
  const label = typeof metric.label === "string" ? metric.label.trim() : "";
  const timeframe =
    typeof metric.timeframe === "string" ? metric.timeframe.trim() : "";
  const main = [value, label].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
  if (!main) return timeframe;
  return timeframe ? `${main} (${timeframe})` : main;
}

export function getMemorySummary(memory: Pick<CareerMemoryRecord, "summary" | "context" | "answer">): string {
  return (
    memory.summary?.trim() ||
    memory.context?.trim() ||
    memory.answer?.trim() ||
    ""
  );
}

export function getMemoryExtraNotes(
  memory: Pick<CareerMemoryRecord, "extraNotes" | "actionsAndDecisions">
): string {
  return (
    memory.extraNotes?.trim() ||
    memory.actionsAndDecisions?.trim() ||
    ""
  );
}

export function getMemoryMetrics(
  memory: Pick<CareerMemoryRecord, "metrics" | "verifiedMetrics">
): string[] {
  const source =
    Array.isArray(memory.metrics) && memory.metrics.length > 0
      ? memory.metrics
      : Array.isArray(memory.verifiedMetrics)
        ? memory.verifiedMetrics
        : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of source) {
    const line = formatVerifiedMetric(item);
    if (!line) continue;
    const key = line.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(line);
  }
  return out;
}

/**
 * Auto-extracts canonical skills from Experience Story text using FlowFRU's
 * guarded skill taxonomy (`createSkillMatcher` + `TECHNICAL_SKILLS_CATALOG` +
 * `BILINGUAL_SKILL_ALIASES`), preventing prose false positives like `"Less"`,
 * `"Excel"`, `"Creo"`, or `"SAFe"`.
 */
export function extractSkillsFromStoryText(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];

  const matcher = createSkillMatcher(trimmed, { contextText: trimmed });
  const matched: string[] = [];
  const seenLower = new Set<string>();

  for (const skill of TECHNICAL_SKILLS_CATALOG) {
    const key = skill.toLowerCase();
    if (seenLower.has(key)) continue;
    let found = matcher.has(skill);
    if (!found) {
      const aliases = BILINGUAL_SKILL_ALIASES[skill];
      if (aliases && aliases.some((alias) => matcher.has(alias))) {
        found = true;
      }
    }
    if (found) {
      seenLower.add(key);
      matched.push(skill);
    }
  }

  // Prune shorter catalog sub-phrases that only appear inside a longer matched skill
  // (e.g. "GitHub" when only "GitHub Actions" appears in the story text)
  const pruned: string[] = [];
  for (const candidate of matched) {
    const lower = candidate.toLowerCase();
    const longerMatches = matched.filter((other) => {
      const otherLower = other.toLowerCase();
      return (
        otherLower.length > lower.length &&
        otherLower.includes(lower) &&
        hasSkillToken(other, candidate)
      );
    });
    if (longerMatches.length === 0) {
      pruned.push(candidate);
      continue;
    }
    let stripped = trimmed;
    for (const longer of longerMatches) {
      const escaped = longer.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      stripped = stripped.replace(new RegExp(escaped, "gi"), " ");
    }
    if (hasSkillToken(stripped, candidate, trimmed)) {
      pruned.push(candidate);
    }
  }

  return pruned;
}

function readOptionalTrimmedString(
  value: unknown,
  fieldLabel: string,
  maxLength: number
): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    throw new CareerMemoryValidationError(`${fieldLabel} must be a string.`);
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > maxLength) {
    throw new CareerMemoryValidationError(
      `${fieldLabel} must be at most ${maxLength} characters.`
    );
  }
  return trimmed;
}

export function normalizeVerifiedMetrics(input: unknown): string[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) {
    throw new CareerMemoryValidationError(
      "metrics must be an array of metric strings."
    );
  }
  if (input.length > 30) {
    throw new CareerMemoryValidationError(
      "metrics cannot exceed 30 entries per Experience Story."
    );
  }

  const out: string[] = [];
  const seen = new Set<string>();

  input.forEach((item, idx) => {
    if (typeof item === "string") {
      const cleaned = item.trim().replace(/\s+/g, " ");
      if (!cleaned) return;
      if (cleaned.length > 280) {
        throw new CareerMemoryValidationError(
          `metrics[${idx}] must be at most 280 characters.`
        );
      }
      const key = cleaned.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        out.push(cleaned);
      }
      return;
    }

    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new CareerMemoryValidationError(
        `metrics[${idx}] must be a non-empty string.`
      );
    }

    // Legacy 3-part { value, label, timeframe? } migration
    const record = item as Record<string, unknown>;
    const value =
      typeof record.value === "string" ? record.value.trim() : "";
    const label =
      typeof record.label === "string" ? record.label.trim() : "";
    if (!value) {
      throw new CareerMemoryValidationError(
        `verifiedMetrics[${idx}].value is required.`
      );
    }
    if (!label) {
      throw new CareerMemoryValidationError(
        `verifiedMetrics[${idx}].label is required.`
      );
    }
    if (value.length > 80 || label.length > 200) {
      throw new CareerMemoryValidationError(
        `verifiedMetrics[${idx}] exceeds maximum length.`
      );
    }
    const timeframeRaw = record.timeframe;
    if (
      timeframeRaw !== undefined &&
      timeframeRaw !== null &&
      typeof timeframeRaw !== "string"
    ) {
      throw new CareerMemoryValidationError(
        `verifiedMetrics[${idx}].timeframe must be a string.`
      );
    }
    const timeframe =
      typeof timeframeRaw === "string" ? timeframeRaw.trim() : "";
    if (timeframe.length > 80) {
      throw new CareerMemoryValidationError(
        `verifiedMetrics[${idx}].timeframe must be at most 80 characters.`
      );
    }

    const formatted = formatVerifiedMetric(
      timeframe ? { value, label, timeframe } : { value, label }
    );
    const key = formatted.toLowerCase();
    if (formatted && !seen.has(key)) {
      seen.add(key);
      out.push(formatted);
    }
  });

  return out;
}

export function normalizeMemorySkills(input: unknown): string[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) {
    throw new CareerMemoryValidationError("skills must be an array of strings.");
  }
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of input) {
    if (typeof raw !== "string") {
      throw new CareerMemoryValidationError("Each skill must be a string.");
    }
    const trimmed = raw.trim().replace(/\s+/g, " ");
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const canonical = CANONICAL_TAXONOMY_BY_LOWER.get(key) ?? trimmed;
    normalized.push(canonical.slice(0, 80));
    if (normalized.length >= 40) break;
  }
  return normalized;
}

export function validateCareerMemoryPayload(
  input: CreateCareerMemoryInput
): NormalizedCareerMemoryPayload {
  const rawKind =
    input.kind === undefined || input.kind === null || input.kind === ""
      ? "experience_story"
      : input.kind;

  if (!isCareerMemoryKind(rawKind)) {
    throw new CareerMemoryValidationError('kind must be "experience_story".');
  }

  let provenance: CareerMemoryProvenance = "manual";
  if (input.provenance !== undefined) {
    if (!isCareerMemoryProvenance(input.provenance)) {
      throw new CareerMemoryValidationError(
        'provenance must be "career_interview", "manual", or "autofill_learned".'
      );
    }
    provenance = input.provenance;
  }

  let status: CareerMemoryStatus;
  if (input.status !== undefined) {
    if (!isCareerMemoryStatus(input.status)) {
      throw new CareerMemoryValidationError(
        'status must be "draft" or "verified".'
      );
    }
    status = input.status;
  } else {
    // AI-captured and autofill-learned memories remain draft until explicitly verified;
    // candidate-authored manual entries default to verified unless marked draft.
    status = provenance === "manual" ? "verified" : "draft";
  }

  const rawTitle = readOptionalTrimmedString(input.title, "title", 180);
  const questionPrompt = readOptionalTrimmedString(
    input.questionPrompt,
    "questionPrompt",
    500
  );
  const title = rawTitle ?? (questionPrompt ? questionPrompt.slice(0, 180) : null);

  const linkedCompany = readOptionalTrimmedString(
    input.linkedCompany,
    "linkedCompany",
    160
  );
  const linkedRole = readOptionalTrimmedString(
    input.linkedRole,
    "linkedRole",
    160
  );

  const summaryField = readOptionalTrimmedString(input.summary, "summary", 6000);
  const contextField = readOptionalTrimmedString(input.context, "context", 6000);
  const answerField = readOptionalTrimmedString(input.answer, "answer", 8000);
  const summary = summaryField ?? contextField ?? answerField;

  const extraNotesField = readOptionalTrimmedString(
    input.extraNotes !== undefined ? input.extraNotes : input.extra_notes,
    "extraNotes",
    6000
  );
  const actionsField = readOptionalTrimmedString(
    input.actionsAndDecisions,
    "actionsAndDecisions",
    6000
  );
  const extraNotes = extraNotesField ?? actionsField;

  const rawMetricsInput =
    input.metrics !== undefined ? input.metrics : input.verifiedMetrics;
  const metrics = normalizeVerifiedMetrics(rawMetricsInput);

  if (!title) {
    throw new CareerMemoryValidationError(
      "Experience Stories require a title."
    );
  }
  if (!summary && !extraNotes) {
    throw new CareerMemoryValidationError(
      "Experience Stories require a summary."
    );
  }

  const explicitSkills = normalizeMemorySkills(input.skills);
  const shouldAutoExtract = input.autoExtractSkills !== false;
  let skills = explicitSkills;

  if (shouldAutoExtract) {
    const storyCorpus = [title, summary, ...metrics, extraNotes]
      .filter(Boolean)
      .join("\n");
    const autoExtracted = extractSkillsFromStoryText(storyCorpus);
    if (autoExtracted.length > 0) {
      skills = normalizeMemorySkills([...explicitSkills, ...autoExtracted]);
    }
  }

  return {
    kind: "experience_story",
    title,
    linkedCompany,
    linkedRole,
    summary,
    metrics,
    extraNotes,
    context: summary,
    actionsAndDecisions: extraNotes,
    questionPrompt: null,
    answer: null,
    verifiedMetrics: metrics,
    skills,
    provenance,
    status,
  };
}

export function parseStoredVerifiedMetrics(raw: Json): string[] {
  if (!Array.isArray(raw)) return [];
  const parsed: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    let line = "";
    if (typeof item === "string") {
      line = item.trim().replace(/\s+/g, " ");
    } else if (item && typeof item === "object" && !Array.isArray(item)) {
      const obj = item as Record<string, unknown>;
      const value = typeof obj.value === "string" ? obj.value.trim() : "";
      const label = typeof obj.label === "string" ? obj.label.trim() : "";
      const timeframe =
        typeof obj.timeframe === "string" ? obj.timeframe.trim() : "";
      if (value || label) {
        line = formatVerifiedMetric(
          timeframe ? { value, label, timeframe } : { value, label }
        );
      }
    }
    if (!line) continue;
    const key = line.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      parsed.push(line);
    }
  }
  return parsed;
}

export function mapCareerMemoryRow(
  row: TableRow<"career_memories">
): CareerMemoryRecord {
  const title =
    row.title?.trim() || row.question_prompt?.trim() || "Experience Story";
  const summary = row.context?.trim() || row.answer?.trim() || null;
  const extraNotes = row.actions_and_decisions?.trim() || null;
  const metrics = parseStoredVerifiedMetrics(row.verified_metrics);

  return {
    id: row.id,
    kind: "experience_story",
    title,
    linkedCompany: row.linked_company,
    linkedRole: row.linked_role,
    summary,
    metrics,
    extraNotes,
    context: summary,
    actionsAndDecisions: extraNotes,
    questionPrompt: null,
    answer: null,
    verifiedMetrics: metrics,
    skills: Array.isArray(row.skills) ? row.skills : [],
    provenance: row.provenance,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mergeCareerMemories(
  existing: readonly CareerMemoryRecord[],
  changed: readonly CareerMemoryRecord[]
): CareerMemoryRecord[] {
  if (changed.length === 0) return [...existing];
  const byId = new Map(existing.map((m) => [m.id, m]));
  for (const mem of changed) {
    byId.set(mem.id, mem);
  }
  const merged = Array.from(byId.values());
  merged.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return merged;
}

export function filterCareerMemories(
  memories: CareerMemoryRecord[],
  filters: CareerMemoryFilters
): CareerMemoryRecord[] {
  const skillFilter = filters.skill?.trim().toLowerCase() || "";
  const searchFilter = filters.search?.trim().toLowerCase() || "";

  return memories.filter((memory) => {
    if (filters.kind && memory.kind !== filters.kind) return false;
    if (filters.status && memory.status !== filters.status) return false;
    if (skillFilter) {
      const hasSkill = memory.skills.some(
        (s) => s.trim().toLowerCase() === skillFilter
      );
      if (!hasSkill) return false;
    }
    if (searchFilter) {
      const haystack = [
        memory.title,
        memory.linkedCompany,
        memory.linkedRole,
        getMemorySummary(memory),
        getMemoryExtraNotes(memory),
        ...memory.skills,
        ...getMemoryMetrics(memory),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(searchFilter)) return false;
    }
    return true;
  });
}

export interface ExperienceStoryRoleGroup {
  key: string;
  label: string;
  role: string | null;
  company: string | null;
  isCrossCareer: boolean;
  stories: CareerMemoryRecord[];
}

/**
 * Groups Experience Stories by linked Role / Company, placing stories with no
 * linked Role or Company into the `Cross-Career` group at the end.
 */
export function groupExperienceStoriesByRole(
  stories: readonly CareerMemoryRecord[]
): ExperienceStoryRoleGroup[] {
  const map = new Map<string, ExperienceStoryRoleGroup>();

  for (const story of stories) {
    const role = story.linkedRole?.trim() || null;
    const company = story.linkedCompany?.trim() || null;
    const isCrossCareer = !role && !company;
    const key = isCrossCareer
      ? "__cross_career__"
      : `${(role ?? "").toLowerCase()}::${(company ?? "").toLowerCase()}`;
    const label = isCrossCareer
      ? CROSS_CAREER_GROUP_LABEL
      : role && company
        ? `${role} — ${company}`
        : (role || company)!;

    const existing = map.get(key);
    if (existing) {
      existing.stories.push(story);
    } else {
      map.set(key, {
        key,
        label,
        role,
        company,
        isCrossCareer,
        stories: [story],
      });
    }
  }

  const groups = Array.from(map.values());
  for (const group of groups) {
    group.stories.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  groups.sort((a, b) => {
    if (a.isCrossCareer !== b.isCrossCareer) {
      return a.isCrossCareer ? 1 : -1;
    }
    const aLatest = a.stories[0]?.updatedAt ?? "";
    const bLatest = b.stories[0]?.updatedAt ?? "";
    const cmp = bLatest.localeCompare(aLatest);
    if (cmp !== 0) return cmp;
    return a.label.localeCompare(b.label);
  });

  return groups;
}

export interface JobMemoryMatchInput {
  title?: string | null;
  company?: string | null;
  requiredSkills?: string[];
  description?: string | null;
  rawText?: string | null;
}

export interface RankedCareerMemory {
  memory: CareerMemoryRecord;
  score: number;
  matchedSkills: string[];
  companyMatch: boolean;
  roleMatch: boolean;
}

export interface RankCareerMemoriesOptions {
  verifiedOnly?: boolean;
  kind?: CareerMemoryKind;
  limit?: number;
}

const ROLE_STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "at",
  "by",
  "de",
  "del",
  "en",
  "for",
  "i",
  "ii",
  "iii",
  "in",
  "la",
  "las",
  "los",
  "of",
  "on",
  "or",
  "para",
  "the",
  "to",
  "with",
  "y",
]);

function normalizeComparisonText(value: string | null | undefined): string {
  if (!value) return "";
  return stripDiacritics(value.trim().replace(/\s+/g, " ").toLowerCase());
}

function extractRoleTokens(title: string | null | undefined): string[] {
  const normalized = normalizeComparisonText(title);
  if (!normalized) return [];
  const rawTokens = normalized.match(/[\p{L}\p{N}_+#.]{2,}/gu) ?? [];
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const token of rawTokens) {
    if (ROLE_STOP_WORDS.has(token) || seen.has(token)) continue;
    seen.add(token);
    tokens.push(token);
  }
  return tokens;
}

/**
 * Deterministically ranks Career Memories against a target Job Posting using
 * token-boundary skill overlap (`skill-match.ts`), company matching, role/title
 * overlap, and verified-metrics bonus. Excludes `draft` memories by default.
 */
export function rankCareerMemoriesForJob(
  memories: CareerMemoryRecord[],
  job: JobMemoryMatchInput,
  options: RankCareerMemoriesOptions = {}
): RankedCareerMemory[] {
  const verifiedOnly = options.verifiedOnly ?? true;
  const candidates = memories.filter((memory) => {
    if (verifiedOnly && memory.status !== "verified") return false;
    if (options.kind && memory.kind !== options.kind) return false;
    return true;
  });

  const jobRequiredSkills = (job.requiredSkills ?? [])
    .map((s) => s.trim())
    .filter(Boolean);
  const jobCorpus = [
    job.title,
    job.company,
    ...jobRequiredSkills,
    job.description,
    job.rawText,
  ]
    .filter(Boolean)
    .join(" ");
  const jobMatcher = createSkillMatcher(jobCorpus);
  const jobCompanyNorm = normalizeComparisonText(job.company);
  const jobRoleTokens = extractRoleTokens(job.title);

  const ranked: RankedCareerMemory[] = candidates.map((memory) => {
    const memoryCorpus = [
      memory.title,
      memory.linkedCompany,
      memory.linkedRole,
      memory.context,
      memory.actionsAndDecisions,
      memory.questionPrompt,
      memory.answer,
      ...memory.skills,
    ]
      .filter(Boolean)
      .join(" ");
    const memoryMatcher = createSkillMatcher(memoryCorpus);

    // 1. Token-boundary skill overlap
    const matchedSkillMap = new Map<string, string>();
    for (const reqSkill of jobRequiredSkills) {
      const key = reqSkill.toLowerCase();
      if (matchedSkillMap.has(key)) continue;
      if (memoryMatcher.has(reqSkill)) {
        matchedSkillMap.set(key, reqSkill);
      }
    }
    for (const memSkill of memory.skills) {
      const trimmed = memSkill.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (matchedSkillMap.has(key)) continue;
      if (jobMatcher.has(trimmed)) {
        matchedSkillMap.set(key, trimmed);
      }
    }
    const matchedSkills = Array.from(matchedSkillMap.values());

    // 2. Company matching
    const memCompanyNorm = normalizeComparisonText(memory.linkedCompany);
    const companyMatch = Boolean(
      jobCompanyNorm &&
        memCompanyNorm &&
        (memCompanyNorm === jobCompanyNorm ||
          hasSkillToken(memCompanyNorm, jobCompanyNorm) ||
          hasSkillToken(jobCompanyNorm, memCompanyNorm))
    );

    // 3. Role / title matching
    const roleCorpus = [memory.linkedRole, memory.title]
      .filter(Boolean)
      .join(" ");
    let matchedRoleTokens = 0;
    if (roleCorpus && jobRoleTokens.length > 0) {
      for (const token of jobRoleTokens) {
        if (hasSkillToken(roleCorpus, token)) {
          matchedRoleTokens++;
        }
      }
    }
    const roleMatch = matchedRoleTokens > 0;

    // 4. Composite deterministic score
    const skillPoints = matchedSkills.length * 12;
    const skillCoverageBonus =
      jobRequiredSkills.length > 0 && matchedSkills.length > 0
        ? Math.round(
            (Math.min(matchedSkills.length, jobRequiredSkills.length) /
              jobRequiredSkills.length) *
              20
          )
        : 0;
    const companyPoints = companyMatch ? 25 : 0;
    const rolePoints = Math.min(matchedRoleTokens * 10, 30);
    const hasDirectRelevance =
      matchedSkills.length > 0 || companyMatch || roleMatch;
    const metricsBonus = hasDirectRelevance
      ? Math.min(memory.verifiedMetrics.length * 2, 6)
      : 0;

    const score =
      skillPoints +
      skillCoverageBonus +
      companyPoints +
      rolePoints +
      metricsBonus;

    return {
      memory,
      score,
      matchedSkills,
      companyMatch,
      roleMatch,
    };
  });

  ranked.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.matchedSkills.length !== a.matchedSkills.length) {
      return b.matchedSkills.length - a.matchedSkills.length;
    }
    if (a.companyMatch !== b.companyMatch) return a.companyMatch ? -1 : 1;
    if (a.roleMatch !== b.roleMatch) return a.roleMatch ? -1 : 1;
    if (b.memory.verifiedMetrics.length !== a.memory.verifiedMetrics.length) {
      return b.memory.verifiedMetrics.length - a.memory.verifiedMetrics.length;
    }
    const updatedCmp = b.memory.updatedAt.localeCompare(a.memory.updatedAt);
    if (updatedCmp !== 0) return updatedCmp;
    return a.memory.id.localeCompare(b.memory.id);
  });

  if (typeof options.limit === "number" && options.limit >= 0) {
    return ranked.slice(0, options.limit);
  }
  return ranked;
}

export interface LinkedRoleOption {
  company: string;
  role: string;
  label: string;
}

/**
 * Derives deduplicated `{ company, role, label }` options from an Active Resume's
 * structured experience history for the Career Memory linked role/company selector.
 */
export function extractRoleOptionsFromResume(
  resume:
    | {
        content?: string | null;
        structuredContent?: StructuredResumeContent | null;
      }
    | null
    | undefined
): LinkedRoleOption[] {
  if (!resume) return [];
  const structured =
    resume.structuredContent ??
    (resume.content
      ? resolveStructuredResumeContent({ content: resume.content })
      : null);
  if (!structured || !Array.isArray(structured.experience)) return [];

  const seen = new Set<string>();
  const options: LinkedRoleOption[] = [];
  for (const exp of structured.experience) {
    const company = (exp.company ?? "").trim();
    const role = (exp.title ?? "").trim();
    if (!company && !role) continue;
    const key = `${company.toLowerCase()}::${role.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const label =
      role && company ? `${role} — ${company}` : role || company;
    options.push({ company, role, label });
  }
  return options;
}
