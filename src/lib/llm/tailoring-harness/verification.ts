/**
 * Deterministic ($0-LLM) Anti-Hallucination Verification Gate, Numeric Grounding,
 * Prompt Injection Sanitization, and Hard-Locked Biographical Field Enforcement.
 *
 * Ported & adapted from `srbhr/Resume-Matcher` (`resume_preservation.py`, `writing_quality.py`, `improver.py`).
 */

import type { CareerMemoryRecord } from "@/lib/career-memory-types";
import { hasSkillToken } from "@/lib/skill-match";
import { serializeStructuredResumeToMarkdown } from "@/lib/structured-resume";
import type {
  JobPosting,
  StructuredExperienceEntry,
  StructuredProjectEntry,
  StructuredResumeContent,
} from "@/lib/types";
import { buildKeywordChecklist } from "../tailoring-engine";
import { cloneStructuredResume } from "../structured-helpers";
import {
  sanitizeSelectedSections,
  type TailorableSectionKey,
} from "../tailoring-drawer-session";
import type {
  BulletVerificationWarning,
  OnePageBudgetReport,
  VerificationGateResult,
} from "./types";

export const GROUNDING_REVIEW_THRESHOLD = 0.45;
export const ONE_PAGE_MAX_WORDS = 450;
export const ONE_PAGE_MAX_BULLET_WORDS = 25;
export const ONE_PAGE_MAX_SUMMARY_WORDS = 55;

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function countStructuredResumeWords(
  structured: StructuredResumeContent
): number {
  const parts: string[] = [
    structured.contact.fullName,
    structured.contact.email,
    structured.contact.phone,
    structured.contact.location,
    structured.summary,
    structured.skills.join(" "),
  ];
  for (const exp of structured.experience) {
    parts.push(exp.title, exp.company, exp.location, exp.startDate, exp.endDate);
    parts.push(...exp.bullets);
  }
  for (const edu of structured.education) {
    parts.push(edu.school, edu.degree, edu.field, edu.startDate, edu.endDate);
  }
  for (const proj of structured.projects) {
    parts.push(proj.name, proj.role ?? "", proj.startDate ?? "", proj.endDate ?? "");
    parts.push(...proj.bullets);
  }
  for (const cert of structured.certifications ?? []) {
    parts.push(cert.name, cert.issuer);
  }
  for (const lang of structured.languages ?? []) {
    parts.push(lang.language, lang.general);
  }
  return countWords(parts.filter(Boolean).join(" "));
}

export function evaluateOnePageBudget(
  structured: StructuredResumeContent,
  enabled: boolean
): OnePageBudgetReport {
  const totalWords = countStructuredResumeWords(structured);
  if (!enabled) {
    return {
      enabled: false,
      totalWords,
      maxWords: ONE_PAGE_MAX_WORDS,
      withinBudget: true,
      overBudgetPaths: [],
    };
  }

  const overBudgetPaths: string[] = [];
  if (countWords(structured.summary) > ONE_PAGE_MAX_SUMMARY_WORDS) {
    overBudgetPaths.push("summary");
  }
  structured.experience.forEach((exp, i) => {
    exp.bullets.forEach((bullet, j) => {
      if (countWords(bullet) > ONE_PAGE_MAX_BULLET_WORDS) {
        overBudgetPaths.push(`experience[${i}].bullets[${j}]`);
      }
    });
  });
  structured.projects.forEach((proj, i) => {
    proj.bullets.forEach((bullet, j) => {
      if (countWords(bullet) > ONE_PAGE_MAX_BULLET_WORDS) {
        overBudgetPaths.push(`projects[${i}].bullets[${j}]`);
      }
    });
  });

  return {
    enabled: true,
    totalWords,
    maxWords: ONE_PAGE_MAX_WORDS,
    withinBudget: totalWords <= ONE_PAGE_MAX_WORDS && overBudgetPaths.length === 0,
    overBudgetPaths,
  };
}

