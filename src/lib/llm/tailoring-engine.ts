import type { ResumeProfile, CloudResumeProfile, JobPosting, CvDiffEntry } from "@/lib/types";
import { LLMConfig } from "./types";
import { callLLM } from "./client";
import { splitSkills } from "@/lib/scoring";
import {
  createCloudResumeProfile,
  updateCloudResumeProfile,
} from "@/lib/resume-profiles-client";

export interface TailoredBulletDiff {
  id: string;
  section: string;
  original: string;
  rewritten: string;
  reason: string; // Adheres to Google XYZ formula: Accomplished [X], as measured by [Y], by doing [Z]
  accepted?: boolean;
  edited?: boolean;
}

export interface TailoringAnalysisResult {
  matchScore: number; // 0-100
  presentKeywords: string[];
  missingKeywords: string[];
  strengths: string[];
  bulletModifications: TailoredBulletDiff[];
  fullTailoredContent?: string;
  rawText?: string;
  analysisTimestamp?: string;
  jobTitle?: string;
  company?: string;
}

export interface TailoringEngineParams {
  profile: ResumeProfile;
  job: Partial<JobPosting> & {
    title?: string;
    company?: string;
    description?: string;
    location?: string;
    keySkillsMatched?: string[];
    keySkillsMissing?: string[];
  };
  additionalNotes?: string;
  configOverride?: LLMConfig;
}

// Common industry keywords dictionary for high-precision extraction
const COMMON_DOMAIN_KEYWORDS = [
  "process optimization",
  "supply chain",
  "continuous improvement",
  "six sigma",
  "lean",
  "kaizen",
  "as9100",
  "iso 9001",
  "solidworks",
  "cad",
  "fea",
  "cfd",
  "ansys",
  "gd&t",
  "quality assurance",
  "quality control",
  "dfm",
  "dfa",
  "manufacturing",
  "root cause analysis",
  "aerospace",
  "agile",
  "scrum",
  "jira",
  "python",
  "sql",
  "tableau",
  "netsuite",
  "pmp",
  "project management",
  "vendor procurement",
  "kpi tracking",
  "sop",
  "cross-functional",
  "automation",
  "cnc machining",
  "injection molding",
  "3d printing",
  "prototyping",
  "tolerance analysis",
  "harmonic drive",
  "robotics",
  "optics",
  "electronics assembly",
];

/**
 * Extracts key domain skills and requirements from a job posting.
 */
export function extractKeywordsFromJob(job: Partial<JobPosting>): string[] {
  const extractedSet = new Set<string>();

  // Add explicit matched/missing skills
  if (job.keySkillsMatched && Array.isArray(job.keySkillsMatched)) {
    job.keySkillsMatched.forEach((s) => s && extractedSet.add(s.trim()));
  }
  if (job.keySkillsMissing && Array.isArray(job.keySkillsMissing)) {
    job.keySkillsMissing.forEach((s) => s && extractedSet.add(s.trim()));
  }

  const textToScan = `${job.title || ""} ${job.description || ""}`.toLowerCase();

  // Scan for domain keywords
  for (const kw of COMMON_DOMAIN_KEYWORDS) {
    if (textToScan.includes(kw.toLowerCase())) {
      // Capitalize nicely
      const formatted = kw
        .split(" ")
        .map((w) => (w.length <= 3 ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)))
        .join(" ");
      extractedSet.add(formatted);
    }
  }

  // If set is still empty, derive simple keywords from title
  if (extractedSet.size === 0 && job.title) {
    job.title
      .split(/[\s-/]+/)
      .filter((w) => w.length > 3)
      .forEach((w) => extractedSet.add(w));
  }

  return Array.from(extractedSet);
}

/**
 * Analyzes keyword alignment between CV markdown and target keywords.
 */
