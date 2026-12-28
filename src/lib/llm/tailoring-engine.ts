import type {
  CloudResumeProfile,
  JobPosting,
  ResumeProfile,
} from "@/lib/types";
import { createSkillMatcher, type SkillTextMatcher } from "@/lib/skill-match";
import {
  extractClassifiedJobKeywords,
  extractJobKeywords,
  matcherHasSkillOrAlias,
} from "@/lib/scoring";
import {
  createCloudResumeProfile,
  updateCloudResumeProfile,
} from "@/lib/resume-profiles-client";
import { callLLM } from "./client";
import type { LLMProvider } from "./types";

export interface TailoredBulletDiff {
  id: string;
  section: string;
  original: string;
  rewritten: string;
  reason: string;
  accepted?: boolean;
  edited?: boolean;
}

export interface KeywordChecklistSummary {
  allKeywords: string[];
  presentKeywords: string[];
  missingKeywords: string[];
  requiredPresentKeywords?: string[];
  requiredMissingKeywords?: string[];
  preferredPresentKeywords?: string[];
  preferredMissingKeywords?: string[];
  coverageScore: number; // 0-100
}

export interface TailoringAnalysisResult {
  matchScore: number; // 0-100
  presentKeywords: string[];
  missingKeywords: string[];
  selectedKeywords: string[];
  strengths: string[];
  bulletModifications: TailoredBulletDiff[];
  rawText?: string;
  analysisTimestamp?: string;
  jobTitle?: string;
  company?: string;
}

export interface TailoringEngineParams {
  profile: ResumeProfile;
  job: Partial<JobPosting>;
  /**
   * Candidate-verified missing keywords explicitly ticked in the Keyword Checklist.
   * Unchecked keywords MUST NEVER be passed into the prompt.
   */
  selectedKeywords: string[];
  additionalNotes?: string;
  provider?: LLMProvider;
  model?: string;
  onePageTarget?: boolean;
}

function addUniqueKeyword(target: string[], seenLower: Set<string>, raw: string): void {
  const cleaned = raw.trim();
  if (!cleaned) return;
  const key = cleaned.toLowerCase();
  if (seenLower.has(key)) return;
  seenLower.add(key);
  target.push(cleaned);
}

/**
 * Extracts canonical technical skills and domain keywords from a Job Posting
 * via FlowFRU's single unified extractor (`extractJobKeywords` in `scoring.ts`).
 */
export function extractKeywordsFromJob(
  job: Partial<JobPosting>,
  options?: { extraKeywords?: readonly string[] }
): string[] {
  return extractJobKeywords(job, options);
}

function resumeHasKeyword(
  resumeMatcher: SkillTextMatcher,
  parsedSkillsSet: Set<string>,
  parsedSkillsMatcher: SkillTextMatcher,
  keyword: string
): boolean {
  const lower = keyword.trim().toLowerCase();
  if (parsedSkillsSet.has(lower)) {
    return true;
  }
  if (matcherHasSkillOrAlias(parsedSkillsMatcher, keyword)) {
    return true;
  }
  return matcherHasSkillOrAlias(resumeMatcher, keyword);
}

/**
 * Compares extracted Job Posting keywords against the Active Resume using
 * token-boundary matching (`hasSkillToken`), returning already-present skills
 * and missing skills to populate the interactive Keyword Checklist.
 */
