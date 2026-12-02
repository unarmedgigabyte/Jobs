/**
 * Unified, Verification-Gated Server-Side Tailoring Harness (ADR-0006).
 *
 * Supports both:
 * - Depth 1: Quick Rewrite (`maxTurns = 1`) — grounded in Active Resume + top-K verified Career Memory + Keyword Checklist
 * - Depth 2: Deep Tailor (`maxTurns <= 4`, at most 1 automatic self-repair critic turn on violation)
 *
 * Always computes $0-LLM deterministic before/after diagnostics (4-axis Match Score,
 * JD Keyword Coverage %, Writing & Impact Quality Score, ATS sub-scores), locks all
 * biographical fields programmatically, scrubs em-dashes & AI clichés, and runs the
 * deterministic fact & metric verification gate.
 */

import {
  rankCareerMemoriesForJob,
  type CareerMemoryRecord,
} from "@/lib/career-memory-types";
import {
  normalizeStructuredResume,
  serializeStructuredResumeToMarkdown,
} from "@/lib/structured-resume";
import type { ScoringOptions } from "@/lib/scoring";
import type { StructuredResumeContent } from "@/lib/types";
import {
  sanitizeSelectedSections,
  type TailorableSectionKey,
} from "../tailoring-drawer-session";
import type {
  LLMCompletionRequest,
  LLMCompletionResponse,
  LLMProvider,
} from "../types";
import { computeHarnessDiagnosticsSnapshot } from "./ats-diagnostics";
import {
  buildCriticSelfRepairPrompt,
  buildGapPlanPrompt,
  buildHarnessRewritePrompt,
  HARNESS_SYSTEM_PROMPT,
  type RepairTarget,
} from "./prompts";
import {
  enforceLockedFieldsAndVerify,
} from "./verification";
import {
  computeWritingReport,
  iterWritingUnits,
  pathForOriginal,
  removeAiPhrasesFromResume,
  scrubEmDashes,
} from "./writing-quality";
import type {
  TailoringBulletChange,
  TailoringHarnessRequest,
  TailoringHarnessResult,
  TailoringHarnessUsage,
} from "./types";

export const QUICK_REWRITE_MAX_TURNS = 1;
export const DEEP_TAILOR_MAX_TURNS = 4;
export const MAX_SELF_REPAIR_TURNS = 1;

export const QUICK_MAX_TOKENS = 2800;
export const DEEP_PLAN_MAX_TOKENS = 900;
export const DEEP_DRAFT_MAX_TOKENS = 3600;
export const REPAIR_MAX_TOKENS = 2048;

export interface TailoringHarnessDeps {
  completeLlm: (request: LLMCompletionRequest) => Promise<LLMCompletionResponse>;
  scoringOptions?: ScoringOptions;
}

function extractJsonObject(rawText: string): Record<string, unknown> | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const fencedRe = /```(?:json)?\s*([\s\S]*?)\s*```/gi;
  let match: RegExpExecArray | null;
  while ((match = fencedRe.exec(trimmed)) !== null) {
    try {
      const parsed = JSON.parse(match[1].trim());
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // continue
    }
  }

  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      const parsed = JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // fall through
    }
  }

  return null;
}

function cloneStructured(s: StructuredResumeContent): StructuredResumeContent {
  return {
    contact: { ...s.contact },
    summary: s.summary,
    skills: [...s.skills],
    experience: s.experience.map((e) => ({ ...e, bullets: [...e.bullets] })),
    education: s.education.map((e) => ({ ...e })),
    projects: s.projects.map((p) => ({ ...p, bullets: [...p.bullets] })),
    ...(s.certifications
      ? { certifications: s.certifications.map((c) => ({ ...c })) }
      : {}),
    ...(s.languages
      ? { languages: s.languages.map((l) => ({ ...l })) }
      : {}),
  };
}

function buildCandidateStructuredFromParsed(
  parsed: Record<string, unknown>,
  baseStructured: StructuredResumeContent
): StructuredResumeContent {
  const normalized = normalizeStructuredResume({
    contact:
      parsed.contact && typeof parsed.contact === "object"
        ? parsed.contact
        : baseStructured.contact,
    summary:
      typeof parsed.summary === "string" && parsed.summary.trim()
        ? parsed.summary
        : baseStructured.summary,
    skills: Array.isArray(parsed.skills) ? parsed.skills : baseStructured.skills,
    experience: Array.isArray(parsed.experience)
      ? parsed.experience
      : baseStructured.experience,
    education: Array.isArray(parsed.education)
      ? parsed.education
      : baseStructured.education,
    projects: Array.isArray(parsed.projects)
      ? parsed.projects
      : baseStructured.projects,
    certifications: baseStructured.certifications,
    languages: baseStructured.languages,
  });

  if (!normalized) {
    return cloneStructured(baseStructured);
  }
  return normalized;
}