export function analyzeKeywords(
  resumeText: string,
  keywords: string[]
): { present: string[]; missing: string[]; score: number } {
  if (keywords.length === 0) {
    return { present: [], missing: [], score: 80 };
  }

  const textLower = resumeText.toLowerCase();
  const present: string[] = [];
  const missing: string[] = [];

  for (const kw of keywords) {
    const kwLower = kw.toLowerCase().trim();
    if (!kwLower) continue;

    // Check direct inclusion or word-boundary match
    if (textLower.includes(kwLower)) {
      present.push(kw);
    } else {
      missing.push(kw);
    }
  }

  const score = Math.round((present.length / Math.max(1, keywords.length)) * 100);
  return { present, missing, score: Math.min(100, Math.max(0, score)) };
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
 * Computes deterministic local keyword alignment and XYZ candidate diffs.
 * Used for instant preview, zero-cost manual mode, and offline fallback.
 */
export function computeLocalTailoringAnalysis(
  profile: ResumeProfile,
  job: Partial<JobPosting>,
  additionalNotes?: string
): TailoringAnalysisResult {
  const allKeywords = extractKeywordsFromJob(job);
  const { present, missing, score } = analyzeKeywords(profile.content, allKeywords);
  const extractedBullets = extractBulletsFromMarkdown(profile.content);

  // Generate candidate bullet diffs applying Google XYZ formula
  const bulletModifications: TailoredBulletDiff[] = [];
  const targetKeywordsToInject = missing.slice(0, 4);

  // Pick up to 3 candidate bullets to enhance
  const candidates = extractedBullets.slice(0, 3);

  candidates.forEach((item, idx) => {
    const kw = targetKeywordsToInject[idx] || present[idx] || "process efficiency";
    let tailoredText = item.bullet;
    let rationale = `Reframed using Google XYZ formula ("Accomplished [X], as measured by [Y], by doing [Z]") to bridge keyword '${kw}'.`;

    if (!item.bullet.toLowerCase().includes(kw.toLowerCase())) {
      if (item.bullet.endsWith(".")) {
        tailoredText = `${item.bullet.slice(0, -1)}, integrating ${kw} best practices to optimize throughput and cycle efficiency.`;
      } else {
        tailoredText = `${item.bullet}, integrating ${kw} best practices to optimize throughput and cycle efficiency.`;
      }
    }

    bulletModifications.push({
      id: `diff_local_${idx + 1}_${Date.now()}`,
      section: item.section,
      original: item.bullet,
      rewritten: tailoredText,
      reason: rationale,
      accepted: false,
    });
  });

  const strengths = [
    `Strong core foundation in ${present.slice(0, 3).join(", ") || profile.targetRole}`,
    `Directly aligned experience across ${extractedBullets.length} documented achievement bullets`,
    missing.length > 0
      ? `High-priority keywords to highlight: ${missing.slice(0, 3).join(", ")}`
      : "Full keyword coverage for key target competencies",
  ];

  return {
    matchScore: Math.max(35, Math.min(95, score + 15)), // normalize base score
    presentKeywords: present,
    missingKeywords: missing,
    strengths,
    bulletModifications,
    rawText: "",
    analysisTimestamp: new Date().toISOString(),
    jobTitle: job.title || profile.targetRole,
    company: job.company || "Target Company",
  };
}

/**
 * Generates an ATS optimization prompt adhering strictly to the Google XYZ formula
 * and factuality guardrails. Exportable for web chat or BYOK execution.
 */
export function generateTailoringEnginePrompt(params: TailoringEngineParams): string {
  const { profile, job, additionalNotes } = params;
  const allKeywords = extractKeywordsFromJob(job);
  const { present, missing } = analyzeKeywords(profile.content, allKeywords);

  return `You are an elite Executive ATS Resume Strategist and Career Optimization Coach.

Your mission is to perform deep resume tailoring and keyword alignment connecting the candidate's base resume to the target job opportunity.

### ⚠️ STRICT FACTUALITY GUARDRAILS (THE "SELECT, DON'T INVENT" RULE):
1. Never invent companies, dates, degrees, certifications, or fictitious achievements.
2. Only reframe, elevate, and highlight real, existing experiences found in the base resume.
3. Apply the **Google XYZ Impact Formula**: "Accomplished [X], as measured by [Y], by doing [Z]" to every tailored bullet.

---

### TARGET JOB OPPORTUNITY:
- **Title:** ${job.title || "Target Role"}
- **Company:** ${job.company || "Target Company"}
${job.location ? `- **Location:** ${job.location}\n` : ""}${
    present.length > 0 ? `- **Keywords Present in Base CV:** ${present.join(", ")}\n` : ""
  }${missing.length > 0 ? `- **Keywords Missing / To Bridge:** ${missing.join(", ")}\n` : ""}

### TARGET JOB DESCRIPTION:
\`\`\`
${job.description?.trim() || "See job title and target requirements above."}
\`\`\`

---

### CANDIDATE'S BASE RESUME (${profile.name}):
\`\`\`markdown
${profile.content.trim()}
\`\`\`
${additionalNotes ? `\n### CANDIDATE'S ADDITIONAL CONTEXT:\n${additionalNotes}\n` : ""}
---

### REQUIRED OUTPUT FORMAT:
You MUST respond with a single, valid JSON object enclosed in a \`\`\`json\`\`\` code block with the following schema:

\`\`\`json
{
  "matchScore": 85,
  "presentKeywords": ["Keyword1", "Keyword2"],
  "missingKeywords": ["MissingKeyword1", "MissingKeyword2"],
  "strengths": [
    "Key alignment point 1",
    "Key alignment point 2",
    "Key alignment point 3"
  ],
  "bulletModifications": [
    {
      "section": "Professional Experience - Company Name",
      "original": "Exact original bullet line from base resume",
      "rewritten": "Accomplished [X], as measured by [Y], by doing [Z] incorporating target keywords",
      "reason": "Google XYZ Formula: Demonstrates quantifiable impact [Y] using target skill [Z] to solve [X]"
    }
  ],
  "fullTailoredContent": "Full tailored resume in clean markdown"
}
\`\`\`
`;
}

/**
 * Parses structured JSON analysis from raw LLM output or web chat paste.
 */
export function parseTailoringResponse(
  rawText: string,
  baseProfile?: ResumeProfile,
  job?: Partial<JobPosting>
): TailoringAnalysisResult {
  try {
    // 1. Check for ```json ... ``` codeblock
    const jsonBlockRegex = /```(?:json)?\s*([\s\S]*?)\s*```/g;
    let match;
    while ((match = jsonBlockRegex.exec(rawText)) !== null) {
      const codeContent = match[1].trim();
      try {
        const parsed = JSON.parse(codeContent);
        if (parsed && typeof parsed === "object") {
          return normalizeParsedAnalysis(parsed, baseProfile, job, rawText);
        }
      } catch {
        // continue to next block
      }
    }

    // 2. Direct JSON object search in text
    const directObjMatch = rawText.match(/\{[\s\S]*"bulletModifications"[\s\S]*\}/);
    if (directObjMatch) {
      try {
        const parsed = JSON.parse(directObjMatch[0]);
        if (parsed && typeof parsed === "object") {
          return normalizeParsedAnalysis(parsed, baseProfile, job, rawText);
        }
      } catch {
        // continue
      }
    }

    // 3. Fallback: Array of diffs search
    const directArrayMatch = rawText.match(/\[\s*\{[\s\S]*"original"[\s\S]*\}\s*\]/);
    if (directArrayMatch) {
      try {
        const parsedArray = JSON.parse(directArrayMatch[0]);
        if (Array.isArray(parsedArray) && parsedArray.length > 0) {
          const baseAnalysis = baseProfile && job ? computeLocalTailoringAnalysis(baseProfile, job) : null;
          const bulletModifications: TailoredBulletDiff[] = parsedArray.map((item, idx) => ({
            id: `diff_${idx + 1}_${Date.now()}`,
            section: item.section || "Experience",
            original: item.original || "",
            rewritten: item.rewritten || "",
            reason: item.reason || "Adheres to Google XYZ formula for target role alignment.",
            accepted: false,
          }));

          return {
            matchScore: baseAnalysis?.matchScore ?? 80,
            presentKeywords: baseAnalysis?.presentKeywords ?? [],
            missingKeywords: baseAnalysis?.missingKeywords ?? [],
            strengths: baseAnalysis?.strengths ?? ["Aligned experience to job description"],
            bulletModifications,
            rawText,
            analysisTimestamp: new Date().toISOString(),
            jobTitle: job?.title,
            company: job?.company,
          };
        }
      } catch {
        // continue
      }
    }
  } catch (err) {
    console.warn("Could not parse JSON analysis from LLM output:", err);
  }

  // Fallback to local computation if available
  if (baseProfile && job) {
    const fallback = computeLocalTailoringAnalysis(baseProfile, job);
    fallback.rawText = rawText;
    return fallback;
  }

  return {
    matchScore: 70,
    presentKeywords: [],
    missingKeywords: [],
    strengths: ["Tailoring analysis generated"],
    bulletModifications: [],
    rawText,
    analysisTimestamp: new Date().toISOString(),
  };
}

function normalizeParsedAnalysis(
  parsed: any,
  baseProfile?: ResumeProfile,
  job?: Partial<JobPosting>,
  rawText?: string
): TailoringAnalysisResult {
  const baseAnalysis = baseProfile && job ? computeLocalTailoringAnalysis(baseProfile, job) : null;

  const rawScore = typeof parsed.matchScore === "number" ? parsed.matchScore : baseAnalysis?.matchScore ?? 75;
  const matchScore = Math.max(0, Math.min(100, Math.round(rawScore)));

  const presentKeywords: string[] = Array.isArray(parsed.presentKeywords)
    ? parsed.presentKeywords
    : baseAnalysis?.presentKeywords ?? [];

  const missingKeywords: string[] = Array.isArray(parsed.missingKeywords)
    ? parsed.missingKeywords
    : baseAnalysis?.missingKeywords ?? [];

  const strengths: string[] = Array.isArray(parsed.strengths)
    ? parsed.strengths
    : [
        "Structured alignment using Google XYZ impact formula",
        "Clear quantifiable achievements and domain keyword bridging",
      ];

  const rawBullets = Array.isArray(parsed.bulletModifications)
    ? parsed.bulletModifications
    : Array.isArray(parsed.diffEntries)
    ? parsed.diffEntries
    : [];

  const bulletModifications: TailoredBulletDiff[] = rawBullets.map((item: any, idx: number) => ({
    id: `diff_${idx + 1}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    section: item.section || "Experience",
    original: item.original || "",
    rewritten: item.rewritten || "",
    reason:
      item.reason ||
      "Google XYZ impact formula: Accomplished [X], as measured by [Y], by doing [Z].",
    accepted: false,
    edited: false,
  }));

  return {
    matchScore,
    presentKeywords,
    missingKeywords,
    strengths,
    bulletModifications,
    fullTailoredContent: parsed.fullTailoredContent || undefined,
    rawText,
    analysisTimestamp: new Date().toISOString(),
    jobTitle: job?.title,
    company: job?.company,
  };
}

/**
 * Executes a full tailoring analysis with BYOK LLM or returns deterministic analysis.
 */
export async function analyzeAndTailorResume(
  params: TailoringEngineParams
): Promise<TailoringAnalysisResult> {
  const prompt = generateTailoringEnginePrompt(params);

  const response = await callLLM(
    {
      messages: [{ role: "user", content: prompt }],
      systemPrompt:
        "You are an expert resume tailoring assistant. Follow the JSON schema strictly and apply the Google XYZ impact formula (Accomplished [X], as measured by [Y], by doing [Z]). Return valid JSON only.",
    },
    params.configOverride
  );

  const analysis = parseTailoringResponse(response.content, params.profile, params.job);
  return analysis;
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
      if (cleanLine === orig || cleanLine.startsWith(orig) || orig.startsWith(cleanLine)) {
        matched = true;
        // Preserve bullet prefix if present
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
 * Merges accepted diffs into a ResumeProfile and persists to Supabase resume_profiles.
 */
export async function mergeAndSaveProfile({
  originalProfile,
  acceptedDiffs,
  jobTitle,
  company,
  asNewProfile = false,
}: {
  originalProfile: ResumeProfile;
  acceptedDiffs: TailoredBulletDiff[];
  jobTitle?: string;
  company?: string;
  asNewProfile?: boolean;
}): Promise<CloudResumeProfile> {
  const tailoredContent = applyDiffsToResumeContent(originalProfile.content, acceptedDiffs);

  if (asNewProfile) {
    const targetLabel = company ? `${company}` : jobTitle ? `${jobTitle}` : "Tailored";
    const newName = `${originalProfile.name} (${targetLabel})`;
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