export function buildKeywordChecklist(
  profile: Pick<ResumeProfile, "content" | "parsedSkills"> & {
    structuredContent?: ResumeProfile["structuredContent"];
  },
  job: Partial<JobPosting>,
  options?: { extraKeywords?: readonly string[] }
): KeywordChecklistSummary {
  const classified = extractClassifiedJobKeywords(job, options);
  const allKeywords = classified.allKeywords;
  if (allKeywords.length === 0) {
    return {
      allKeywords: [],
      presentKeywords: [],
      missingKeywords: [],
      requiredPresentKeywords: [],
      requiredMissingKeywords: [],
      preferredPresentKeywords: [],
      preferredMissingKeywords: [],
      coverageScore: 100,
    };
  }

  const preferredLower = new Set(
    classified.preferredKeywords.map((kw) => kw.toLowerCase())
  );

  const content = profile.content || "";
  const structuredSkills = Array.isArray(profile.structuredContent?.skills)
    ? profile.structuredContent.skills
    : [];
  const parsedSkills = Array.from(
    new Set([
      ...(Array.isArray(profile.parsedSkills) ? profile.parsedSkills : []),
      ...structuredSkills,
    ])
  );
  const parsedSkillsSet = new Set(parsedSkills.map((s) => s.trim().toLowerCase()));
  const parsedSkillsMatcher = createSkillMatcher(parsedSkills.join("\n"));
  const resumeMatcher = createSkillMatcher(content);

  const presentKeywords: string[] = [];
  const missingKeywords: string[] = [];
  const requiredPresentKeywords: string[] = [];
  const requiredMissingKeywords: string[] = [];
  const preferredPresentKeywords: string[] = [];
  const preferredMissingKeywords: string[] = [];

  for (const kw of allKeywords) {
    const isPreferred = preferredLower.has(kw.toLowerCase());
    if (resumeHasKeyword(resumeMatcher, parsedSkillsSet, parsedSkillsMatcher, kw)) {
      presentKeywords.push(kw);
      if (isPreferred) preferredPresentKeywords.push(kw);
      else requiredPresentKeywords.push(kw);
    } else {
      missingKeywords.push(kw);
      if (isPreferred) preferredMissingKeywords.push(kw);
      else requiredMissingKeywords.push(kw);
    }
  }

  const coverageScore = Math.round(
    (presentKeywords.length / Math.max(1, allKeywords.length)) * 100
  );

  return {
    allKeywords,
    presentKeywords,
    missingKeywords,
    requiredPresentKeywords,
    requiredMissingKeywords,
    preferredPresentKeywords,
    preferredMissingKeywords,
    coverageScore: Math.min(100, Math.max(0, coverageScore)),
  };
}

/**
 * Returns true when every missing keyword in the Keyword Checklist is currently selected.
 */
export function areAllMissingKeywordsSelected(
  missingKeywords: readonly string[],
  selectedKeywords: readonly string[]
): boolean {
  if (missingKeywords.length === 0) return false;
  const selectedSet = new Set(selectedKeywords);
  return missingKeywords.every((kw) => selectedSet.has(kw));
}

/**
 * Toggles all missing keywords in the Keyword Checklist:
 * clears all when all missing keywords are already selected, otherwise selects all.
 */
export function toggleAllMissingKeywords(
  missingKeywords: readonly string[],
  selectedKeywords: readonly string[]
): string[] {
  if (missingKeywords.length === 0) return [];
  return areAllMissingKeywordsSelected(missingKeywords, selectedKeywords)
    ? []
    : [...missingKeywords];
}

export interface AddCustomKeywordInput {
  rawKeyword: string;
  customKeywords: readonly string[];
  existingMissingKeywords: readonly string[];
  existingPresentKeywords: readonly string[];
  selectedKeywords: readonly string[];
}

export interface AddCustomKeywordResult {
  keyword: string;
  added: boolean;
  customKeywords: string[];
  selectedKeywords: string[];
}

/**
 * Normalizes and adds a candidate-supplied custom keyword to the Keyword Checklist,
 * deduplicating case-insensitively against existing extracted/custom keywords and
 * automatically ticking the keyword so it flows into tailoring immediately.
 */
export function addCustomKeywordToSelection(
  input: AddCustomKeywordInput
): AddCustomKeywordResult | null {
  const cleaned = input.rawKeyword.replace(/\s+/g, " ").trim().slice(0, 60);
  if (!cleaned) return null;

  const lower = cleaned.toLowerCase();

  const existingPresent = input.existingPresentKeywords.find(
    (kw) => kw.trim().toLowerCase() === lower
  );
  if (existingPresent) {
    return {
      keyword: existingPresent,
      added: false,
      customKeywords: [...input.customKeywords],
      selectedKeywords: [...input.selectedKeywords],
    };
  }

  const existingMissing = input.existingMissingKeywords.find(
    (kw) => kw.trim().toLowerCase() === lower
  );
  const existingCustom = input.customKeywords.find(
    (kw) => kw.trim().toLowerCase() === lower
  );
  const canonical = existingMissing ?? existingCustom ?? cleaned;

  const nextCustom =
    existingMissing || existingCustom
      ? [...input.customKeywords]
      : [...input.customKeywords, canonical];

  const alreadySelected = input.selectedKeywords.some(
    (kw) => kw.trim().toLowerCase() === canonical.toLowerCase()
  );
  const nextSelected = alreadySelected
    ? [...input.selectedKeywords]
    : [...input.selectedKeywords, canonical];

  return {
    keyword: canonical,
    added: !existingMissing && !existingCustom,
    customKeywords: nextCustom,
    selectedKeywords: nextSelected,
  };
}

