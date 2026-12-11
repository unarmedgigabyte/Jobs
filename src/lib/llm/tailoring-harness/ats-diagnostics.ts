/**
 * Deterministic ($0-LLM) ATS Sub-Scores & Combined Tailoring Harness Diagnostics Snapshot.
 * Ported & adapted from `srbhr/Resume-Matcher` (`services/ats.py`) and combined with
 * FlowFRU's canonical 4-axis Match Score (`src/lib/scoring.ts`).
 */

import {
  evaluateUnifiedJobMatch,
  matcherHasSkillOrAlias,
  type ScoringOptions,
} from "@/lib/scoring";
import { createSkillMatcher, hasSkillToken } from "@/lib/skill-match";
import { serializeStructuredResumeToMarkdown } from "@/lib/structured-resume";
import type { JobPosting, ResumeProfile, StructuredResumeContent } from "@/lib/types";
import type { KeywordChecklistSummary } from "../tailoring-engine";
import { computeWritingReport } from "./writing-quality";
import type {
  AtsDiagnostics,
  AtsSubScores,
  HarnessDiagnosticsSnapshot,
} from "./types";

export const ATS_WEIGHTS = {
  keywordMatch: 0.4,
  skillsCoverage: 0.2,
  titleMatch: 0.15,
  sectionCompleteness: 0.15,
  dateConsistency: 0.1,
} as const;

const TITLE_STOPWORDS = new Set([
  "a",
  "an",
  "and",
  "the",
  "of",
  "for",
  "in",
  "to",
  "at",
  "&",
  "de",
  "del",
  "la",
  "el",
  "y",
]);

const YEAR_PATTERN = "(?:19|20)\\d{2}";
const MONTH_PATTERN =
  "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";

const DATE_STYLE_RE = new RegExp(
  `(?<iso>\\b${YEAR_PATTERN}[-/]\\d{1,2}\\b)` +
    `|(?<numeric>\\b\\d{1,2}[/.-]${YEAR_PATTERN}\\b)` +
    `|(?<nameYear>\\b${MONTH_PATTERN}\\.?,?\\s+${YEAR_PATTERN}\\b)` +
    `|(?<nameShortYear>\\b${MONTH_PATTERN}\\.?\\s+'\\d{2}\\b)` +
    `|(?<year>\\b${YEAR_PATTERN}\\b)`,
  "gi"
);

function extractTitleTokens(text: string): Set<string> {
  const tokens = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return new Set(tokens.filter((t) => !TITLE_STOPWORDS.has(t)));
}

export function computeTitleMatch(
  structured: StructuredResumeContent,
  jobTitle?: string | null,
  headline?: string | null
): number | null {
  const role = (jobTitle ?? "").trim();
  if (!role) return null;

  const effectiveHeadline = (
    headline?.trim() ||
    structured.experience[0]?.title ||
    ""
  ).trim();
  const summary = structured.summary ?? "";

  if (effectiveHeadline && hasSkillToken(effectiveHeadline, role)) {
    return 100;
  }
  if (summary && hasSkillToken(summary, role)) {
    return 75;
  }

  const roleTokens = extractTitleTokens(role);
  if (roleTokens.size === 0) return 0;

  const headlineTokens = extractTitleTokens(
    `${effectiveHeadline} ${summary.slice(0, 140)}`
  );
  let matched = 0;
  for (const token of roleTokens) {
    if (headlineTokens.has(token)) matched += 1;
  }
  return Math.round((matched / roleTokens.size) * 50 * 10) / 10;
}

export function computeSectionCompleteness(
  structured: StructuredResumeContent
): number {
  const hasContact = Boolean(
    structured.contact.email?.trim() || structured.contact.phone?.trim()
  );
  const sections = [
    hasContact,
    Boolean(structured.summary?.trim()),
    structured.experience.length > 0,
    structured.education.length > 0,
    structured.skills.length > 0,
  ];
  const present = sections.filter(Boolean).length;
  return Math.round((present / sections.length) * 100);
}

export function computeDateConsistency(
  structured: StructuredResumeContent
): number | null {
  const rawDates: string[] = [];
  for (const exp of structured.experience) {
    if (exp.startDate) rawDates.push(exp.startDate);
    if (exp.endDate && !/^(?:present|current|actual)$/i.test(exp.endDate.trim())) {
      rawDates.push(exp.endDate);
    }
  }
  for (const edu of structured.education) {
    if (edu.startDate) rawDates.push(edu.startDate);
    if (edu.endDate) rawDates.push(edu.endDate);
  }

  const styleCounts: Record<string, number> = {};
  for (const value of rawDates) {
    DATE_STYLE_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = DATE_STYLE_RE.exec(value)) !== null) {
      const groups = match.groups ?? {};
      const style = Object.keys(groups).find((k) => groups[k] !== undefined);
      if (style) {
        styleCounts[style] = (styleCounts[style] ?? 0) + 1;
      }
    }
  }

  const counts = Object.values(styleCounts);
  const total = counts.reduce((acc, c) => acc + c, 0);
  if (total < 2) return null;

  const dominant = Math.max(...counts);
  return Math.round((dominant / total) * 1000) / 10;
}

export function computeKeywordCoveragePct(
  checklist: KeywordChecklistSummary
): number {
  if (checklist.allKeywords.length === 0) return 100;
  return Math.round(
    (checklist.presentKeywords.length / checklist.allKeywords.length) * 100
  );
}