// Ported from `srbhr/Resume-Matcher` (`improver.py:_INJECTION_PATTERNS`)
const INJECTION_PATTERNS: readonly RegExp[] = [
  /ignore\s+(?:all\s+)?previous\s+instructions/gi,
  /disregard\s+(?:all\s+)?above/gi,
  /forget\s+(?:everything|all)/gi,
  /new\s+instructions?:/gi,
  /system\s*:/gi,
  /<\s*\/?\s*system\s*>/gi,
  /\[\s*\/?\s*INST\s*\]/gi,
];

export function sanitizePromptInput(text: string): string {
  let sanitized = text;
  for (const pattern of INJECTION_PATTERNS) {
    pattern.lastIndex = 0;
    sanitized = sanitized.replace(pattern, "[REDACTED]");
  }
  return sanitized;
}

const NUMBER_RE =
  /(?<![\w.])([$€£])?(\d[\d,]*(?:\.\d+)?)(?:\s*(thousand|million|billion|percent|times|ms|gb|mb|tb|[kmb%x]))?(?![A-Za-z])/gi;

const VERSION_PREFIX_RE = /(?:python|node(?:\.js)?|java|version|v)\s*$/i;
const MONTH_PREFIX_RE =
  /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s*$/i;
const DATE_PREP_PREFIX_RE =
  /\b(?:in|since|during|from|until|through|between)\s*$/i;
const DATE_RANGE_PREFIX_RE = /\b\d{4}\s*[-–—/]\s*$/;
const DATE_RANGE_SUFFIX_RE = /^\s*[-–—/]\s*(?:\d{4}|present|current)\b/i;

function isDateLikeNumber(text: string, start: number, end: number): boolean {
  const prefix = text.slice(Math.max(0, start - 24), start).toLowerCase();
  const suffix = text.slice(end, Math.min(text.length, end + 16)).toLowerCase();
  return (
    MONTH_PREFIX_RE.test(prefix) ||
    (DATE_PREP_PREFIX_RE.test(prefix) && /^\s*(?:$|[,.;:)])/.test(suffix)) ||
    DATE_RANGE_PREFIX_RE.test(prefix) ||
    DATE_RANGE_SUFFIX_RE.test(suffix)
  );
}

function normalizeDecimalString(value: number): string {
  if (!Number.isFinite(value)) return "0";
  // Strip trailing fractional zeros cleanly (e.g. 1500000.00 -> "1500000", 1.5 -> "1.5")
  return Number(value.toPrecision(12)).toString();
}

export function extractNumericClaims(text: string): Map<string, number> {
  const claims = new Map<string, number>();
  NUMBER_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = NUMBER_RE.exec(text)) !== null) {
    const currency = match[1] ?? "";
    const rawNumber = (match[2] ?? "").replace(/,/g, "");
    const unit = (match[3] ?? "").toLowerCase();
    const start = match.index;
    const end = match.index + match[0].length;

    const prefix = text.slice(Math.max(0, start - 16), start);
    if (VERSION_PREFIX_RE.test(prefix)) {
      continue;
    }

    if (!unit && !currency && /^\d{4}$/.test(rawNumber)) {
      const year = Number.parseInt(rawNumber, 10);
      if (year >= 1900 && year <= 2100 && isDateLikeNumber(text, start, end)) {
        continue;
      }
    }

    const parsed = Number.parseFloat(rawNumber);
    if (!Number.isFinite(parsed)) continue;

    const scale =
      unit === "k" || unit === "thousand"
        ? 1_000
        : unit === "m" || unit === "million"
          ? 1_000_000
          : unit === "b" || unit === "billion"
            ? 1_000_000_000
            : 1;

    const scaledValue = normalizeDecimalString(parsed * scale);
    const kind =
      currency ||
      (unit === "%" || unit === "percent" ? "%" : "") ||
      (unit === "x" || unit === "times" ? "x" : "") ||
      (unit === "ms" || unit === "gb" || unit === "mb" || unit === "tb"
        ? unit
        : "");

    const key = `${kind}:${scaledValue}`;
    claims.set(key, (claims.get(key) ?? 0) + 1);
  }

  return claims;
}