/**
 * Parses markdown into sections and bullet points.
 */
export function extractBulletsFromMarkdown(
  markdown: string
): Array<{ section: string; bullet: string }> {
  const lines = markdown.split("\n");
  const bullets: Array<{ section: string; bullet: string }> = [];
  let currentSection = "Experience";

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("#")) {
      currentSection = trimmed.replace(/^#+\s*/, "").replace(/\*|_/g, "");
    } else if (trimmed.startsWith("-") || trimmed.startsWith("*")) {
      const cleanBullet = trimmed.replace(/^[-*]\s+/, "").trim();
      if (cleanBullet.length > 10) {
        bullets.push({ section: currentSection, bullet: cleanBullet });
      }
    }
  }

  return bullets;
}

/**
 * Single canonical prompt builder for FlowFRU Tailoring Sessions.
 *
 * Truthfulness contract (ADR-0003):
 * - Injects ONLY candidate-ticked keywords from the Keyword Checklist.
 * - NEVER injects unchecked missing keywords into the prompt.
 * - Instructs the model to never fabricate or claim unverified skills.
 */
export function buildTailoringPrompt(params: TailoringEngineParams): string {
  const { profile, job, selectedKeywords, additionalNotes, onePageTarget } = params;

  const checklist = buildKeywordChecklist(profile, job);
  const verifiedTickedKeywords: string[] = [];
  const seen = new Set<string>();
  for (const kw of selectedKeywords) {
    if (typeof kw === "string") addUniqueKeyword(verifiedTickedKeywords, seen, kw);
  }

  const verifiedSkillsSection =
    verifiedTickedKeywords.length > 0
      ? `The candidate explicitly confirmed they genuinely possess the following additional skills from the Keyword Checklist. Incorporate ONLY these verified skills where authentically supported by their experience:\n- ${verifiedTickedKeywords.join(", ")}`
      : "No additional missing keywords were checked by the candidate. Do NOT introduce any new skills missing from the base resume — strictly optimize phrasing, clarity, and Google XYZ impact using only skills already present in the base resume.";

  const presentSkillsLine =
    checklist.presentKeywords.length > 0
      ? `- **Skills Already Evidenced in Base Resume:** ${checklist.presentKeywords.join(", ")}\n`
      : "";

  return `You are an Executive ATS Resume Strategist and Career Optimization Coach.

Your task is to tailor bullet points from the candidate's base Resume Profile to align phrasing and measurable impact with the target Job Posting.

### STRICT TRUTHFULNESS GUARDRAILS (NEVER FABRICATE SKILLS):
1. Never invent companies, titles, dates, degrees, certifications, metrics, or skills that are not supported by the candidate's base resume or explicitly confirmed below.
2. If a skill or tool appears in the Job Description but is NOT in the candidate's base resume AND NOT in the Candidate-Verified Skills list below, DO NOT fabricate, claim, or add it.
3. Preserve all factual accuracy, including Spanish diacritics, proper nouns, and exact technical identifiers.
4. Apply the **Google XYZ Impact Formula** ("Accomplished [X], as measured by [Y], by doing [Z]") to strengthen existing bullets without inventing fake numbers.

---

### TARGET JOB POSTING:
- **Title:** ${job.title || "Target Role"}
- **Company:** ${job.company || "Target Company"}
${job.location ? `- **Location:** ${job.location}\n` : ""}${presentSkillsLine}
### CANDIDATE-VERIFIED KEYWORDS TO INCORPORATE (FROM KEYWORD CHECKLIST):
${verifiedSkillsSection}

### TARGET JOB DESCRIPTION:
\`\`\`
${job.description?.trim() || "Use the target title and candidate-verified skills above."}
\`\`\`

---

### CANDIDATE'S BASE RESUME PROFILE (${profile.name}):
\`\`\`markdown
${profile.content.trim()}
\`\`\`
${additionalNotes?.trim() ? `\n### CANDIDATE'S FOCUS NOTES:\n${additionalNotes.trim()}\n` : ""}${
  onePageTarget
    ? `\n### ONE-PAGE BUDGET:\nKeep every rewritten bullet concise (1-2 lines, ~16-24 words max) so the tailored Resume Profile fits cleanly onto 1 page.\n`
    : ""
}
---