function setUnitTextAtPath(
  target: StructuredResumeContent,
  path: string,
  newValue: string
): boolean {
  const trimmed = newValue.trim();
  if (!trimmed) return false;
  if (path === "summary") {
    target.summary = trimmed;
    return true;
  }
  const expMatch = /^experience\[(\d+)\]\.bullets\[(\d+)\]$/.exec(path);
  if (expMatch) {
    const i = Number.parseInt(expMatch[1], 10);
    const j = Number.parseInt(expMatch[2], 10);
    if (target.experience[i] && j >= 0 && j < target.experience[i].bullets.length) {
      target.experience[i].bullets[j] = trimmed;
      return true;
    }
    return false;
  }
  const projMatch = /^projects\[(\d+)\]\.bullets\[(\d+)\]$/.exec(path);
  if (projMatch) {
    const i = Number.parseInt(projMatch[1], 10);
    const j = Number.parseInt(projMatch[2], 10);
    if (target.projects[i] && j >= 0 && j < target.projects[i].bullets.length) {
      target.projects[i].bullets[j] = trimmed;
      return true;
    }
    return false;
  }
  return false;
}

function getUnitTextAtPath(
  data: StructuredResumeContent,
  path: string
): string | null {
  if (path === "summary") return data.summary;
  const expMatch = /^experience\[(\d+)\]\.bullets\[(\d+)\]$/.exec(path);
  if (expMatch) {
    const i = Number.parseInt(expMatch[1], 10);
    const j = Number.parseInt(expMatch[2], 10);
    return data.experience[i]?.bullets[j] ?? null;
  }
  const projMatch = /^projects\[(\d+)\]\.bullets\[(\d+)\]$/.exec(path);
  if (projMatch) {
    const i = Number.parseInt(projMatch[1], 10);
    const j = Number.parseInt(projMatch[2], 10);
    return data.projects[i]?.bullets[j] ?? null;
  }
  return null;
}

function computeModifiedSections(
  base: StructuredResumeContent,
  finalStructured: StructuredResumeContent,
  allowed: readonly TailorableSectionKey[]
): TailorableSectionKey[] {
  const modified: TailorableSectionKey[] = [];
  if (allowed.includes("summary") && finalStructured.summary !== base.summary) {
    modified.push("summary");
  }
  if (
    allowed.includes("skills") &&
    JSON.stringify(finalStructured.skills) !== JSON.stringify(base.skills)
  ) {
    modified.push("skills");
  }
  if (
    allowed.includes("experience") &&
    JSON.stringify(finalStructured.experience) !== JSON.stringify(base.experience)
  ) {
    modified.push("experience");
  }
  if (
    allowed.includes("projects") &&
    JSON.stringify(finalStructured.projects) !== JSON.stringify(base.projects)
  ) {
    modified.push("projects");
  }
  return modified;
}

function extractBulletChanges(
  base: StructuredResumeContent,
  finalStructured: StructuredResumeContent,
  citedMemoryIds: string[]
): TailoringBulletChange[] {
  const baseMap = new Map(iterWritingUnits(base).map((u) => [u.path, u.text]));
  const finalUnits = iterWritingUnits(finalStructured);
  const changes: TailoringBulletChange[] = [];

  for (const unit of finalUnits) {
    const orig = baseMap.get(unit.path);
    if (orig !== undefined && orig.trim() !== unit.text.trim()) {
      changes.push({
        path: unit.path,
        original: orig,
        rewritten: unit.text,
        citedMemoryIds: [...citedMemoryIds],
      });
    }
  }
  return changes;
}

