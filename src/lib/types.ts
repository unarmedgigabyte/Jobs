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
    candidateYears: number;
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

export type JobPosting = {
  id: string;
  title: string;
  company: string;
  location: string;
  remote: boolean;
  source: string;
  postedAt: string;
  matchScore: number; // 0-100, produced by the LLM orchestration layer; 0 means "not scored yet"
  keySkillsMatched: string[];
  keySkillsMissing: string[];
  /** Full job description (HTML or plain text) — shown when a listing expands. */
  description?: string;
  /** The real listing on the company's own site/board. */
  url?: string;
  /** Aerospace or industry regional cluster (e.g., Querétaro, Chihuahua, Mexicali). */
  cluster?: string;
  /** Industry sector slug (e.g. aerospace, automotive, software). */
  sector?: string;
  /** True if job mentions ITAR, US Person, or security clearance requirements. */
  itarRestricted?: boolean;
  /** Liveness status: active or soft-expired. */
  status?: "active" | "closed";
  /** Required years of experience extracted from JD. */
  experienceYears?: number;
  /** Multidimensional Jobright-aligned match breakdown. */
  multidimensionalScore?: MultidimensionalScoreBreakdown;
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
  updatedAt: string;
};

export type ApplicationStage = "prospect" | "applied" | "screening" | "interview" | "offer" | "rejected" | "withdrawn";

export type ApplicationRecord = {
  id: string;
  jobId: string;
  jobTitle: string;
  company: string;
  location: string;
  appliedDate: string;
  stage: ApplicationStage;
  resumeProfileId?: string;
  resumeProfileName?: string;
  notes?: string;
  lastFollowUpDate?: string;
  needsFollowUp?: boolean;
};

export type BackupArchive = {
  version: string;
  exportedAt: string;
  profiles: ResumeProfile[];
  applications?: ApplicationRecord[];
  searchPreferences?: {
    sector: string;
    cluster: string;
    keywords: string;
  };
};

export * from "./llm/types";
export * from "./llm/tailoring-engine";

