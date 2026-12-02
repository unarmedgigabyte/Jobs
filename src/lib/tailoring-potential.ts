/**
 * Deterministic ($0-LLM) Job Feed Tailoring Potential calculator (ADR-0006).
 *
 * Primary Match Score ALWAYS stays strictly honest to the candidate's Active Resume PDF.
 * When `verified` Career Memory covers skills missing from the Active Resume, this module
 * computes the secondary `+X% with Career Memory` delta and surfaces those covered skills
 * for pre-highlighting in the Keyword Checklist.
 */

import type { CareerMemoryRecord } from "@/lib/career-memory-types";
import {
  computeMultidimensionalMatchScore,
  type ScoringOptions,
} from "@/lib/scoring";
import { createSkillMatcher } from "@/lib/skill-match";
import type {
  JobPosting,
  MultidimensionalScoreBreakdown,
  ResumeProfile,
  TailoringPotentialSummary,
} from "@/lib/types";

export interface TailoringPotentialResult extends TailoringPotentialSummary {
  primaryScore: number;
}

function buildMemorySearchCorpus(memory: CareerMemoryRecord): string {
  return [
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
}

/**
 * Returns which missing keywords from a job/checklist are substantiated by
 * `verified` Career Memory records (strictly ignoring `draft` memories).
 */
export function findCareerMemoryCoveredKeywords(
  missingKeywords: readonly string[],
  careerMemories: readonly CareerMemoryRecord[]
): {
  coveredSkills: string[];
  supportingMemoryIds: string[];
} {
  if (missingKeywords.length === 0 || careerMemories.length === 0) {
    return { coveredSkills: [], supportingMemoryIds: [] };
  }

  const verifiedMemories = careerMemories.filter(
    (m) => m.status === "verified"
  );
  if (verifiedMemories.length === 0) {
    return { coveredSkills: [], supportingMemoryIds: [] };
  }

  const compiledMemories = verifiedMemories.map((memory) => ({
    id: memory.id,
    skillSet: new Set(memory.skills.map((s) => s.trim().toLowerCase())),
    matcher: createSkillMatcher(buildMemorySearchCorpus(memory)),
  }));

  const coveredSkills: string[] = [];
  const seenSkills = new Set<string>();
  const supportingIds = new Set<string>();

  for (const rawSkill of missingKeywords) {
    const skill = rawSkill.trim();
    if (!skill) continue;
    const key = skill.toLowerCase();
    if (seenSkills.has(key)) continue;

    let matched = false;
    for (const mem of compiledMemories) {
      if (mem.skillSet.has(key) || mem.matcher.has(skill)) {
        matched = true;
        supportingIds.add(mem.id);
      }
    }
    if (matched) {
      seenSkills.add(key);
      coveredSkills.push(skill);
    }
  }

  return {
    coveredSkills,
    supportingMemoryIds: Array.from(supportingIds),
  };
}

/**
 * Computes honest primary Match Score (Active Resume only) and secondary
 * Tailoring Potential delta (`+X% with Career Memory`) when `verified`
 * Career Memory covers missing job skills. Never mutates `activeProfile`.
 */
export function computeTailoringPotential(
  activeProfile: ResumeProfile,
  job: Partial<JobPosting>,
  careerMemories: readonly CareerMemoryRecord[],
  scoringOptions?: ScoringOptions,
  precomputedPrimary?: MultidimensionalScoreBreakdown
): TailoringPotentialResult {
  const primaryBreakdown =
    precomputedPrimary ??
    computeMultidimensionalMatchScore(activeProfile, job, scoringOptions);
  const primaryScore = primaryBreakdown.overall;

  const missingSkills = primaryBreakdown.technicalSkills.missing;
  if (missingSkills.length === 0 || careerMemories.length === 0) {
    return {
      primaryScore,
      potentialScore: primaryScore,
      delta: 0,
      coveredMissingSkills: [],
      supportingMemoryIds: [],
    };
  }

  const { coveredSkills, supportingMemoryIds } = findCareerMemoryCoveredKeywords(
    missingSkills,
    careerMemories
  );

  if (coveredSkills.length === 0) {
    return {
      primaryScore,
      potentialScore: primaryScore,
      delta: 0,
      coveredMissingSkills: [],
      supportingMemoryIds: [],
    };
  }

  // Build an ephemeral augmented ResumeProfile without mutating activeProfile
  const existingParsedSkills = activeProfile.parsedSkills ?? [];
  const existingStructuredSkills = activeProfile.structuredContent?.skills ?? [];
  const augmentedSkills = Array.from(
    new Set([...existingParsedSkills, ...existingStructuredSkills, ...coveredSkills])
  );

  const virtualProfile: ResumeProfile = {
    ...activeProfile,
    parsedSkills: augmentedSkills,
    content: `${activeProfile.content}\n\nVerified Career Memory Skills: ${coveredSkills.join(", ")}`,
    ...(activeProfile.structuredContent
      ? {
          structuredContent: {
            ...activeProfile.structuredContent,
            skills: augmentedSkills,
          },
        }
      : {}),
  };

  const potentialBreakdown = computeMultidimensionalMatchScore(
    virtualProfile,
    job,
    scoringOptions
  );
  const delta = Math.max(0, potentialBreakdown.overall - primaryScore);
  const potentialScore = primaryScore + delta;

  return {
    primaryScore,
    potentialScore,
    delta,
    coveredMissingSkills: coveredSkills,
    supportingMemoryIds,
  };
}
