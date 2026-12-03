/**
 * Prompt builders for FlowFRU's unified Tailoring Harness.
 * Adapted from `srbhr/Resume-Matcher` (`prompts/writing.py`, `prompts/templates.py`).
 */

import type { CareerMemoryRecord } from "@/lib/career-memory-types";
import type { JobPosting, StructuredResumeContent } from "@/lib/types";
import {
  TAILORABLE_SECTIONS,
  type TailorableSectionKey,
  type TailoringChatMessage,
} from "../tailoring-drawer-session";
import { sanitizePromptInput } from "./verification";
import type { TailoringDepth } from "./types";

/**
 * Ported directly from `srbhr/Resume-Matcher` (`prompts/writing.py:WRITING_RUBRIC`).
 */
export const WRITING_RUBRIC = `- Start every bullet with a strong action verb in the past tense (present tense for a current role). Never open with "Responsible for", "Helped with", "Assisted in", "Involved in", "Participated in", "Worked on" or "Tasked with".
- Shape each bullet as Challenge, Action, Result (or Google XYZ): the situation, what the candidate did, and what changed because of it.
- State the result. Keep every number in the source or verified Career Memory exactly. Never invent a number, percentage, amount, count or time saved.
- When neither the resume nor verified Career Memory has a number, state the result qualitatively through scope and outcome already supported by the source.
- Keep every fact: each number, name, product, tool, skill and outcome in the original stays in the rewrite. Never add skills missing from the resume unless explicitly ticked in the Candidate-Verified Keyword Checklist.
- One idea per bullet, at most 35 words. No first-person pronouns ("I", "my", "me").
- No em dashes ("—") or double hyphens ("--"). Use a comma, a semicolon or a new sentence.
- Avoid stock AI clichés such as "spearheaded", "leveraged", "orchestrated", "utilized", "synergy", "cutting-edge" and "world-class".`;

export const HARNESS_SYSTEM_PROMPT = `You are FlowFRU's grounded ATS Resume Tailoring Harness.
Respond strictly with a single valid JSON object inside a \`\`\`json\`\`\` code block.

CRITICAL TRUTHFULNESS & LOCKED-FIELD RULES:
1. NEVER mutate biographical identity fields: contact info, education (schools, degrees, fields, dates), experience identity (id, title, company, location, startDate, endDate, current), project identity (id, name, role, startDate, endDate, url), certifications, or languages.
2. NEVER add or remove experience or project entries. NEVER drop existing candidate skills.
3. NEVER fabricate metrics, numbers, percentages, dollar figures, or unverified skills. Only numeric claims already in the Base Resume OR explicitly listed in Verified Career Memory below are permitted.
4. Only introduce new job keywords that are explicitly listed under Candidate-Verified Keywords below.
5. Follow the Writing Rubric strictly:
${WRITING_RUBRIC}`;

function formatVerifiedMemoriesBlock(
  memories: readonly CareerMemoryRecord[]
): string {
  const verified = memories.filter((m) => m.status === "verified");
  if (verified.length === 0) {
    return "Verified Career Memory: NONE. Ground all rewrites strictly in the Base Resume.";
  }

  return verified
    .map((m) => {
      const metrics =
        m.verifiedMetrics.length > 0
          ? `Verified Metrics: ${m.verifiedMetrics
              .map(
                (metric) =>
                  `${metric.value} (${metric.label}${metric.timeframe ? `, ${metric.timeframe}` : ""})`
              )
              .join("; ")}`
          : "Verified Metrics: none";
      const header = `[ID: ${m.id}] ${m.title ?? m.questionPrompt ?? "Career Memory"}${
        m.linkedCompany || m.linkedRole
          ? ` (${[m.linkedRole, m.linkedCompany].filter(Boolean).join(" @ ")})`
          : ""
      }`;
      const body =
        m.kind === "experience_story"
          ? [
              m.context ? `Context: ${sanitizePromptInput(m.context)}` : "",
              m.actionsAndDecisions
                ? `Actions & Decisions: ${sanitizePromptInput(m.actionsAndDecisions)}`
                : "",
            ]
              .filter(Boolean)
              .join(" | ")
          : `Answer: ${sanitizePromptInput(m.answer ?? "")}`;
      return `- ${header}\n  ${body}\n  ${metrics}\n  Skills: ${m.skills.join(", ") || "none"}`;
    })
    .join("\n");
}

