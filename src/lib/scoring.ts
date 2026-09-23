import type { ResumeProfile, JobPosting, MultidimensionalScoreBreakdown } from "@/lib/types";

// The actual match-score algorithm: how a job posting's 0-100 "match"
// number (see MatchDial.tsx) gets computed against a candidate's parsed
// CV. Supports both two-tier embedding/skill scoring and the full
// Jobright.ai-aligned multidimensional scoring breakdown.

/**
 * pgvector's `<=>` operator returns cosine DISTANCE (0 = identical
 * vectors, 2 = opposite). This converts that into a 0-100 "how semantically
 * close is this CV to this job description" score.
 */
export function embeddingSimilarityScore(cosineDistance: number): number {
  const similarity = 1 - cosineDistance;
  return Math.max(0, Math.min(100, Math.round(similarity * 100)));
}

/**
 * Literal skill overlap between the CV's parsed skill list and a
 * posting's required-skills list. Deliberately case-insensitive and
 * exact-match only at this layer.
 */
export function skillOverlapScore(cvSkills: string[], requiredSkills: string[]): number {
  if (requiredSkills.length === 0) return 100;
  const cvSet = new Set(cvSkills.map((s) => s.toLowerCase().trim()));
  const matched = requiredSkills.filter((skill) => cvSet.has(skill.toLowerCase().trim()));
  return Math.round((matched.length / requiredSkills.length) * 100);
}

export type MatchScoreInput = {
  /** Cosine distance from pgvector, comparing the CV's embedding to the posting's. */
  embeddingDistance: number;
  cvSkills: string[];
  requiredSkills: string[];
  /**
   * 0-100, from a single LLM call comparing the CV and JD in more
   * semantic depth than pure embedding distance or keyword overlap can.
   */
  llmAdjustment?: number;
};

export function computeMatchScore({
  embeddingDistance,
  cvSkills,
  requiredSkills,
  llmAdjustment,
}: MatchScoreInput): number {
  const embeddingScore = embeddingSimilarityScore(embeddingDistance);
  const skillScore = skillOverlapScore(cvSkills, requiredSkills);

  if (llmAdjustment === undefined) {
    return Math.round(embeddingScore * 0.6 + skillScore * 0.4);
  }

  const clampedAdjustment = Math.max(0, Math.min(100, llmAdjustment));
  return Math.round(embeddingScore * 0.45 + skillScore * 0.35 + clampedAdjustment * 0.2);
}

/** Which of the posting's required skills the CV does and doesn't cover. */
export function splitSkills(cvSkills: string[], requiredSkills: string[]) {
  const cvSet = new Set(cvSkills.map((s) => s.toLowerCase().trim()));
  const matched: string[] = [];
  const missing: string[] = [];
  for (const skill of requiredSkills) {
    (cvSet.has(skill.toLowerCase().trim()) ? matched : missing).push(skill);
  }
  return { matched, missing };
}

// ---------------------------------------------------------------------------
// JOBRIGHT.AI-ALIGNED MULTIDIMENSIONAL SCORING ENGINE
// Weights:
// 1. Title & Seniority Match: 25%
// 2. Technical Skills & Domain Standards: 35%
// 3. Experience & Timeline: 25%
// 4. Education & Certifications: 15%
// ---------------------------------------------------------------------------

const SENIORITY_LEVELS: { [key: string]: number } = {
  intern: 1,
  trainee: 1,
  junior: 2,
  associate: 2,
  specialist: 3,
  mid: 3,
  engineer: 3,
  senior: 4,
  sr: 4,
  lead: 5,
  principal: 5,
  staff: 5,
  manager: 6,
  director: 7,
  head: 7,
  vp: 8,
};

const AEROSPACE_STANDARDS = [
  "as9100",
  "as9102",
  "iso 9001",
  "iso 14001",
  "nadcap",
  "gd&t",
  "gdt",
  "apqp",
  "ppap",
  "fmea",
  "dfm",
  "dfa",
  "six sigma",
  "lean",
  "kaizen",
  "5s",
  "8d",
  "dmaic",
  "faa",
  "easa",
];

const ENGINEERING_TOOLS = [
  "catia",
  "solidworks",
  "nx",
  "creo",
  "autocad",
  "ansys",
  "abaqus",
  "nastran",
  "patran",
  "matlab",
  "simulink",
  "python",
  "sap",
  "mrp",
  "cmm",
  "pdm",
  "plm",
  "teamcenter",
  "windchill",
];

