import type { StructuredResumeContent } from "./structured-resume";
import type { PdfStyleProfile } from "./pdf/style-dna";

export type MultidimensionalScoreBreakdown = {
  overall: number; // 0-100 composite percentage
  titleSeniority: {
    score: number; // 0-100 (25% weight)
    details: string;
  };
  technicalSkills: {
    score: number; // 0-100 (35% weight)
    matched: string[];
    missing: string[];
    standardsCovered: string[];
  };
  experienceTimeline: {
    score: number; // 0-100 (25% weight)
    requiredYears: number;
    candidateYears: number | null;
    details: string;
  };
  educationCertifications: {
    score: number; // 0-100 (15% weight)
    matchedCredentials: string[];
    details: string;
  };
  itarCleared?: boolean;
  itarDetails?: string;
};

export type TailoringPotentialSummary = {
  /** Positive score gain unlocked when verified Career Memory skills are tailored into the CV. */
  delta: number;
  /** Projected Match Score if verified Career Memory skills are added during tailoring. */
  potentialScore: number;
  /** Missing Job Posting skills covered by verified Career Memory. */
  coveredMissingSkills: string[];
  /** Verified Career Memory IDs supporting the covered missing skills. */
  supportingMemoryIds: string[];
};

export type JobPosting = {
  id: string;
  title: string;
  company: string;
  location: string;
  remote: boolean;
  source: string;
  postedAt: string | null;
  /** First-observed ISO timestamp from Ingest Pipeline (fallback display when postedAt is null). */
  firstSeenAt?: string;
  matchScore: number; // 0-100 dynamic Match Score computed against Active Resume; 0 means "not scored yet"
  keySkillsMatched: string[];
  keySkillsMissing: string[];
  /** Raw required skills extracted from the posting before resume comparison. */
  requiredSkills?: string[];
  /** Full job description (HTML or plain text) — shown when a listing expands. */
  description?: string;
  /** Safe semantic HTML job description preserved for structured block parsing. */
  descriptionHtml?: string;
  /** True when this posting is a lightweight feed summary awaiting on-demand full description fetch. */
  isSummary?: boolean;
  /** The real listing on the company's own site/board. */
  url?: string;
  /** How candidates apply: standard ATS portal link or direct public recruiter email. */
  applyMethod?: "ats" | "email";
  /** Public recruiter email address when applyMethod is "email". */
  recruiterEmail?: string | null;
  /** ISO-2 country code from canonical job_postings schema (defaults to "MX"). */
  countryCode?: string;
  /** Regional Hub identifier (e.g., remote_mx_latam, cdmx, monterrey, guadalajara, queretaro, other_mx). */
  hub?: string;
  /** Workplace arrangement from canonical job_postings schema. */
  workplaceType?: "remote" | "hybrid" | "onsite";
  /** Employment type from canonical job_postings schema (e.g. Full-time, Part-time, Contract, Internship). */
  employmentType?: string;
  /** Legacy alias for regional Hub (kept for backward compatibility). */
  cluster?: string;
  /** Industry Sector slug (e.g. data, tech, aerospace, automotive). */
  sector?: string;
  /** Explicit ISO-2 citizenship codes required by the posting, if any. */
  requiresCitizenship?: string[];
  /** True if job mentions ITAR, US Person, or security clearance requirements. */
  itarRestricted?: boolean;
  /** Liveness status: active or closed. */
  status?: "active" | "closed";
  /** Freshness Verdict from Ingest Pipeline (fresh | stale | restamped | ghost). */
  freshnessVerdict?: "fresh" | "stale" | "restamped" | "ghost";
  /** Required years of experience extracted from JD. */
  experienceYears?: number;
  /** True when neither title seniority nor JD experience years state a tier. */
  experienceUnlisted?: boolean;
  /** Dynamic 4-axis Score Breakdown computed against Active Resume. */
  multidimensionalScore?: MultidimensionalScoreBreakdown;
  /** Secondary Tailoring Potential unlocked by verified Career Memory (never inflates matchScore). */
  tailoringPotential?: TailoringPotentialSummary;
  /** Owner user ID when captured as a private External Job. */
  submittedByUserId?: string | null;
  /** True when the posting is a candidate-captured External Job. */
  isExternal?: boolean;
  /** Per-user Liked state from user_job_states. */
  isLiked?: boolean;
  likedAt?: string | null;
  /** Per-user Applied state from user_job_states. */
  isApplied?: boolean;
  appliedAt?: string | null;
};

export type CvDiffEntry = {
  id: string;
  section: string;
  original: string;
  rewritten: string;
  reason: string;
};

export type UserProfile = {
  id: string;
  name: string;
  headline: string;
  baseCvId: string | null;
};

export type ResumeProfile = {
  id: string;
  name: string;
  targetRole: string;
  content: string;
  structuredContent?: StructuredResumeContent;
  updatedAt: string;
  parsedSkills?: string[];
  isActive?: boolean;
  isMaster?: boolean;
  originalFilePath?: string | null;
  originalFileMime?: string | null;
  originalFileName?: string | null;
  originalDocxPath?: string | null;
  styleProfile?: PdfStyleProfile | null;
  hasUserEdits?: boolean;
  createdAt?: string;
};

export type CloudResumeProfile = {
  id: string;
  name: string;
  targetRole: string;
  content: string;
  structuredContent?: StructuredResumeContent;
  parsedSkills: string[];
  isActive: boolean;
  isMaster: boolean;
  originalFilePath?: string | null;
  originalFileMime?: string | null;
  originalFileName?: string | null;
  originalDocxPath?: string | null;
  styleProfile?: PdfStyleProfile | null;
  hasUserEdits?: boolean;
  createdAt: string;
  updatedAt: string;
};

export type BackupArchive = {
  version: string;
  exportedAt: string;
  profiles: ResumeProfile[];
  searchPreferences?: {
    sector: string;
    cluster: string;
    keywords: string;
  };
};

export * from "./llm/types";
export * from "./llm/tailoring-engine";
export * from "./structured-resume";