function buildSchemaHint(allowedSections: readonly TailorableSectionKey[]): string {
  const lines = [
    `  "assistantReply": "Concise 1-2 sentence summary of grounded edits applied."`,
    `  "citedMemoryIds": ["mem-id-if-used"]`,
  ];
  if (allowedSections.includes("summary")) {
    lines.push(`  "summary": "2-3 sentence tailored summary without em-dashes."`);
  }
  if (allowedSections.includes("skills")) {
    lines.push(`  "skills": ["Existing Skill 1", "Ticked Skill 2"]`);
  }
  if (allowedSections.includes("experience")) {
    lines.push(
      `  "experience": [{ "id": "exp-1", "title": "<LOCKED>", "company": "<LOCKED>", "location": "<LOCKED>", "startDate": "<LOCKED>", "endDate": "<LOCKED>", "current": true, "bullets": ["Strong XYZ/CAR bullet grounded in resume or verified Career Memory"] }]`
    );
  }
  if (allowedSections.includes("projects")) {
    lines.push(
      `  "projects": [{ "id": "proj-1", "name": "<LOCKED>", "bullets": ["Strong grounded project bullet"] }]`
    );
  }
  return `{\n${lines.join(",\n")}\n}`;
}

export const ONE_PAGE_PROMPT_BUDGET_BLOCK = `ONE-PAGE BUDGET (STRICT — TARGET SINGLE PAGE):
- Keep the entire tailored resume concise enough to fit cleanly on a single US Letter page (~420 total words max).
- Summary: at most 2 crisp sentences (<= 45 words).
- Experience & Project bullets: <= 22 words per bullet; prioritize the highest-impact 3–4 bullets for recent roles and 2–3 for older roles.
- Never sacrifice locked biographical fields, grounded metrics, or candidate-verified keywords.`;

export function buildGapPlanPrompt(params: {
  baseStructured: StructuredResumeContent;
  job: Partial<JobPosting>;
  selectedKeywords: readonly string[];
  selectedSections: readonly TailorableSectionKey[];
  verifiedMemories: readonly CareerMemoryRecord[];
  weakBulletPaths: readonly string[];
  onePageTarget?: boolean;
}): string {
  const safeJd = sanitizePromptInput(params.job.description ?? "").slice(0, 3500);
  const onePageEnabled = params.onePageTarget !== false;
  return `Analyze the gaps between this candidate's Base Resume and the Target Job Posting, and map Verified Career Memory evidence to specific editable sections/bullets.

TARGET JOB:
- Title: ${sanitizePromptInput(params.job.title ?? "Target Role")}
- Company: ${sanitizePromptInput(params.job.company ?? "Target Company")}
- Description: ${safeJd || "Align with target role and candidate-verified keywords."}

EDITABLE SECTIONS: ${params.selectedSections.join(", ")}
CANDIDATE-VERIFIED KEYWORDS (TICKED): ${params.selectedKeywords.length > 0 ? params.selectedKeywords.join(", ") : "NONE"}
WEAK / UNQUANTIFIED BULLET PATHS DETECTED: ${params.weakBulletPaths.length > 0 ? params.weakBulletPaths.join(", ") : "none"}
${onePageEnabled ? `\n${ONE_PAGE_PROMPT_BUDGET_BLOCK}\n` : ""}

VERIFIED CAREER MEMORY:
${formatVerifiedMemoriesBlock(params.verifiedMemories)}

BASE RESUME:
\`\`\`json
${JSON.stringify(params.baseStructured, null, 2)}
\`\`\`

Return ONLY valid JSON:
\`\`\`json
{
  "targetMemoryIds": ["id-of-relevant-verified-memory"],
  "targetSkills": ["only-ticked-or-existing-skills"],
  "bulletPlan": [
    { "path": "experience[0].bullets[0]", "goal": "Brief XYZ/CAR rewrite goal grounded in source or verified memory" }
  ]
}
\`\`\``;
}