const CERTIFICATIONS = [
  "six sigma green belt",
  "six sigma black belt",
  "green belt",
  "black belt",
  "pmp",
  "cqe",
  "cqa",
  "asq",
  "lean bronze",
  "lean silver",
  "scrum master",
];

const DEGREE_FIELDS = [
  "aerospace",
  "aeronautical",
  "mechanical",
  "mechatronics",
  "industrial",
  "manufacturing",
  "electrical",
  "electronics",
  "materials",
  "metallurgical",
  "computer science",
];

export function extractSeniorityLevel(text: string): { level: number; label: string } {
  const lower = text.toLowerCase();
  // Sort keys descending by level priority so higher seniority words (like "senior", "director") match first before generic "engineer"
  const sortedEntries = Object.entries(SENIORITY_LEVELS).sort((a, b) => {
    if (b[1] !== a[1]) return b[1] - a[1];
    return b[0].length - a[0].length;
  });

  for (const [key, level] of sortedEntries) {
    const regex = new RegExp(`\\b${key}\\b`, "i");
    if (regex.test(lower)) {
      return { level, label: key.charAt(0).toUpperCase() + key.slice(1) };
    }
  }
  return { level: 3, label: "Mid/Professional" };
}

export function extractCandidateYearsOfExperience(resumeContent: string): number {
  const currentYear = new Date().getFullYear();
  const yearMatches = resumeContent.match(/\b(19\d\d|20\d\d)\b/g);
  if (!yearMatches || yearMatches.length === 0) return 4;

  const years = yearMatches.map((y) => parseInt(y, 10)).filter((y) => y >= 1990 && y <= currentYear);
  if (years.length === 0) return 4;

  const earliest = Math.min(...years);
  const calculated = Math.max(1, currentYear - earliest);
  return Math.min(25, calculated);
}

export function extractRequiredYearsFromJob(job: Partial<JobPosting>): number {
  if (job.experienceYears) return job.experienceYears;
  const text = `${job.title || ""} ${job.description || ""}`;
  const match = text.match(/(\d+)\+?\s*(?:to|-)\s*(\d+)?\s*(?:years?|yrs?|años?)/i) ||
                text.match(/(\d+)\+?\s*(?:years?|yrs?|años?)/i);
  if (match) {
    return parseInt(match[1], 10);
  }
  const seniority = extractSeniorityLevel(job.title || "");
  if (seniority.level <= 2) return 1;
  if (seniority.level === 3) return 3;
  if (seniority.level === 4) return 5;
  if (seniority.level >= 5) return 8;
  return 3;
}

export interface ScoringOptions {
  candidateCitizenship?: string;
  secondaryCitizenship?: string;
}

/**
 * Computes multidimensional match score aligning with Jobright.ai's composite breakdown.
 */
