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
  resolveStructuredResumeContent,
  type StructuredResumeContent,
} from "@/lib/structured-resume";

export type { CareerMemoryKind, CareerMemoryProvenance, CareerMemoryStatus };

export const CAREER_MEMORY_KINDS = [
  "experience_story",
  "reusable_answer",
] as const satisfies readonly CareerMemoryKind[];

export const CAREER_MEMORY_PROVENANCES = [
  "career_interview",
  "manual",
  "autofill_learned",
] as const satisfies readonly CareerMemoryProvenance[];

export const CAREER_MEMORY_STATUSES = [
  "draft",
  "verified",
] as const satisfies readonly CareerMemoryStatus[];

export interface VerifiedMetric {
  value: string;
  label: string;
  timeframe?: string;
}

export interface CareerMemoryRecord {
  id: string;
  kind: CareerMemoryKind;
  title: string | null;
  linkedCompany: string | null;
  linkedRole: string | null;
  context: string | null;
  actionsAndDecisions: string | null;
  questionPrompt: string | null;
  answer: string | null;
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
  kind: unknown;
  title?: unknown;
  linkedCompany?: unknown;
  linkedRole?: unknown;
  context?: unknown;
  actionsAndDecisions?: unknown;
  questionPrompt?: unknown;
  answer?: unknown;
  verifiedMetrics?: unknown;
  skills?: unknown;
  provenance?: unknown;
  status?: unknown;
}

export interface UpdateCareerMemoryInput {
  kind?: unknown;
  title?: unknown;
  linkedCompany?: unknown;
  linkedRole?: unknown;
  context?: unknown;
  actionsAndDecisions?: unknown;
  questionPrompt?: unknown;
  answer?: unknown;
  verifiedMetrics?: unknown;
  skills?: unknown;
  provenance?: unknown;
  status?: unknown;
}

export interface NormalizedCareerMemoryPayload {
  kind: CareerMemoryKind;
  title: string | null;
  linkedCompany: string | null;
  linkedRole: string | null;
  context: string | null;
  actionsAndDecisions: string | null;
  questionPrompt: string | null;
  answer: string | null;
  verifiedMetrics: VerifiedMetric[];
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

export function normalizeVerifiedMetrics(input: unknown): VerifiedMetric[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) {
    throw new CareerMemoryValidationError(
      "verifiedMetrics must be an array of metric objects."
    );
  }
  if (input.length > 30) {
    throw new CareerMemoryValidationError(
      "verifiedMetrics cannot exceed 30 entries per Career Memory."
    );
  }

  return input.map((item, idx) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new CareerMemoryValidationError(
        `verifiedMetrics[${idx}] must be an object with value and label.`
      );
    }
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
    return timeframe ? { value, label, timeframe } : { value, label };
  });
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
    normalized.push(trimmed.slice(0, 80));
    if (normalized.length >= 40) break;
  }
  return normalized;
}

export function validateCareerMemoryPayload(
  input: CreateCareerMemoryInput
): NormalizedCareerMemoryPayload {
  if (!isCareerMemoryKind(input.kind)) {
    throw new CareerMemoryValidationError(
      'kind must be "experience_story" or "reusable_answer".'
    );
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

  const title = readOptionalTrimmedString(input.title, "title", 180);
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
  const context = readOptionalTrimmedString(input.context, "context", 4000);
  const actionsAndDecisions = readOptionalTrimmedString(
    input.actionsAndDecisions,
    "actionsAndDecisions",
    6000
  );
  const questionPrompt = readOptionalTrimmedString(
    input.questionPrompt,
    "questionPrompt",
    500
  );
  const answer = readOptionalTrimmedString(input.answer, "answer", 8000);
  const verifiedMetrics = normalizeVerifiedMetrics(input.verifiedMetrics);
  const skills = normalizeMemorySkills(input.skills);

  if (input.kind === "experience_story") {
    if (!title) {
      throw new CareerMemoryValidationError(
        "Experience Stories require a title."
      );
    }
    if (!context && !actionsAndDecisions) {
      throw new CareerMemoryValidationError(
        "Experience Stories require context or actionsAndDecisions."
      );
    }
    return {
      kind: "experience_story",
      title,
      linkedCompany,
      linkedRole,
      context,
      actionsAndDecisions,
      questionPrompt: null,
      answer: null,
      verifiedMetrics,
      skills,
      provenance,
      status,
    };
  }

  // reusable_answer
  if (!questionPrompt) {
    throw new CareerMemoryValidationError(
      "Reusable Answers require a questionPrompt."
    );
  }
  if (!answer) {
    throw new CareerMemoryValidationError("Reusable Answers require an answer.");
  }

  return {
    kind: "reusable_answer",
    title,
    linkedCompany,
    linkedRole,
    context: null,
    actionsAndDecisions: null,
    questionPrompt,
    answer,
    verifiedMetrics,
    skills,
    provenance,
    status,
  };
}

export function parseStoredVerifiedMetrics(raw: Json): VerifiedMetric[] {
  if (!Array.isArray(raw)) return [];
  const parsed: VerifiedMetric[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const value = typeof obj.value === "string" ? obj.value.trim() : "";
    const label = typeof obj.label === "string" ? obj.label.trim() : "";
    if (!value || !label) continue;
    const timeframe =
      typeof obj.timeframe === "string" ? obj.timeframe.trim() : "";
    parsed.push(timeframe ? { value, label, timeframe } : { value, label });
  }
  return parsed;
}

export function mapCareerMemoryRow(
  row: TableRow<"career_memories">
): CareerMemoryRecord {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    linkedCompany: row.linked_company,
    linkedRole: row.linked_role,
    context: row.context,
    actionsAndDecisions: row.actions_and_decisions,
    questionPrompt: row.question_prompt,
    answer: row.answer,
    verifiedMetrics: parseStoredVerifiedMetrics(row.verified_metrics),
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
        memory.context,
        memory.actionsAndDecisions,
        memory.questionPrompt,
        memory.answer,
        ...memory.skills,
        ...memory.verifiedMetrics.map(
          (m) => `${m.value} ${m.label} ${m.timeframe ?? ""}`
        ),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(searchFilter)) return false;
    }
    return true;
  });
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