export function buildHarnessRewritePrompt(params: {
  mode: TailoringDepth;
  baseStructured: StructuredResumeContent;
  job: Partial<JobPosting>;
  selectedKeywords: readonly string[];
  selectedSections: readonly TailorableSectionKey[];
  verifiedMemories: readonly CareerMemoryRecord[];
  gapPlanJson?: string | null;
  additionalNotes?: string;
  tweakInstruction?: string;
  tweakHistory?: readonly TailoringChatMessage[];
  onePageTarget?: boolean;
}): string {
  const frozenSections = TAILORABLE_SECTIONS.filter(
    (s) => !params.selectedSections.includes(s)
  );
  const safeJd = sanitizePromptInput(params.job.description ?? "").slice(0, 3500);
  const safeNotes = params.additionalNotes
    ? sanitizePromptInput(params.additionalNotes)
    : "";
  const safeTweak = params.tweakInstruction
    ? sanitizePromptInput(params.tweakInstruction)
    : "";

  const recentHistory = (params.tweakHistory ?? [])
    .slice(-6)
    .map((m) => `${m.role === "user" ? "Candidate" : "Assistant"}: ${sanitizePromptInput(m.content)}`)
    .join("\n");

  const depthInstruction =
    params.mode === "deep"
      ? "MODE: Deep Tailor — Restructure weak bullets into high-impact Challenge-Action-Result (XYZ/CAR) bullets grounded in Verified Career Memory IDs (cite used IDs in `citedMemoryIds`). Keep every locked field 100% verbatim."
      : "MODE: Quick Rewrite — Single-pass grounded rewrite optimizing editable sections cleanly using Base Resume + Verified Career Memory + Ticked Keywords. Keep every locked field 100% verbatim.";

  const onePageEnabled = params.onePageTarget !== false;

  return `${depthInstruction}

SECTION LOCKS:
- EDITABLE SECTIONS: ${params.selectedSections.join(", ")}
- FROZEN / IMMUTABLE: ${[...frozenSections, "contact", "education", "certifications", "languages"].join(", ")}
- LOCKED IDENTITY FIELDS (MUST STAY VERBATIM): experience[].title, experience[].company, experience[].location, experience[].startDate, experience[].endDate, experience[].current, projects[].name, projects[].role, projects[].startDate, projects[].endDate, projects[].url.
${onePageEnabled ? `\n${ONE_PAGE_PROMPT_BUDGET_BLOCK}\n` : ""}

TARGET JOB POSTING:
- Title: ${sanitizePromptInput(params.job.title ?? "Target Role")}
- Company: ${sanitizePromptInput(params.job.company ?? "Target Company")}
- Description:
\`\`\`
${safeJd || "Align with target role and candidate-verified keywords."}
\`\`\`

CANDIDATE-VERIFIED KEYWORDS (ONLY new skills allowed):
${params.selectedKeywords.length > 0 ? params.selectedKeywords.join(", ") : "NONE — do NOT add any new skill missing from Base Resume."}

VERIFIED CAREER MEMORY (ONLY verified metrics/facts below may be cited):
${formatVerifiedMemoriesBlock(params.verifiedMemories)}
${params.gapPlanJson ? `\nGAP & MEMORY PLAN:\n${params.gapPlanJson}\n` : ""}${safeNotes ? `\nCANDIDATE FOCUS NOTES:\n${safeNotes}\n` : ""}${recentHistory ? `\nRECENT TAILORING CONVERSATION:\n${recentHistory}\n` : ""}${safeTweak ? `\nCANDIDATE TWEAK INSTRUCTION:\n${safeTweak}\n` : ""}
BASE STRUCTURED RESUME:
\`\`\`json
${JSON.stringify(params.baseStructured, null, 2)}
\`\`\`

Return ONLY valid JSON inside a \`\`\`json\`\`\` block matching:
\`\`\`json
${buildSchemaHint(params.selectedSections)}
\`\`\``;
}

export interface RepairTarget {
  path: string;
  originalText: string;
  draftText: string;
  problems: string[];
}

/**
 * Ported & adapted from `srbhr/Resume-Matcher` (`prompts/writing.py:WRITING_REWRITE_PROMPT`).
 * Runs at most ONCE in Deep Tailor when deterministic verification or hard writing rules fail.
 */
export function buildCriticSelfRepairPrompt(params: {
  targets: readonly RepairTarget[];
  selectedKeywords: readonly string[];
  verifiedMemories: readonly CareerMemoryRecord[];
  onePageTarget?: boolean;
}): string {
  const onePageEnabled = params.onePageTarget !== false;
  const maxBulletWords = onePageEnabled ? 22 : 35;
  const targetLines = params.targets
    .map(
      (t) =>
        `- PATH: ${t.path}\n  ORIGINAL: ${t.originalText}\n  FAILED DRAFT: ${t.draftText}\n  VIOLATIONS TO FIX: ${t.problems.join(" | ")}`
    )
    .join("\n");

  return `You are FlowFRU's strict Verification Self-Repair Critic.
Fix ONLY the flagged lines listed below so they pass every verification and writing rule. Output ONLY valid JSON.

HARD RULES:
1. Rewrite ONLY the listed paths. Copy each \`path\` and \`original\` verbatim.
2. NEVER invent numbers, percentages, dollar amounts, or metrics. Only numbers present in ORIGINAL or Verified Career Memory below are allowed.
3. NEVER introduce unchecked skills. Allowed added keywords: ${params.selectedKeywords.length > 0 ? params.selectedKeywords.join(", ") : "NONE"}.
4. Fix every weak opener ("Responsible for", "Helped with"), em-dash ("—", "--"), or AI cliché.
5. Keep bullets <= ${maxBulletWords} words, active voice, no first-person pronouns.${onePageEnabled ? " Keep edits concise to respect the strict one-page resume budget." : ""}

VERIFIED CAREER MEMORY:
${formatVerifiedMemoriesBlock(params.verifiedMemories)}

FLAGGED LINES TO REPAIR:
${targetLines}

Output this exact JSON inside a \`\`\`json\`\`\` block:
\`\`\`json
{
  "changes": [
    {
      "path": "experience[0].bullets[1]",
      "original": "exact original text",
      "value": "repaired truthful line",
      "reason": "what violation was fixed"
    }
  ]
}
\`\`\``;
}