export function computeMultidimensionalMatchScore(
  profile: ResumeProfile,
  job: Partial<JobPosting>,
  options?: ScoringOptions
): MultidimensionalScoreBreakdown {
  const resumeText = profile.content.toLowerCase();
  const jobTitle = (job.title || "").toLowerCase();
  const jobDesc = (job.description || "").toLowerCase();
  const targetRole = profile.targetRole.toLowerCase();

  // 1. TITLE & SENIORITY (25%)
  const jobSeniority = extractSeniorityLevel(jobTitle);
  const candidateSeniority = extractSeniorityLevel(`${targetRole} ${resumeText.slice(0, 500)}`);

  let titleScore = 70;
  const titleWords = jobTitle.split(/[\s,/-]+/).filter((w) => w.length > 3);
  const matchedWords = titleWords.filter((w) => targetRole.includes(w) || resumeText.includes(w));
  const wordOverlapRatio = titleWords.length > 0 ? matchedWords.length / titleWords.length : 0.7;

  const seniorityDiff = Math.abs(jobSeniority.level - candidateSeniority.level);
  const seniorityPenalty = seniorityDiff === 0 ? 0 : seniorityDiff === 1 ? 10 : 25;

  titleScore = Math.round(Math.max(20, Math.min(100, wordOverlapRatio * 70 + 30 - seniorityPenalty)));
  const titleDetails = `${candidateSeniority.label} profile vs. ${jobSeniority.label} role (${Math.round(wordOverlapRatio * 100)}% title keywords aligned)`;

  // 2. TECHNICAL SKILLS & STANDARDS (35%)
  const coveredStandards: string[] = [];
  AEROSPACE_STANDARDS.forEach((std) => {
    if (jobDesc.includes(std) && resumeText.includes(std)) {
      coveredStandards.push(std.toUpperCase());
    }
  });

  const coveredTools: string[] = [];
  const missingTools: string[] = [];
  ENGINEERING_TOOLS.forEach((tool) => {
    if (jobDesc.includes(tool)) {
      if (resumeText.includes(tool)) {
        coveredTools.push(tool.toUpperCase());
      } else {
        missingTools.push(tool.toUpperCase());
      }
    }
  });

  const allReqSkills = [...(job.keySkillsMatched || []), ...(job.keySkillsMissing || [])];
  const { matched: explicitMatched, missing: explicitMissing } = splitSkills(
    resumeText.split(/[\n,;•·-]+/).map((s) => s.trim()),
    allReqSkills
  );

  const totalToolCount = coveredTools.length + missingTools.length;
  const toolScore = totalToolCount > 0 ? (coveredTools.length / totalToolCount) * 100 : 80;
  const explicitScore = allReqSkills.length > 0 ? (explicitMatched.length / allReqSkills.length) * 100 : 75;
  const standardsBonus = Math.min(20, coveredStandards.length * 10);

  const skillsScore = Math.round(Math.min(100, toolScore * 0.5 + explicitScore * 0.4 + standardsBonus));
  const matchedSkillsCombined = Array.from(new Set([...coveredTools, ...explicitMatched]));
  const missingSkillsCombined = Array.from(new Set([...missingTools, ...explicitMissing]));

  // 3. EXPERIENCE & TIMELINE (25%)
  const requiredYears = extractRequiredYearsFromJob(job);
  const candidateYears = extractCandidateYearsOfExperience(profile.content);

  let expScore = 100;
  if (candidateYears >= requiredYears) {
    expScore = 100;
  } else {
    const gap = requiredYears - candidateYears;
    expScore = Math.max(30, 100 - gap * 20);
  }
  const expDetails = `${candidateYears} years documented history vs. ${requiredYears}+ years requested`;

  // 4. EDUCATION & CERTIFICATIONS (15%)
  const matchedCerts: string[] = [];
  CERTIFICATIONS.forEach((cert) => {
    if (resumeText.includes(cert)) {
      matchedCerts.push(cert.toUpperCase());
    }
  });

  let hasDegreeField = false;
  DEGREE_FIELDS.forEach((field) => {
    if (resumeText.includes(field) && (jobDesc.includes(field) || jobTitle.includes(field))) {
      hasDegreeField = true;
    }
  });

  const degreeScore = hasDegreeField ? 75 : 50;
  const certScore = Math.min(30, matchedCerts.length * 15);
  const eduScore = Math.min(100, degreeScore + certScore);
  const eduDetails = `${hasDegreeField ? "Aligned engineering degree" : "General engineering background"}${matchedCerts.length > 0 ? ` + ${matchedCerts.join(", ")}` : ""}`;

  // ITAR Clearance Calculation
  let itarCleared = true;
  let itarDetails: string | undefined;

  if (job.itarRestricted) {
    const isUSCitizen =
      options?.candidateCitizenship?.toUpperCase() === "US" ||
      options?.secondaryCitizenship?.toUpperCase() === "US" ||
      resumeText.includes("us citizen") ||
      resumeText.includes("u.s. citizen") ||
      resumeText.includes("permanent resident") ||
      resumeText.includes("green card");

    if (!isUSCitizen) {
      itarCleared = false;
      itarDetails = "Requires US Person / ITAR Clearance (US Citizen or Green Card)";
    } else {
      itarCleared = true;
      itarDetails = "Candidate meets US Person requirement";
    }
  }

  // COMPOSITE WEIGHTED SCORE
  const weightedScore =
    titleScore * 0.25 +
    skillsScore * 0.35 +
    expScore * 0.25 +
    eduScore * 0.15;
  const itarPenalty = job.itarRestricted && !itarCleared ? 20 : 0;
  const compositeScore = Math.round(weightedScore - itarPenalty);

  return {
    overall: Math.max(10, Math.min(99, compositeScore)),
    titleSeniority: {
      score: titleScore,
      details: titleDetails,
    },
    technicalSkills: {
      score: skillsScore,
      matched: matchedSkillsCombined,
      missing: missingSkillsCombined,
      standardsCovered: coveredStandards,
    },
    experienceTimeline: {
      score: expScore,
      requiredYears,
      candidateYears,
      details: expDetails,
    },
    educationCertifications: {
      score: eduScore,
      matchedCredentials: matchedCerts,
      details: eduDetails,
    },
    itarCleared,
    itarDetails,
  };
}