### REQUIRED OUTPUT FORMAT:
Respond with a single valid JSON object inside a \`\`\`json\`\`\` code block matching this exact schema:

\`\`\`json
{
  "matchScore": 85,
  "strengths": [
    "Concise alignment strength 1",
    "Concise alignment strength 2"
  ],
  "bulletModifications": [
    {
      "section": "Professional Experience - Company Name",
      "original": "Exact original bullet text from the base resume (without leading dash)",
      "rewritten": "Tailored bullet text grounded strictly in real experience and candidate-verified skills",
      "reason": "Brief Google XYZ rationale explaining how this improves alignment honestly"
    }
  ]
}
\`\`\`
`;
}

/**
 * Parses structured JSON bullet modifications from the LLM's response.
 * Never fabricates synthetic local bullet rewrites on parse failure.
 */
export function parseTailoringResponse(
  rawText: string,
  baseProfile?: ResumeProfile,
  job?: Partial<JobPosting>,
  selectedKeywords: string[] = []
): TailoringAnalysisResult {
  const checklist =
    baseProfile && job ? buildKeywordChecklist(baseProfile, job) : null;

  try {
    // 1. Check for ```json ... ``` codeblocks
    const jsonBlockRegex = /```(?:json)?\s*([\s\S]*?)\s*```/g;
    let match: RegExpExecArray | null;
    while ((match = jsonBlockRegex.exec(rawText)) !== null) {
      const codeContent = match[1].trim();
      try {
        const parsed = JSON.parse(codeContent);
        if (parsed && typeof parsed === "object") {
          return normalizeParsedAnalysis(
            parsed,
            checklist,
            selectedKeywords,
            job,
            rawText
          );
        }
      } catch {
        // continue to next block
      }
    }

    // 2. Direct JSON object with bulletModifications
    const directObjMatch = rawText.match(/\{[\s\S]*"bulletModifications"[\s\S]*\}/);
    if (directObjMatch) {
      try {
        const parsed = JSON.parse(directObjMatch[0]);
        if (parsed && typeof parsed === "object") {
          return normalizeParsedAnalysis(
            parsed,
            checklist,
            selectedKeywords,
            job,
            rawText
          );
        }
      } catch {
        // continue
      }
    }

    // 3. Direct JSON array of diff objects
    const directArrayMatch = rawText.match(/\[\s*\{[\s\S]*"original"[\s\S]*\}\s*\]/);
    if (directArrayMatch) {
      try {
        const parsedArray = JSON.parse(directArrayMatch[0]);
        if (Array.isArray(parsedArray)) {
          return normalizeParsedAnalysis(
            { bulletModifications: parsedArray },
            checklist,
            selectedKeywords,
            job,
            rawText
          );
        }
      } catch {
        // continue
      }
    }
  } catch (err) {
    console.warn("Could not parse JSON analysis from LLM output:", err);
  }

  return {
    matchScore: checklist?.coverageScore ?? 0,
    presentKeywords: checklist?.presentKeywords ?? [],
    missingKeywords: checklist?.missingKeywords ?? [],
    selectedKeywords,
    strengths: [],
    bulletModifications: [],
    rawText,
    analysisTimestamp: new Date().toISOString(),
    jobTitle: job?.title,
    company: job?.company,
  };
}

