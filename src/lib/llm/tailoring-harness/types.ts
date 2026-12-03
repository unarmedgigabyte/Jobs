import type { CareerMemoryRecord } from "@/lib/career-memory-types";
import type {
  JobPosting,
  MultidimensionalScoreBreakdown,
  ResumeProfile,
  StructuredResumeContent,
} from "@/lib/types";
import type { KeywordChecklistSummary } from "../tailoring-engine";
import type { TailorableSectionKey, TailoringChatMessage } from "../tailoring-drawer-session";
import type { LLMProvider } from "../types";

export type TailoringDepth = "quick" | "deep";

export type WritingRuleId =
  | "em_dash"
  | "weak_opener"
  | "first_person"
  | "ai_phrase"
  | "long_bullet"
  | "no_metric"
  | "repeated_opener"
  | "passive_voice";

export type WritingFindingSeverity = "hard" | "soft";

export interface WritingFinding {
  path: string;
  rule: WritingRuleId;
  severity: WritingFindingSeverity;
  excerpt: string;
  message: string;
}

export interface WritingReport {
  score: number | null;
  findings: WritingFinding[];
  hardPaths: string[];
  /** Paths of bullets lacking metrics or opening weakly where a Career Interview unlocks impact. */
  interviewCandidatePaths: string[];
}

export interface AtsSubScores {
  keywordMatch: number;
  skillsCoverage: number;
  titleMatch: number | null;
  sectionCompleteness: number;
  dateConsistency: number | null;
}

export interface AtsDiagnostics {
  overallScore: number;
  subScores: AtsSubScores;
  recommendations: string[];
}

export interface HarnessDiagnosticsSnapshot {
  matchScore: number;
  breakdown: MultidimensionalScoreBreakdown;
  checklist: KeywordChecklistSummary;
  keywordCoveragePct: number;
  writingReport: WritingReport;
  ats: AtsDiagnostics;
}

export interface BulletVerificationWarning {
  path: string;
  originalText: string;
  candidateText: string;
  reverted: boolean;
  reasons: string[];
  severity: "error" | "warning";
}

export interface VerificationGateResult {
  passed: boolean;
  sanitizedStructured: StructuredResumeContent;
  lockedFieldViolations: string[];
  bulletWarnings: BulletVerificationWarning[];
  violations: string[];
}

export interface TailoringBulletChange {
  path: string;
  original: string;
  rewritten: string;
  citedMemoryIds: string[];
}

export interface TailoringHarnessUsage {
  mode: TailoringDepth;
  turnsUsed: number;
  maxTurns: number;
  repairTurnsUsed: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  provider: LLMProvider;
  model: string;
}

export interface TailoringHarnessRequest {
  mode: TailoringDepth;
  baseProfile: Pick<ResumeProfile, "id" | "name" | "targetRole" | "content" | "parsedSkills">;
  baseStructured: StructuredResumeContent;
  job: Partial<JobPosting>;
  selectedKeywords: string[];
  selectedSections: TailorableSectionKey[];
  careerMemories?: CareerMemoryRecord[];
  additionalNotes?: string;
  tweakInstruction?: string;
  tweakHistory?: TailoringChatMessage[];
  provider?: LLMProvider;
  model?: string;
  maxTurnsOverride?: number;
  language?: string;
  onePageTarget?: boolean;
}

export interface OnePageBudgetReport {
  enabled: boolean;
  totalWords: number;
  maxWords: number;
  withinBudget: boolean;
  overBudgetPaths: string[];
}

export interface TailoringHarnessResult {
  mode: TailoringDepth;
  structuredContent: StructuredResumeContent;
  content: string;
  assistantReply: string;
  modifiedSections: TailorableSectionKey[];
  changes: TailoringBulletChange[];
  citedMemoryIds: string[];
  beforeDiagnostics: HarnessDiagnosticsSnapshot;
  afterDiagnostics: HarnessDiagnosticsSnapshot;
  verification: {
    passed: boolean;
    lockedFieldViolations: string[];
    bulletWarnings: BulletVerificationWarning[];
    removedAiPhrases: string[];
    onePageBudget?: OnePageBudgetReport;
  };
  usage: TailoringHarnessUsage;
}