function resolveCitedMemoryIds(
  raw: unknown,
  verifiedMemories: readonly CareerMemoryRecord[]
): string[] {
  if (!Array.isArray(raw)) return [];
  const validIds = new Set(
    verifiedMemories.filter((m) => m.status === "verified").map((m) => m.id)
  );
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (validIds.has(trimmed) && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

export async function runTailoringHarness(
  request: TailoringHarnessRequest,
  deps: TailoringHarnessDeps
): Promise<TailoringHarnessResult> {
  const allowedSections = sanitizeSelectedSections(request.selectedSections);
  if (allowedSections.length === 0) {
    throw new Error("Select at least one section to tailor before generating.");
  }

  const mode = request.mode;
  const hardTurnCap =
    mode === "quick" ? QUICK_REWRITE_MAX_TURNS : DEEP_TAILOR_MAX_TURNS;
  const maxTurns =
    typeof request.maxTurnsOverride === "number" &&
    Number.isFinite(request.maxTurnsOverride)
      ? Math.max(1, Math.min(hardTurnCap, Math.floor(request.maxTurnsOverride)))
      : hardTurnCap;

  const language = request.language ?? "en";
  const baseMarkdown =
    request.baseProfile.content?.trim() ||
    serializeStructuredResumeToMarkdown(request.baseStructured);

  // 1. Pre-flight $0-LLM Deterministic Diagnostics (Before Snapshot)
  const beforeDiagnostics = computeHarnessDiagnosticsSnapshot({
    structured: request.baseStructured,
    markdown: baseMarkdown,
    profileMeta: request.baseProfile,
    job: request.job,
    scoringOptions: deps.scoringOptions,
    language,
  });

  // 2. Rank top-K VERIFIED Career Memories ONLY (never include `draft` memories)
  const verifiedRanked = rankCareerMemoriesForJob(
    request.careerMemories ?? [],
    {
      title: request.job.title,
      company: request.job.company,
      requiredSkills: request.job.requiredSkills,
      description: request.job.description,
    },
    {
      verifiedOnly: true,
      limit: mode === "deep" ? 6 : 3,
    }
  );
  const topVerifiedMemories = verifiedRanked.map((r) => r.memory);

  // Deduplicate candidate-ticked Keyword Checklist items
  const selectedKeywords = Array.from(
    new Map(
      request.selectedKeywords
        .map((k) => k.trim())
        .filter(Boolean)
        .map((k) => [k.toLowerCase(), k])
    ).values()
  );

  // Usage tracker across all turns
  let turnsUsed = 0;
  let repairTurnsUsed = 0;
  let promptTokens = 0;
  let completionTokens = 0;
  let totalTokens = 0;
  let cacheReadTokens = 0;
  let cacheCreationTokens = 0;
  let resolvedProvider: LLMProvider = request.provider ?? "anthropic";
  let resolvedModel = request.model ?? "";

  const invokeTurn = async (
    userContent: string,
    maxTokens: number,
    temperature: number
  ): Promise<LLMCompletionResponse> => {
    if (turnsUsed >= maxTurns) {
      throw new Error(`Tailoring Harness turn budget exceeded (${maxTurns}).`);
    }
    turnsUsed += 1;
    const res = await deps.completeLlm({
      provider: request.provider,
      model: request.model,
      systemPrompt: HARNESS_SYSTEM_PROMPT,
      messages: [{ role: "user", content: userContent }],
      temperature,
      maxTokens,
      cacheSystemPrompt: true,
    });
    resolvedProvider = res.provider;
    resolvedModel = res.model;
    promptTokens += res.usage?.promptTokens ?? 0;
    completionTokens += res.usage?.completionTokens ?? 0;
    totalTokens +=
      res.usage?.totalTokens ??
      (res.usage?.promptTokens ?? 0) + (res.usage?.completionTokens ?? 0);
    cacheReadTokens += res.usage?.cacheReadTokens ?? 0;
    cacheCreationTokens += res.usage?.cacheCreationTokens ?? 0;
    return res;
  };

  // 3. Optional Turn 1 Gap-Planning for Deep Tailor (when not in tweak mode and budget allows >= 2 turns)
  let gapPlanJson: string | null = null;
  let preDraftResponse: LLMCompletionResponse | null = null;

  if (mode === "deep" && !request.tweakInstruction && maxTurns >= 2) {
    const planPrompt = buildGapPlanPrompt({
      baseStructured: request.baseStructured,
      job: request.job,
      selectedKeywords,
      selectedSections: allowedSections,
      verifiedMemories: topVerifiedMemories,
      weakBulletPaths: beforeDiagnostics.writingReport.interviewCandidatePaths,
    });
    const planRes = await invokeTurn(planPrompt, DEEP_PLAN_MAX_TOKENS, 0.25);
    const parsedPlan = extractJsonObject(planRes.content);
    // Resilient check: if an LLM already returned full resume sections in Turn 1, reuse directly
    if (
      parsedPlan &&
      (typeof parsedPlan.summary === "string" ||
        Array.isArray(parsedPlan.experience) ||
        Array.isArray(parsedPlan.skills) ||
        Array.isArray(parsedPlan.projects))
    ) {
      preDraftResponse = planRes;
    } else {
      gapPlanJson = parsedPlan ? JSON.stringify(parsedPlan) : planRes.content.slice(0, 1200);
    }
  }

  // 4. Authoring Turn (Quick Rewrite Turn 1 OR Deep Tailor Draft Turn)
  const draftResponse =
    preDraftResponse ??
    (await invokeTurn(
      buildHarnessRewritePrompt({
        mode,
        baseStructured: request.baseStructured,
        job: request.job,
        selectedKeywords,
        selectedSections: allowedSections,
        verifiedMemories: topVerifiedMemories,
        gapPlanJson,
        additionalNotes: request.additionalNotes,
        tweakInstruction: request.tweakInstruction,
        tweakHistory: request.tweakHistory,
      }),
      mode === "deep" ? DEEP_DRAFT_MAX_TOKENS : QUICK_MAX_TOKENS,
      0.35
    ));

  const parsedDraft = extractJsonObject(draftResponse.content);
  if (!parsedDraft) {
    throw new Error(
      "The AI model did not return valid structured JSON. Please try again or switch models."
    );
  }

  let candidateStructured = buildCandidateStructuredFromParsed(
    parsedDraft,
    request.baseStructured
  );
  const citedMemoryIds = resolveCitedMemoryIds(
    parsedDraft.citedMemoryIds,
    topVerifiedMemories
  );
  const rawAssistantReply =
    typeof parsedDraft.assistantReply === "string"
      ? parsedDraft.assistantReply.trim()
      : typeof parsedDraft.message === "string"
        ? parsedDraft.message.trim()
        : "";

  // 5. Deterministic Post-Processing #1: Scrub em-dashes & AI clichés (protecting JD & master resume)
  const scrubbed1 = removeAiPhrasesFromResume(candidateStructured, {
    jobDescription: request.job.description ?? "",
    protectedText: baseMarkdown,
    editableSections: allowedSections,
  });
  candidateStructured = scrubbed1.structured;
  const removedAiPhrasesSet = new Set(scrubbed1.removedPhrases);

  // 6. Deterministic Verification Gate #1
  let gate = enforceLockedFieldsAndVerify({
    baseStructured: request.baseStructured,
    candidateStructured,
    selectedSections: allowedSections,
    selectedKeywords,
    verifiedMemories: topVerifiedMemories,
    allMemoriesForGuardTest: request.careerMemories,
    job: request.job,
    revertHardViolations: true,
  });

  // Check writing quality hard findings on the sanitized candidate
  let postDraftWriting = computeWritingReport(gate.sanitizedStructured, language);
  const editableHardWritingPaths = postDraftWriting.hardPaths.filter((p) => {
    if (p === "summary") return allowedSections.includes("summary");
    if (p.startsWith("experience[")) return allowedSections.includes("experience");
    if (p.startsWith("projects[")) return allowedSections.includes("projects");
    return false;
  });

  // 7. Deep Tailor ONLY: At most 1 automatic critic self-repair turn on violation
  const repairTargetsMap = new Map<string, RepairTarget>();

  for (const warning of gate.bulletWarnings) {
    if (warning.path === "skills") continue;
    if (warning.severity === "error") {
      repairTargetsMap.set(warning.path, {
        path: warning.path,
        originalText: warning.originalText,
        draftText: warning.candidateText,
        problems: [...warning.reasons],
      });
    }
  }
  for (const hardPath of editableHardWritingPaths) {
    const existing = repairTargetsMap.get(hardPath);
    const hardRules = postDraftWriting.findings
      .filter((f) => f.path === hardPath && f.severity === "hard")
      .map((f) => `${f.rule}: ${f.message}`);
    if (existing) {
      existing.problems.push(...hardRules);
    } else {
      const orig = getUnitTextAtPath(request.baseStructured, hardPath) ?? "";
      const curr = getUnitTextAtPath(gate.sanitizedStructured, hardPath) ?? orig;
      repairTargetsMap.set(hardPath, {
        path: hardPath,
        originalText: orig,
        draftText: curr,
        problems: hardRules,
      });
    }
  }

  const shouldAttemptSelfRepair =
    mode === "deep" &&
    repairTargetsMap.size > 0 &&
    repairTurnsUsed < MAX_SELF_REPAIR_TURNS &&
    turnsUsed < maxTurns;

  if (shouldAttemptSelfRepair) {
    repairTurnsUsed += 1;
    const repairPrompt = buildCriticSelfRepairPrompt({
      targets: Array.from(repairTargetsMap.values()),
      selectedKeywords,
      verifiedMemories: topVerifiedMemories,
    });

    const repairResponse = await invokeTurn(
      repairPrompt,
      REPAIR_MAX_TOKENS,
      0.2
    );
    const parsedRepair = extractJsonObject(repairResponse.content);

    // Start from the safe sanitized candidate (preserving already-valid edits & locked fields)
    const repairedCandidate = cloneStructured(gate.sanitizedStructured);
    const allowedTargetPaths = new Set(repairTargetsMap.keys());
    const rawChanges = Array.isArray(parsedRepair?.changes)
      ? (parsedRepair.changes as Array<Record<string, unknown>>)
      : [];

    for (const change of rawChanges) {
      if (!change || typeof change !== "object") continue;
      const fallbackPath = typeof change.path === "string" ? change.path.trim() : "";
      const resolvedPath = pathForOriginal(
        request.baseStructured,
        change.original,
        fallbackPath
      );
      if (!allowedTargetPaths.has(resolvedPath)) continue;
      const newValue =
        typeof change.value === "string"
          ? scrubEmDashes(change.value)
          : "";
      if (newValue) {
        setUnitTextAtPath(repairedCandidate, resolvedPath, newValue);
      }
    }

    const scrubbed2 = removeAiPhrasesFromResume(repairedCandidate, {
      jobDescription: request.job.description ?? "",
      protectedText: baseMarkdown,
      editableSections: allowedSections,
    });
    for (const phrase of scrubbed2.removedPhrases) {
      removedAiPhrasesSet.add(phrase);
    }

    // Re-run deterministic Verification Gate #2 (never loops a 2nd repair turn)
    gate = enforceLockedFieldsAndVerify({
      baseStructured: request.baseStructured,
      candidateStructured: scrubbed2.structured,
      selectedSections: allowedSections,
      selectedKeywords,
      verifiedMemories: topVerifiedMemories,
      allMemoriesForGuardTest: request.careerMemories,
      job: request.job,
      revertHardViolations: true,
    });
    postDraftWriting = computeWritingReport(gate.sanitizedStructured, language);
  }

  const finalStructured = gate.sanitizedStructured;
  const finalContent = serializeStructuredResumeToMarkdown(finalStructured);
  const modifiedSections = computeModifiedSections(
    request.baseStructured,
    finalStructured,
    allowedSections
  );
  const changes = extractBulletChanges(
    request.baseStructured,
    finalStructured,
    citedMemoryIds
  );

  // 8. Post-flight $0-LLM Deterministic Diagnostics (After Snapshot)
  const afterDiagnostics = computeHarnessDiagnosticsSnapshot({
    structured: finalStructured,
    markdown: finalContent,
    profileMeta: {
      id: request.baseProfile.id,
      name: request.baseProfile.name,
      targetRole: request.job.title || request.baseProfile.targetRole,
    },
    job: request.job,
    scoringOptions: deps.scoringOptions,
    language,
  });

  const assistantReply =
    rawAssistantReply ||
    (modifiedSections.length > 0
      ? `Tailored ${modifiedSections.join(", ")} using ${mode === "deep" ? "Deep Tailor" : "Quick Rewrite"} with verified grounding.`
      : "Reviewed your Resume Profile — all selected sections were preserved cleanly.");

  const usage: TailoringHarnessUsage = {
    mode,
    turnsUsed,
    maxTurns,
    repairTurnsUsed,
    promptTokens,
    completionTokens,
    totalTokens,
    cacheReadTokens,
    cacheCreationTokens,
    provider: resolvedProvider,
    model: resolvedModel,
  };

  return {
    mode,
    structuredContent: finalStructured,
    content: finalContent,
    assistantReply,
    modifiedSections,
    changes,
    citedMemoryIds,
    beforeDiagnostics,
    afterDiagnostics,
    verification: {
      passed: gate.passed,
      lockedFieldViolations: gate.lockedFieldViolations,
      bulletWarnings: gate.bulletWarnings,
      removedAiPhrases: Array.from(removedAiPhrasesSet),
    },
    usage,
  };
}
