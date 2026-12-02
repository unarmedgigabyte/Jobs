/**
 * Deterministic ($0-LLM) Writing & Impact Quality Diagnostics and AI-Phrase Scrubbing.
 * Ported & adapted from `srbhr/Resume-Matcher` (`writing_quality.py`, `prompts/refinement.py`, `refiner.py`).
 */

import { hasSkillToken } from "@/lib/skill-match";
import type { StructuredResumeContent } from "@/lib/types";
import type { TailorableSectionKey } from "../tailoring-drawer-session";
import type { WritingFinding, WritingReport, WritingRuleId } from "./types";

export const EM_DASH_RE = /—|(?<![\w-])-{2,3}(?![\w-])|(?<=\w)-{2,3}(?=\w)/g;
const EM_DASH_TEST_RE = /—|(?<![\w-])-{2,3}(?![\w-])|(?<=\w)-{2,3}(?=\w)/;

/**
 * Weak openers describing proximity to work rather than owned action.
 * Ported from `srbhr/Resume-Matcher` (`WEAK_OPENERS`) + bilingual Spanish equivalents.
 */
export const WEAK_OPENERS: readonly string[] = [
  "responsible for",
  "helped with",
  "helped to",
  "helped",
  "assisted with",
  "assisted in",
  "assisted",
  "involved in",
  "participated in",
  "worked on",
  "tasked with",
  "duties included",
  "in charge of",
  // Spanish equivalents for Mexico / LatAm bilingual resumes
  "responsable de",
  "encargado de",
  "encargada de",
  "apoyo en",
  "ayudé a",
  "ayude a",
  "ayudé en",
  "ayude en",
  "participé en",
  "participe en",
] as const;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const WEAK_OPENER_RE = new RegExp(
  `^[^\\p{L}\\p{N}]*(?:${WEAK_OPENERS.map(escapeRegex).join("|")})(?![\\p{L}\\p{N}])`,
  "iu"
);

const FIRST_PERSON_RE = /\bI\b|\b(?:me|my|mine|myself)\b/i;
const PASSIVE_VOICE_RE =
  /\b(?:was|were|been)\s+(?:responsible|tasked|assigned|involved|used|utilized|created|built|managed|handled|made|given)\b/i;