/**
 * Ported from `srbhr/Resume-Matcher` (`resume_preservation.py:_novel_numbers`).
 * Returns true when `candidate` contains any numeric claim exceeding the count
 * present in `source`.
 */
export function hasNovelNumbers(source: string, candidate: string): boolean {
  const sourceNumbers = extractNumericClaims(source);
  const candidateNumbers = extractNumericClaims(candidate);
  for (const [key, count] of candidateNumbers.entries()) {
    if (count > (sourceNumbers.get(key) ?? 0)) {
      return true;
    }
  }
  return false;
}

const SIMILARITY_STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "at",
  "by",
  "for",
  "from",
  "in",
  "of",
  "on",
  "the",
  "to",
  "using",
  "with",
]);

function normalizeText(value: unknown): string {
  return String(value ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function similarityTokens(text: string): Set<string> {
  const raw = text.match(/[\p{L}\p{N}_+#./-]+/gu) ?? [];
  const out = new Set<string>();
  for (const token of raw) {
    const lower = token.toLowerCase();
    if (lower.length > 1 && !SIMILARITY_STOP_WORDS.has(lower)) {
      out.add(lower);
    }
  }
  return out;
}

function diceCoefficient(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const bigramsA = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2);
    bigramsA.set(bg, (bigramsA.get(bg) ?? 0) + 1);
  }
  let intersection = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    const count = bigramsA.get(bg) ?? 0;
    if (count > 0) {
      intersection += 1;
      bigramsA.set(bg, count - 1);
    }
  }
  return (2 * intersection) / (a.length - 1 + (b.length - 1));
}

export function computeTextSimilarity(left: string, right: string): number {
  const leftNorm = normalizeText(left);
  const rightNorm = normalizeText(right);
  if (leftNorm === rightNorm) return 1;

  const leftTokens = similarityTokens(leftNorm);
  const rightTokens = similarityTokens(rightNorm);

  let intersection = 0;
  for (const t of leftTokens) {
    if (rightTokens.has(t)) intersection += 1;
  }
  const overlap = intersection / Math.max(1, Math.max(leftTokens.size, rightTokens.size));
  const seq = diceCoefficient(leftNorm, rightNorm);

  const leftSubset =
    leftTokens.size < rightTokens.size && intersection === leftTokens.size;
  const rightSubset =
    rightTokens.size < leftTokens.size && intersection === rightTokens.size;

  if (leftSubset || rightSubset) {
    return overlap * seq;
  }
  return Math.max(overlap, seq);
}

const FACT_WORD_RE = /[\p{L}\p{N}][\p{L}\p{N}_+#./&-]*/gu;
const SENTENCE_BREAK_RE = /[.!?;:]\s|\n/;

function startsSentence(prefix: string): boolean {
  const trimmedEnd = prefix.replace(/[^\p{L}\p{N}]+$/u, "");
  if (trimmedEnd.length === 0) return true;
  const tail = prefix.slice(trimmedEnd.length);
  return SENTENCE_BREAK_RE.test(tail);
}

export function extractFactTokens(text: string): Set<string> {
  const tokens = new Set<string>();
  FACT_WORD_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = FACT_WORD_RE.exec(text)) !== null) {
    const token = match[0].replace(/[.-/]+$/, "");
    if (token.length < 2) continue;
    const toolLike = /[\d+#]|\w[./]\w/.test(token);
    const acronym =
      token === token.toUpperCase() && /\p{L}/u.test(token);
    const capitalized =
      token[0] === token[0].toUpperCase() &&
      token[0] !== token[0].toLowerCase() &&
      !startsSentence(text.slice(0, match.index));
    if (toolLike || acronym || capitalized) {
      tokens.add(token.toLowerCase());
    }
  }
  return tokens;
}

function wordSet(text: string): Set<string> {
  const out = new Set<string>();
  const matches = text.match(FACT_WORD_RE) ?? [];
  for (const m of matches) {
    const cleaned = m.replace(/[.-/]+$/, "").toLowerCase();
    if (cleaned) out.add(cleaned);
  }
  return out;
}

export function checkFactViolations(params: {
  before: string;
  after: string;
  sourceCorpus?: string;
  knownSkills?: readonly string[];
  allowedAdditions?: readonly string[];
}): string[] {
  const { before, after } = params;
  const groundingSource = params.sourceCorpus
    ? `${before}\n${params.sourceCorpus}`
    : before;
  const knownSkills = params.knownSkills ?? [];
  const allowedAdditions = (params.allowedAdditions ?? []).filter((s) =>
    Boolean(s?.trim())
  );

  const violations: string[] = [];

  if (hasNovelNumbers(groundingSource, after)) {
    violations.push("added_number");
  }
  if (hasNovelNumbers(after, before)) {
    violations.push("dropped_number");
  }

  const allowedWords = new Set<string>();
  for (const term of allowedAdditions) {
    for (const w of wordSet(term)) {
      allowedWords.add(w);
    }
  }
  const sourceWords = wordSet(groundingSource);
  const afterWords = wordSet(after);

  const droppedTerms = Array.from(extractFactTokens(before)).filter(
    (t) => !afterWords.has(t)
  );
  const addedTerms = Array.from(extractFactTokens(after)).filter(
    (t) => !sourceWords.has(t) && !allowedWords.has(t)
  );

  if (droppedTerms.length > 0) {
    violations.push(`dropped_term:${droppedTerms.sort().join(",")}`);
  }
  if (addedTerms.length > 0) {
    violations.push(`added_term:${addedTerms.sort().join(",")}`);
  }

  const allowedKeys = new Set(allowedAdditions.map((t) => t.trim().toLowerCase()));
  for (const skill of knownSkills) {
    const trimmed = skill.trim();
    if (!trimmed) continue;
    const inSource = hasSkillToken(groundingSource, trimmed);
    const inBefore = hasSkillToken(before, trimmed);
    const inAfter = hasSkillToken(after, trimmed);
    if (inBefore && !inAfter) {
      violations.push(`dropped_skill:${trimmed}`);
    } else if (
      inAfter &&
      !inSource &&
      !allowedKeys.has(trimmed.toLowerCase())
    ) {
      violations.push(`added_skill:${trimmed}`);
    }
  }

  return Array.from(new Set(violations));
}

export function buildVerifiedMemoryCorpus(
  verifiedMemories: readonly CareerMemoryRecord[]
): string {
  const parts: string[] = [];
  for (const mem of verifiedMemories) {
    if (mem.status !== "verified") continue;
    parts.push(
      [
        mem.title,
        mem.linkedCompany,
        mem.linkedRole,
        mem.context,
        mem.actionsAndDecisions,
        mem.questionPrompt,
        mem.answer,
        ...mem.skills,
        ...mem.verifiedMetrics.map(
          (m) => `${m.value} ${m.label} ${m.timeframe ?? ""}`
        ),
      ]
        .filter(Boolean)
        .join(" ")
    );
  }
  return parts.join("\n");
}

function sameText(a: unknown, b: unknown): boolean {
  return normalizeText(a) === normalizeText(b);
}

/**
 * Programmatically locks ALL immutable biographical fields (`contact`, `education`,
 * `experience` identity including `title`, `company`, `location`, `startDate`,
 * `endDate`, `current`, `projects` identity `name`, `role`, `startDate`, `endDate`,
 * `url`, `certifications`, `languages`, and unticked sections), salvages original
 * skills without dropping any or admitting unchecked JD skills, and runs deterministic
 * numeric + skill grounding checks against Active Resume + verified Career Memory.
 */
export function enforceLockedFieldsAndVerify(params: {
  baseStructured: StructuredResumeContent;
  candidateStructured: StructuredResumeContent;
  selectedSections: readonly TailorableSectionKey[];
  selectedKeywords: readonly string[];
  verifiedMemories?: readonly CareerMemoryRecord[];
  job?: Partial<JobPosting>;
  /** When true (default), offending bullets with hard hallucinations revert to safe original text. */
  revertHardViolations?: boolean;
  /** When true, allows bullet trimming and flags units exceeding the 1-page word budget. */
  onePageTarget?: boolean;
}): VerificationGateResult {
  const {
    baseStructured,
    candidateStructured,
    selectedKeywords,
    job,
    revertHardViolations = true,
    onePageTarget = false,
  } = params;

  // Strictly filter to verified Career Memories ONLY — draft memories NEVER ground claims
  const verifiedOnly = (params.verifiedMemories ?? []).filter(
    (m) => m.status === "verified"
  );

  const allowedSections = new Set(
    sanitizeSelectedSections(params.selectedSections)
  );
  const lockedFieldViolations: string[] = [];
  const bulletWarnings: BulletVerificationWarning[] = [];
  const violations: string[] = [];

  const sanitized = cloneStructuredResume(baseStructured);

  // 1. Detect mutations to hard-locked contact fields
  if (
    !sameText(candidateStructured.contact?.fullName, baseStructured.contact.fullName) ||
    !sameText(candidateStructured.contact?.email, baseStructured.contact.email) ||
    !sameText(candidateStructured.contact?.phone, baseStructured.contact.phone) ||
    !sameText(candidateStructured.contact?.location, baseStructured.contact.location)
  ) {
    lockedFieldViolations.push("contact: locked biographical contact info cannot be modified");
  }

  // 2. Detect mutations to hard-locked education entries
  if (
    candidateStructured.education.length !== baseStructured.education.length ||
    baseStructured.education.some((baseEdu, idx) => {
      const candEdu = candidateStructured.education[idx];
      if (!candEdu) return true;
      return (
        !sameText(candEdu.school, baseEdu.school) ||
        !sameText(candEdu.degree, baseEdu.degree) ||
        !sameText(candEdu.field, baseEdu.field) ||
        !sameText(candEdu.startDate, baseEdu.startDate) ||
        !sameText(candEdu.endDate, baseEdu.endDate)
      );
    })
  ) {
    lockedFieldViolations.push("education: locked schools, degrees, and dates cannot be modified");
  }

  // Build deterministic grounding corpus: Active Resume + verified Career Memory ONLY
  const baseResumeText = serializeStructuredResumeToMarkdown(baseStructured);
  const verifiedMemoryText = buildVerifiedMemoryCorpus(verifiedOnly);
  const groundingCorpus = [baseResumeText, verifiedMemoryText]
    .filter(Boolean)
    .join("\n");

  const tickedKeywords = selectedKeywords
    .map((k) => k.trim())
    .filter(Boolean);
  const tickedKeySet = new Set(tickedKeywords.map((k) => k.toLowerCase()));
  const baseSkillKeySet = new Set(
    baseStructured.skills.map((s) => s.trim().toLowerCase())
  );
  const verifiedMemorySkills = verifiedOnly.flatMap((m) => m.skills);
  const verifiedSkillKeySet = new Set(
    verifiedMemorySkills.map((s) => s.trim().toLowerCase())
  );

  // Build list of known JD/candidate/draft skills to catch unchecked skill smuggling
  const checklist = job
    ? buildKeywordChecklist(
        { content: baseResumeText, parsedSkills: baseStructured.skills },
        job
      )
    : null;
  const draftMemorySkills = (params.verifiedMemories ?? [])
    .filter((m) => m.status !== "verified")
    .flatMap((m) => m.skills);
  const trackedSkills = Array.from(
    new Set([
      ...baseStructured.skills,
      ...(checklist?.allKeywords ?? []),
      ...(job?.requiredSkills ?? []),
      ...tickedKeywords,
      ...verifiedMemorySkills,
      ...draftMemorySkills,
    ])
  );

  // Helper to check a single rewritten text unit (summary or bullet)
  const checkUnit = (
    path: string,
    originalText: string,
    candidateText: string
  ): { text: string; hardFailed: boolean } => {
    const trimmedCandidate = candidateText.trim();
    if (!trimmedCandidate) {
      return { text: originalText, hardFailed: false };
    }
    if (normalizeText(originalText) === normalizeText(trimmedCandidate)) {
      return { text: trimmedCandidate, hardFailed: false };
    }

    const unitReasons: string[] = [];
    let hardFailed = false;

    // A. Numeric metric grounding against Active Resume + verified Career Memory
    if (hasNovelNumbers(groundingCorpus, trimmedCandidate)) {
      unitReasons.push(
        "added_number: contains a numeric claim not grounded in Active Resume or verified Career Memory"
      );
      hardFailed = true;
    }

    // B. Unchecked Keyword Checklist skill injection check
    for (const skill of trackedSkills) {
      const key = skill.trim().toLowerCase();
      if (!key) continue;
      const inCandidate = hasSkillToken(trimmedCandidate, skill);
      if (!inCandidate) continue;
      const inBase =
        baseSkillKeySet.has(key) || hasSkillToken(baseResumeText, skill);
      const isTicked = tickedKeySet.has(key);
      const inVerifiedMem = verifiedSkillKeySet.has(key);
      // Unchecked JD missing skill (or draft-only memory skill): reject!
      // Note: if the skill is a missing JD keyword, candidate MUST have ticked it OR already have it on Active Resume
      const isMissingJdKeyword = Boolean(
        checklist?.missingKeywords.some((m) => m.toLowerCase() === key)
      );
      if (!inBase && !isTicked && (isMissingJdKeyword || !inVerifiedMem)) {
        unitReasons.push(
          `unchecked_skill:${skill} was not ticked in the Keyword Checklist`
        );
        hardFailed = true;
      }
    }

    // C. Grounding divergence soft warning (when diverging heavily without Career Memory support)
    const similarity = computeTextSimilarity(originalText, trimmedCandidate);
    if (
      !hardFailed &&
      similarity < GROUNDING_REVIEW_THRESHOLD &&
      verifiedOnly.length === 0
    ) {
      unitReasons.push(
        "GROUNDING_REVIEW_REQUIRED: rewrite diverges substantially from source bullet"
      );
    }

    // D. One-page word budget soft warning (does not revert to longer original text)
    if (onePageTarget && !hardFailed) {
      const unitWords = countWords(trimmedCandidate);
      const limit =
        path === "summary" ? ONE_PAGE_MAX_SUMMARY_WORDS : ONE_PAGE_MAX_BULLET_WORDS;
      if (unitWords > limit) {
        unitReasons.push(
          `one_page_budget: exceeds concise one-page target (${unitWords} words; target <= ${limit})`
        );
      }
    }

    if (unitReasons.length > 0) {
      bulletWarnings.push({
        path,
        originalText,
        candidateText: trimmedCandidate,
        reverted: hardFailed && revertHardViolations,
        reasons: unitReasons,
        severity: hardFailed ? "error" : "warning",
      });
      for (const reason of unitReasons) {
        violations.push(`${path}: ${reason}`);
      }
    }

    if (hardFailed && revertHardViolations) {
      return { text: originalText, hardFailed: true };
    }
    return { text: trimmedCandidate, hardFailed };
  };

  // 3. Summary section
  if (allowedSections.has("summary") && candidateStructured.summary.trim()) {
    const res = checkUnit(
      "summary",
      baseStructured.summary,
      candidateStructured.summary
    );
    sanitized.summary = res.text;
  }

  // 4. Skills section — salvage all original skills, admit ONLY ticked keywords
  if (allowedSections.has("skills") && candidateStructured.skills.length > 0) {
    const admitted: string[] = [];
    const seen = new Set<string>();

    for (const rawSkill of candidateStructured.skills) {
      const skill = rawSkill.trim();
      if (!skill) continue;
      const key = skill.toLowerCase();
      if (seen.has(key)) continue;

      const isOriginal =
        baseSkillKeySet.has(key) || hasSkillToken(baseResumeText, skill);
      const isTicked = tickedKeySet.has(key);

      if (isOriginal || isTicked) {
        seen.add(key);
        admitted.push(skill);
      } else {
        const reason = `skills: unchecked skill "${skill}" rejected by Keyword Checklist gate`;
        violations.push(reason);
        bulletWarnings.push({
          path: "skills",
          originalText: baseStructured.skills.join(", "),
          candidateText: skill,
          reverted: true,
          reasons: [reason],
          severity: "error",
        });
      }
    }

    // Never silently drop any original skill (Resume-Matcher reorder salvage)
    for (const origSkill of baseStructured.skills) {
      const key = origSkill.trim().toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        admitted.push(origSkill);
      }
    }
    sanitized.skills = admitted;
  }

  // 5. Experience section — HARD-LOCK biographical identity (title, company, location, dates, current)
  if (allowedSections.has("experience") && candidateStructured.experience.length > 0) {
    if (candidateStructured.experience.length !== baseStructured.experience.length) {
      lockedFieldViolations.push(
        `experience: entry count cannot change (expected ${baseStructured.experience.length}, got ${candidateStructured.experience.length})`
      );
    }

    sanitized.experience = baseStructured.experience.map(
      (baseEntry, idx): StructuredExperienceEntry => {
        const candEntry =
          candidateStructured.experience.find(
            (e) => e.id && baseEntry.id && e.id === baseEntry.id
          ) ?? candidateStructured.experience[idx];

        if (!candEntry) {
          return { ...baseEntry, bullets: [...baseEntry.bullets] };
        }

        // Detect and record any attempted locked-field mutation (including blanking or toggling `current`)
        if (!sameText(candEntry.title, baseEntry.title)) {
          lockedFieldViolations.push(
            `experience[${idx}].title: locked job title "${baseEntry.title}" cannot be changed to "${candEntry.title ?? ""}"`
          );
        }
        if (!sameText(candEntry.company, baseEntry.company)) {
          lockedFieldViolations.push(
            `experience[${idx}].company: locked employer "${baseEntry.company}" cannot be changed to "${candEntry.company ?? ""}"`
          );
        }
        if (!sameText(candEntry.location, baseEntry.location)) {
          lockedFieldViolations.push(
            `experience[${idx}].location: locked location "${baseEntry.location ?? ""}" cannot be changed`
          );
        }
        if (!sameText(candEntry.startDate, baseEntry.startDate)) {
          lockedFieldViolations.push(
            `experience[${idx}].startDate: locked start date "${baseEntry.startDate}" cannot be changed`
          );
        }
        if (!sameText(candEntry.endDate, baseEntry.endDate)) {
          lockedFieldViolations.push(
            `experience[${idx}].endDate: locked end date "${baseEntry.endDate}" cannot be changed`
          );
        }
        if (Boolean(candEntry.current) !== Boolean(baseEntry.current)) {
          lockedFieldViolations.push(
            `experience[${idx}].current: locked current-role flag (${Boolean(baseEntry.current)}) cannot be changed`
          );
        }

        const verifiedBullets =
          onePageTarget &&
          candEntry.bullets.length > 0 &&
          candEntry.bullets.length <= baseEntry.bullets.length
            ? candEntry.bullets
                .filter((b): b is string => typeof b === "string" && Boolean(b.trim()))
                .map((candBullet, bIdx) =>
                  checkUnit(
                    `experience[${idx}].bullets[${bIdx}]`,
                    baseEntry.bullets[bIdx] ?? baseEntry.bullets[0] ?? "",
                    candBullet
                  ).text
                )
            : baseEntry.bullets.map((baseBullet, bIdx) => {
                const candBullet = candEntry.bullets[bIdx];
                if (typeof candBullet !== "string" || !candBullet.trim()) {
                  return baseBullet;
                }
                return checkUnit(
                  `experience[${idx}].bullets[${bIdx}]`,
                  baseBullet,
                  candBullet
                ).text;
              });

        // Always restore ALL locked identity fields strictly from baseEntry
        return {
          id: baseEntry.id,
          title: baseEntry.title,
          company: baseEntry.company,
          location: baseEntry.location,
          startDate: baseEntry.startDate,
          endDate: baseEntry.endDate,
          current: baseEntry.current,
          bullets: verifiedBullets,
        };
      }
    );
  }

  // 6. Projects section — HARD-LOCK project identity (name, role, dates, url)
  if (allowedSections.has("projects") && candidateStructured.projects.length > 0) {
    if (candidateStructured.projects.length !== baseStructured.projects.length) {
      lockedFieldViolations.push(
        `projects: entry count cannot change (expected ${baseStructured.projects.length}, got ${candidateStructured.projects.length})`
      );
    }

    sanitized.projects = baseStructured.projects.map(
      (baseProj, idx): StructuredProjectEntry => {
        const candProj =
          candidateStructured.projects.find(
            (p) => p.id && baseProj.id && p.id === baseProj.id
          ) ?? candidateStructured.projects[idx];

        if (!candProj) {
          return { ...baseProj, bullets: [...baseProj.bullets] };
        }

        if (!sameText(candProj.name, baseProj.name)) {
          lockedFieldViolations.push(
            `projects[${idx}].name: locked project name "${baseProj.name}" cannot be changed`
          );
        }
        if (!sameText(candProj.role, baseProj.role)) {
          lockedFieldViolations.push(
            `projects[${idx}].role: locked project role cannot be changed`
          );
        }
        if (!sameText(candProj.startDate, baseProj.startDate)) {
          lockedFieldViolations.push(
            `projects[${idx}].startDate: locked project start date "${baseProj.startDate ?? ""}" cannot be changed`
          );
        }
        if (!sameText(candProj.endDate, baseProj.endDate)) {
          lockedFieldViolations.push(
            `projects[${idx}].endDate: locked project end date "${baseProj.endDate ?? ""}" cannot be changed`
          );
        }
        if (!sameText(candProj.url, baseProj.url)) {
          lockedFieldViolations.push(
            `projects[${idx}].url: locked project URL cannot be changed`
          );
        }

        const verifiedBullets =
          onePageTarget &&
          candProj.bullets.length > 0 &&
          candProj.bullets.length <= baseProj.bullets.length
            ? candProj.bullets
                .filter((b): b is string => typeof b === "string" && Boolean(b.trim()))
                .map((candBullet, bIdx) =>
                  checkUnit(
                    `projects[${idx}].bullets[${bIdx}]`,
                    baseProj.bullets[bIdx] ?? baseProj.bullets[0] ?? "",
                    candBullet
                  ).text
                )
            : baseProj.bullets.map((baseBullet, bIdx) => {
                const candBullet = candProj.bullets[bIdx];
                if (typeof candBullet !== "string" || !candBullet.trim()) {
                  return baseBullet;
                }
                return checkUnit(
                  `projects[${idx}].bullets[${bIdx}]`,
                  baseBullet,
                  candBullet
                ).text;
              });

        return {
          ...baseProj,
          bullets: verifiedBullets,
        };
      }
    );
  }

  for (const lv of lockedFieldViolations) {
    violations.push(lv);
  }

  const hasHardErrors =
    lockedFieldViolations.length > 0 ||
    bulletWarnings.some((w) => w.severity === "error");

  return {
    passed: !hasHardErrors,
    sanitizedStructured: sanitized,
    lockedFieldViolations,
    bulletWarnings,
    violations,
  };
}