function normalizeParsedAnalysis(
  parsed: Record<string, unknown>,
  checklist: KeywordChecklistSummary | null,
  selectedKeywords: string[],
  job?: Partial<JobPosting>,
  rawText?: string
): TailoringAnalysisResult {
  const rawScore =
    typeof parsed.matchScore === "number" && Number.isFinite(parsed.matchScore)
      ? parsed.matchScore
      : checklist?.coverageScore ?? 75;
  const matchScore = Math.max(0, Math.min(100, Math.round(rawScore)));

  const strengths: string[] = Array.isArray(parsed.strengths)
    ? parsed.strengths.filter((s): s is string => typeof s === "string" && s.trim().length > 0)
    : [];

  const rawBullets = Array.isArray(parsed.bulletModifications)
    ? parsed.bulletModifications
    : Array.isArray(parsed.diffEntries)
      ? parsed.diffEntries
      : [];

  const bulletModifications: TailoredBulletDiff[] = rawBullets
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
    .map((item, idx) => ({
      id: `diff_${idx + 1}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      section:
        typeof item.section === "string" && item.section.trim()
          ? item.section.trim()
          : "Experience",
      original: typeof item.original === "string" ? item.original.trim() : "",
      rewritten: typeof item.rewritten === "string" ? item.rewritten.trim() : "",
      reason:
        typeof item.reason === "string" && item.reason.trim()
          ? item.reason.trim()
          : "Google XYZ alignment grounded in verified experience.",
      accepted: false,
      edited: false,
    }))
    .filter((diff) => diff.original.length > 0 && diff.rewritten.length > 0);

  return {
    matchScore,
    presentKeywords: checklist?.presentKeywords ?? [],
    missingKeywords: checklist?.missingKeywords ?? [],
    selectedKeywords,
    strengths,
    bulletModifications,
    rawText,
    analysisTimestamp: new Date().toISOString(),
    jobTitle: job?.title,
    company: job?.company,
  };
}

/**
 * Runs a single BYOK Tailoring Session through the authenticated server proxy.
 */
export async function runTailoringSession(
  params: TailoringEngineParams,
  fetchImpl: typeof fetch = fetch
): Promise<TailoringAnalysisResult> {
  const prompt = buildTailoringPrompt(params);

  const response = await callLLM(
    {
      provider: params.provider,
      model: params.model,
      messages: [{ role: "user", content: prompt }],
      systemPrompt:
        "You are an honest, precision ATS resume tailoring assistant. Return only valid JSON following the requested schema. Never fabricate skills that are neither in the base resume nor in the candidate-verified Keyword Checklist.",
      temperature: 0.35,
    },
    fetchImpl
  );

  return parseTailoringResponse(
    response.content,
    params.profile,
    params.job,
    params.selectedKeywords
  );
}

/**
 * Applies accepted bullet modifications directly to the resume markdown text.
 */
export function applyDiffsToResumeContent(
  resumeContent: string,
  diffs: TailoredBulletDiff[]
): string {
  let updatedContent = resumeContent;

  for (const diff of diffs) {
    if (!diff.accepted) continue;

    const orig = diff.original.trim();
    const replacement = diff.rewritten.trim();
    if (!orig || !replacement) continue;

    // 1. Direct exact replacement
    if (updatedContent.includes(orig)) {
      updatedContent = updatedContent.replace(orig, replacement);
      continue;
    }

    // 2. Line-by-line matching with bullet prefix stripping (- or *)
    const lines = updatedContent.split("\n");
    let matched = false;

    const nextLines = lines.map((line) => {
      if (matched) return line;
      const cleanLine = line.trim().replace(/^[-*]\s+/, "").trim();
      if (
        cleanLine === orig ||
        cleanLine.startsWith(orig) ||
        orig.startsWith(cleanLine)
      ) {
        matched = true;
        const prefixMatch = line.match(/^(\s*[-*]\s+)/);
        const prefix = prefixMatch ? prefixMatch[1] : "- ";
        return `${prefix}${replacement}`;
      }
      return line;
    });

    if (matched) {
      updatedContent = nextLines.join("\n");
    }
  }

  return updatedContent;
}

/**
 * Merges accepted diffs into a Resume Profile and persists to Supabase `resume_profiles`
 * via `/api/resumes` (handling the 5-profile cap cleanly).
 */
export async function mergeAndSaveProfile({
  originalProfile,
  acceptedDiffs,
  overrideContent,
  jobTitle,
  company,
  asNewProfile = false,
  customName,
}: {
  originalProfile: ResumeProfile;
  acceptedDiffs: TailoredBulletDiff[];
  overrideContent?: string;
  jobTitle?: string;
  company?: string;
  asNewProfile?: boolean;
  customName?: string;
}): Promise<CloudResumeProfile> {
  const tailoredContent =
    overrideContent ??
    applyDiffsToResumeContent(originalProfile.content, acceptedDiffs);

  if (asNewProfile) {
    const targetLabel = company
      ? company.trim()
      : jobTitle
        ? jobTitle.trim()
        : "Tailored";
    const newName =
      customName?.trim() || `${originalProfile.name} (${targetLabel})`;
    const created = await createCloudResumeProfile({
      name: newName,
      targetRole: jobTitle || originalProfile.targetRole,
      content: tailoredContent,
      isActive: true,
    });
    return created.profile;
  }

  const updated = await updateCloudResumeProfile(originalProfile.id, {
    targetRole: jobTitle || originalProfile.targetRole,
    content: tailoredContent,
  });

  return updated.profile;
}