const DIGIT_RE = /\d/;
const WORD_TOKEN_RE = /[\p{L}\p{N}][\p{L}\p{N}_+#./&-]*/gu;

const LONG_BULLET_WORDS = 35;
const REPEATED_OPENER_LIMIT = 3;

const HARD_PENALTY = 40;
const SOFT_PENALTY = 10;
const METRIC_PENALTY = 5;

/**
 * AI Phrase Blacklist ported verbatim from `srbhr/Resume-Matcher` (`prompts/refinement.py`).
 */
export const AI_PHRASE_BLACKLIST: readonly string[] = [
  // Action verbs overused in AI resume writing
  "spearheaded",
  "orchestrated",
  "championed",
  "synergized",
  "leveraged",
  "revolutionized",
  "pioneered",
  "catalyzed",
  "operationalized",
  "architected",
  "envisioned",
  "effectuated",
  "endeavored",
  "facilitated",
  "utilized",
  // Corporate buzzwords
  "synergy",
  "synergies",
  "paradigm",
  "paradigm shift",
  "best-in-class",
  "world-class",
  "cutting-edge",
  "bleeding-edge",
  "game-changer",
  "game-changing",
  "disruptive",
  "disruptor",
  "holistic",
  "robust",
  "scalable",
  "actionable",
  "impactful",
  "proactive",
  "proactively",
  "stakeholder",
  "deliverables",
  "bandwidth",
  "circle back",
  "deep dive",
  "move the needle",
  "low-hanging fruit",
  "touch base",
  "value-add",
  // Filler phrases
  "in order to",
  "for the purpose of",
  "with a view to",
  "at the end of the day",
  "moving forward",
  "going forward",
  "on a daily basis",
  "on a regular basis",
  "in a timely manner",
  "at this point in time",
  "due to the fact that",
  "in the event that",
  "in light of the fact that",
  // Punctuation patterns
  "\u2014",
  "---",
  "--",
] as const;

export const AI_PHRASE_REPLACEMENTS: Record<string, string> = {
  spearheaded: "led",
  orchestrated: "coordinated",
  championed: "advocated for",
  synergized: "collaborated",
  leveraged: "used",
  revolutionized: "transformed",
  pioneered: "introduced",
  catalyzed: "initiated",
  operationalized: "implemented",
  architected: "designed",
  envisioned: "planned",
  effectuated: "completed",
  endeavored: "worked",
  facilitated: "helped",
  utilized: "used",
  synergy: "collaboration",
  synergies: "collaborations",
  paradigm: "approach",
  "paradigm shift": "change",
  "best-in-class": "top-performing",
  "world-class": "high-quality",
  "cutting-edge": "modern",
  "bleeding-edge": "modern",
  "game-changer": "innovation",
  "game-changing": "innovative",
  disruptive: "innovative",
  disruptor: "innovator",
  holistic: "comprehensive",
  robust: "strong",
  scalable: "expandable",
  actionable: "practical",
  impactful: "effective",
  proactive: "active",
  proactively: "actively",
  stakeholder: "team member",
  deliverables: "outputs",
  bandwidth: "capacity",
  "circle back": "follow up",
  "deep dive": "analysis",
  "move the needle": "make progress",
  "low-hanging fruit": "quick wins",
  "touch base": "connect",
  "value-add": "benefit",
  "in order to": "to",
  "for the purpose of": "to",
  "with a view to": "to",
  "at the end of the day": "",
  "moving forward": "",
  "going forward": "",
  "on a daily basis": "daily",
  "on a regular basis": "regularly",
  "in a timely manner": "promptly",
  "at this point in time": "now",
  "due to the fact that": "because",
  "in the event that": "if",
  "in light of the fact that": "since",
  "\u2014": ", ",
  "---": ", ",
  "--": ", ",
};

const PLURAL_REPLACEMENTS: Record<string, string> = {
  paradigm: "approaches",
  "deep dive": "analyses",
  bandwidth: "capacities",
  "low-hanging fruit": "quick wins",
  "move the needle": "make progress",
};

const WORD_AI_PHRASES = [...AI_PHRASE_BLACKLIST]
  .filter((p) => /[a-z]/i.test(p))
  .sort((a, b) => b.length - a.length);

export interface WritingUnit {
  path: string;
  text: string;
  entryKey: string;
  isBullet: boolean;
}

export function iterWritingUnits(data: StructuredResumeContent): WritingUnit[] {
  const units: WritingUnit[] = [];

  if (typeof data.summary === "string" && data.summary.trim()) {
    units.push({
      path: "summary",
      text: data.summary,
      entryKey: "summary",
      isBullet: false,
    });
  }

  for (let i = 0; i < data.experience.length; i++) {
    const entry = data.experience[i];
    if (!entry || !Array.isArray(entry.bullets)) continue;
    for (let j = 0; j < entry.bullets.length; j++) {
      const bullet = entry.bullets[j];
      if (typeof bullet === "string" && bullet.trim()) {
        units.push({
          path: `experience[${i}].bullets[${j}]`,
          text: bullet,
          entryKey: `experience[${i}]`,
          isBullet: true,
        });
      }
    }
  }

  for (let i = 0; i < data.projects.length; i++) {
    const entry = data.projects[i];
    if (!entry || !Array.isArray(entry.bullets)) continue;
    for (let j = 0; j < entry.bullets.length; j++) {
      const bullet = entry.bullets[j];
      if (typeof bullet === "string" && bullet.trim()) {
        units.push({
          path: `projects[${i}].bullets[${j}]`,
          text: bullet,
          entryKey: `projects[${i}]`,
          isBullet: true,
        });
      }
    }
  }

  return units;
}

function collapseWhitespaceLower(text: string): string {
  return text.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Ported from `srbhr/Resume-Matcher` (`writing_quality.py:path_for_original`).
 * Recovers shifted array indices when an LLM copies the original line verbatim.
 */
export function pathForOriginal(
  data: StructuredResumeContent,
  original: unknown,
  fallbackPath: string
): string {
  if (typeof original !== "string" || !original.trim()) {
    return fallbackPath;
  }
  const key = collapseWhitespaceLower(original);
  const matches = iterWritingUnits(data)
    .filter((unit) => collapseWhitespaceLower(unit.text) === key)
    .map((unit) => unit.path);
  return matches.length === 1 ? matches[0] : fallbackPath;
}

function excerpt(text: string, limit = 120): string {
  const collapsed = text.trim().replace(/\s+/g, " ");
  return collapsed.length <= limit
    ? collapsed
    : `${collapsed.slice(0, limit - 1).trimEnd()}…`;
}

function firstWord(text: string): string {
  const match = text.match(WORD_TOKEN_RE);
  return match && match[0] ? match[0].toLowerCase() : "";
}

const RULE_MESSAGES: Record<WritingRuleId, string> = {
  em_dash: "Replace em-dashes or double hyphens with a comma or semicolon.",
  weak_opener:
    'Replace weak opener ("Responsible for", "Helped with") with a direct action verb.',
  first_person: 'Remove first-person pronouns ("I", "my", "me").',
  ai_phrase: "Replace generic AI cliché with plain, concrete language.",
  long_bullet: "Tighten bullet to 35 words or fewer for ATS readability.",
  no_metric:
    "Add a concrete verified metric or scope (or run a Career Interview to capture one).",
  repeated_opener:
    "Vary starting action verbs within the same role to avoid repetition.",
  passive_voice: "Rewrite passive phrasing into active ownership.",
};

export function checkWriting(
  data: StructuredResumeContent,
  language = "en"
): WritingFinding[] {
  const isEnglish = language.toLowerCase().startsWith("en");
  const findings: WritingFinding[] = [];
  const openersByEntry = new Map<string, Map<string, string[]>>();
  const units = iterWritingUnits(data);
  const textByPath = new Map(units.map((u) => [u.path, u.text]));

  for (const unit of units) {
    const snippet = excerpt(unit.text);
    const pushFinding = (rule: WritingRuleId, severity: "hard" | "soft") => {
      findings.push({
        path: unit.path,
        rule,
        severity,
        excerpt: snippet,
        message: RULE_MESSAGES[rule],
      });
    };

    if (EM_DASH_TEST_RE.test(unit.text)) {
      pushFinding("em_dash", "hard");
    }

    if (!isEnglish) {
      continue;
    }

    if (unit.isBullet && WEAK_OPENER_RE.test(unit.text)) {
      pushFinding("weak_opener", "hard");
    }

    if (FIRST_PERSON_RE.test(unit.text)) {
      pushFinding("first_person", "soft");
    }

    if (WORD_AI_PHRASES.some((phrase) => hasSkillToken(unit.text, phrase))) {
      pushFinding("ai_phrase", "soft");
    }

    if (unit.isBullet && unit.text.trim().split(/\s+/).length > LONG_BULLET_WORDS) {
      pushFinding("long_bullet", "soft");
    }

    if (unit.isBullet && !DIGIT_RE.test(unit.text)) {
      pushFinding("no_metric", "soft");
    }

    if (unit.isBullet && PASSIVE_VOICE_RE.test(unit.text)) {
      pushFinding("passive_voice", "soft");
    }

    if (unit.isBullet) {
      const opener = firstWord(unit.text);
      if (opener) {
        let byWord = openersByEntry.get(unit.entryKey);
        if (!byWord) {
          byWord = new Map<string, string[]>();
          openersByEntry.set(unit.entryKey, byWord);
        }
        const list = byWord.get(opener) ?? [];
        list.push(unit.path);
        byWord.set(opener, list);
      }
    }
  }

  for (const byWord of openersByEntry.values()) {
    for (const paths of byWord.values()) {
      if (paths.length >= REPEATED_OPENER_LIMIT) {
        for (const path of paths.slice(1)) {
          findings.push({
            path,
            rule: "repeated_opener",
            severity: "soft",
            excerpt: excerpt(textByPath.get(path) ?? ""),
            message: RULE_MESSAGES.repeated_opener,
          });
        }
      }
    }
  }

  return findings;
}

export function computeWritingScore(
  data: StructuredResumeContent,
  findings: WritingFinding[]
): number | null {
  const units = iterWritingUnits(data);
  if (units.length === 0) return null;

  const penalties = new Map<string, number>(units.map((u) => [u.path, 0]));
  for (const finding of findings) {
    const current = penalties.get(finding.path);
    if (current === undefined) continue;
    if (finding.severity === "hard") {
      penalties.set(finding.path, current + HARD_PENALTY);
    } else if (finding.rule === "no_metric") {
      penalties.set(finding.path, current + METRIC_PENALTY);
    } else {
      penalties.set(finding.path, current + SOFT_PENALTY);
    }
  }

  let total = 0;
  for (const penalty of penalties.values()) {
    total += Math.max(0, 100 - penalty);
  }
  return Math.round(total / units.length);
}

export function computeWritingReport(
  data: StructuredResumeContent,
  language = "en"
): WritingReport {
  const findings = checkWriting(data, language);
  const score = computeWritingScore(data, findings);

  const hardPathsSet = new Set<string>();
  const interviewCandidatesSet = new Set<string>();

  for (const finding of findings) {
    if (finding.severity === "hard") {
      hardPathsSet.add(finding.path);
    }
    if (
      finding.path !== "summary" &&
      (finding.rule === "no_metric" ||
        finding.rule === "weak_opener" ||
        finding.rule === "passive_voice")
    ) {
      interviewCandidatesSet.add(finding.path);
    }
  }

  return {
    score,
    findings,
    hardPaths: Array.from(hardPathsSet),
    interviewCandidatePaths: Array.from(interviewCandidatesSet),
  };
}

export function scrubEmDashes(text: string): string {
  return text
    .replace(EM_DASH_RE, ", ")
    .replace(/\s+,/g, ",")
    .replace(/,\s*,+/g, ",")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function buildPhraseRegex(phrase: string): RegExp {
  const startsWord = /[a-z0-9]/i.test(phrase[0] ?? "");
  const endsWord = /[a-z0-9]/i.test(phrase[phrase.length - 1] ?? "");
  const start = startsWord ? "(?<![\\p{L}\\p{N}])" : "";
  const end = endsWord ? "(s?)(?![\\p{L}\\p{N}])" : "()";
  return new RegExp(`${start}(${escapeRegex(phrase)})${end}`, "giu");
}

function matchCase(original: string, replacement: string): string {
  if (!replacement) return "";
  if (original === original.toUpperCase() && original !== original.toLowerCase()) {
    return replacement.toUpperCase();
  }
  if (
    original[0] &&
    original[0] === original[0].toUpperCase() &&
    original[0] !== original[0].toLowerCase()
  ) {
    return replacement[0].toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

/**
 * Ported from `srbhr/Resume-Matcher` (`refiner.py:remove_ai_phrases`).
 * Replaces AI clichés ONLY when absent from both the JD and the candidate's
 * original master resume (`protectedText`), preserving authentic vocabulary.
 */
export function removeAiPhrasesFromResume(
  data: StructuredResumeContent,
  options: {
    jobDescription?: string;
    protectedText?: string;
    editableSections?: readonly TailorableSectionKey[];
  } = {}
): { structured: StructuredResumeContent; removedPhrases: string[] } {
  const jdLower = (options.jobDescription ?? "").toLowerCase();
  const protectedText = options.protectedText ?? "";
  const editable = new Set<TailorableSectionKey>(
    options.editableSections ?? ["summary", "skills", "experience", "projects"]
  );

  const compiled = AI_PHRASE_BLACKLIST.map((phrase) => ({
    phrase,
    lower: phrase.toLowerCase(),
    regex: buildPhraseRegex(phrase),
  }));

  const protectedPhrases = new Set<string>();
  for (const item of compiled) {
    if (jdLower && jdLower.includes(item.lower)) {
      protectedPhrases.add(item.lower);
      continue;
    }
    if (protectedText && item.regex.test(protectedText)) {
      item.regex.lastIndex = 0;
      protectedPhrases.add(item.lower);
    }
    item.regex.lastIndex = 0;
  }

  const removed = new Set<string>();

  const cleanText = (text: string): string => {
    let cleaned = scrubEmDashes(text);
    for (const item of compiled) {
      if (protectedPhrases.has(item.lower)) continue;
      if (item.phrase === "\u2014" || item.phrase === "---" || item.phrase === "--") {
        continue;
      }
      item.regex.lastIndex = 0;
      if (!item.regex.test(cleaned)) continue;
      item.regex.lastIndex = 0;
      removed.add(item.phrase);

      const baseReplacement = AI_PHRASE_REPLACEMENTS[item.lower] ?? "";
      const pluralReplacement = PLURAL_REPLACEMENTS[item.lower];

      cleaned = cleaned.replace(
        item.regex,
        (_full: string, matchedPhrase: string, pluralSuffix: string) => {
          let chosen = baseReplacement;
          if (pluralSuffix) {
            chosen =
              pluralReplacement ??
              (baseReplacement ? `${baseReplacement}s` : "");
          }
          return matchCase(matchedPhrase, chosen);
        }
      );
    }
    return cleaned.replace(/[ \t]{2,}/g, " ").replace(/\s+([,.;:])/g, "$1").trim();
  };

  const next: StructuredResumeContent = {
    contact: { ...data.contact },
    summary: editable.has("summary") ? cleanText(data.summary) : data.summary,
    skills: [...data.skills],
    experience: data.experience.map((entry) => ({
      ...entry,
      bullets: editable.has("experience")
        ? entry.bullets.map(cleanText)
        : [...entry.bullets],
    })),
    education: data.education.map((entry) => ({ ...entry })),
    projects: data.projects.map((entry) => ({
      ...entry,
      bullets: editable.has("projects")
        ? entry.bullets.map(cleanText)
        : [...entry.bullets],
    })),
    ...(data.certifications
      ? { certifications: data.certifications.map((c) => ({ ...c })) }
      : {}),
    ...(data.languages
      ? { languages: data.languages.map((l) => ({ ...l })) }
      : {}),
  };

  return {
    structured: next,
    removedPhrases: Array.from(removed),
  };
}