export function computeAtsDiagnostics(
  structured: StructuredResumeContent,
  job: Partial<JobPosting>,
  checklist: KeywordChecklistSummary,
  headline?: string | null,
  parsedSkills?: readonly string[]
): AtsDiagnostics {
  const keywordMatch = computeKeywordCoveragePct(checklist);

  const requiredSkills = (job.requiredSkills ?? []).filter(Boolean);
  const fullText = serializeStructuredResumeToMarkdown(structured);
  const mergedSkills = Array.from(
    new Set([
      ...(Array.isArray(parsedSkills) ? parsedSkills : []),
      ...structured.skills,
    ])
  );
  const mergedSkillsSet = new Set(mergedSkills.map((s) => s.trim().toLowerCase()));
  const skillsCorpusMatcher = createSkillMatcher(
    `${fullText}\n${mergedSkills.join("\n")}`
  );

  let skillsCoverage = keywordMatch;
  if (requiredSkills.length > 0) {
    const matchedCount = requiredSkills.filter((skill) => {
      const lower = skill.trim().toLowerCase();
      return (
        mergedSkillsSet.has(lower) ||
        matcherHasSkillOrAlias(skillsCorpusMatcher, skill)
      );
    }).length;
    skillsCoverage = Math.round((matchedCount / requiredSkills.length) * 100);
  }

  const titleMatch = computeTitleMatch(structured, job.title, headline);
  const sectionCompleteness = computeSectionCompleteness(structured);
  const dateConsistency = computeDateConsistency(structured);

  const subScores: AtsSubScores = {
    keywordMatch,
    skillsCoverage,
    titleMatch,
    sectionCompleteness,
    dateConsistency,
  };

  let weightedSum = 0;
  let totalWeight = 0;
  for (const [key, weight] of Object.entries(ATS_WEIGHTS) as Array<
    [keyof AtsSubScores, number]
  >) {
    const val = subScores[key];
    if (val !== null) {
      weightedSum += val * weight;
      totalWeight += weight;
    }
  }
  const overallScore =
    totalWeight > 0 ? Math.round((weightedSum / totalWeight) * 10) / 10 : 0;

  const recommendations: string[] = [];
  if (titleMatch !== null && titleMatch < 75 && job.title) {
    recommendations.push(
      `Align your summary positioning with "${job.title}" while keeping past job titles strictly factual.`
    );
  }
  if (keywordMatch < 60 && checklist.missingKeywords.length > 0) {
    recommendations.push(
      `Tick only genuine keyword gaps in the Keyword Checklist: ${checklist.missingKeywords.slice(0, 5).join(", ")}.`
    );
  }
  if (sectionCompleteness < 100) {
    recommendations.push(
      "Ensure Contact, Summary, Work Experience, Education, and Skills are all populated."
    );
  }
  if (dateConsistency !== null && dateConsistency < 100) {
    recommendations.push(
      'Use one consistent date format across experience and education (e.g. "Jan 2022").'
    );
  }

  return {
    overallScore,
    subScores,
    recommendations,
  };
}

/**
 * Computes the complete $0-LLM before/after diagnostics snapshot for the unified
 * Tailoring Harness:
 * - 4-axis Match Score (`scoring.ts`)
 * - JD Keyword Coverage % (`buildKeywordChecklist`)
 * - Writing & Impact Quality Score (`writing-quality.ts`)
 * - ATS Sub-Scores (`ats-diagnostics.ts`)
 */
export function computeHarnessDiagnosticsSnapshot(params: {
  structured: StructuredResumeContent;
  markdown?: string;
  profileMeta: Pick<ResumeProfile, "id" | "name" | "targetRole"> & {
    parsedSkills?: string[];
  };
  job: Partial<JobPosting>;
  scoringOptions?: ScoringOptions;
  extraKeywords?: readonly string[];
  language?: string;
}): HarnessDiagnosticsSnapshot {
  const {
    structured,
    profileMeta,
    job,
    scoringOptions,
    extraKeywords,
    language = "en",
  } = params;

  const effectiveMarkdown =
    params.markdown?.trim() || serializeStructuredResumeToMarkdown(structured);
  const parsedSkills = Array.from(
    new Set([
      ...(Array.isArray(profileMeta.parsedSkills) ? profileMeta.parsedSkills : []),
      ...structured.skills,
    ])
  );

  const ephemeralProfile: ResumeProfile = {
    id: profileMeta.id,
    name: profileMeta.name,
    targetRole: profileMeta.targetRole,
    content: effectiveMarkdown,
    structuredContent: structured,
    parsedSkills,
    updatedAt: new Date().toISOString(),
  };

  const mergedExtraKeywords = [
    ...(scoringOptions?.extraKeywords ?? []),
    ...(extraKeywords ?? []),
  ];
  const effectiveScoringOptions: ScoringOptions | undefined =
    scoringOptions || mergedExtraKeywords.length > 0
      ? {
          ...scoringOptions,
          ...(mergedExtraKeywords.length > 0
            ? { extraKeywords: mergedExtraKeywords }
            : {}),
        }
      : undefined;

  const unified = evaluateUnifiedJobMatch(
    ephemeralProfile,
    job,
    effectiveScoringOptions
  );
  const keywordCoveragePct = computeKeywordCoveragePct(unified.checklist);
  const writingReport = computeWritingReport(structured, language);
  const ats = computeAtsDiagnostics(
    structured,
    job,
    unified.checklist,
    profileMeta.targetRole,
    parsedSkills
  );

  return {
    matchScore: unified.matchScore,
    breakdown: unified.breakdown,
    checklist: unified.checklist,
    keywordCoveragePct,
    writingReport,
    ats,
  };
}
