import type { StructuredResumeContent } from "@/lib/types";

/**
 * Deep-clones a structured Resume Profile so verification gates, harness passes,
 * and merge routines never mutate caller-owned base structures.
 */
export function cloneStructuredResume(
  structured: StructuredResumeContent
): StructuredResumeContent {
  return {
    contact: { ...structured.contact },
    summary: structured.summary,
    skills: [...structured.skills],
    experience: structured.experience.map((entry) => ({
      ...entry,
      bullets: [...entry.bullets],
    })),
    education: structured.education.map((entry) => ({ ...entry })),
    projects: structured.projects.map((entry) => ({
      ...entry,
      bullets: [...entry.bullets],
    })),
    ...(structured.certifications
      ? {
          certifications: structured.certifications.map((entry) => ({
            ...entry,
          })),
        }
      : {}),
    ...(structured.languages
      ? { languages: structured.languages.map((entry) => ({ ...entry })) }
      : {}),
  };
}

/**
 * Extracts and parses a single JSON object from an LLM completion response,
 * supporting both fenced ```json blocks and raw JSON spans.
 */
export function extractJsonObject(
  rawText: string
): Record<string, unknown> | null {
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
      // continue trying subsequent fenced blocks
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
