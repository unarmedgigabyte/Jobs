import type { JobPosting } from "@/lib/types";
import { sanitizeJobDescription } from "@/lib/job-description";
import { createSkillMatcher } from "@/lib/skill-match";
import { extractJsonObject } from "./structured-helpers";
import type { LLMProvider } from "./types";

export const MAX_ENRICHED_KEYWORDS = 10;

export const KEYWORD_ENRICHMENT_SYSTEM_PROMPT =
  "You are a precision ATS keyword extractor. Return ONLY a JSON object of the form {\"keywords\": [\"...\"]}. Every keyword MUST appear verbatim in the provided Job Posting text. Never invent or generalize skills that are not explicitly written in the Job Posting.";

export interface KeywordEnrichmentResponse {
  usedLlm: boolean;
  baselineKeywords: string[];
  enrichedKeywords: string[];
  provider?: LLMProvider;
  model?: string;
}

/**
 * Builds a concise prompt instructing an active AI Connection to identify additional
 * concrete, role-specific technical skills, tools, or domain phrases present verbatim
 * in the Job Posting that were not already captured by the deterministic baseline.
 */
export function buildKeywordEnrichmentPrompt(
  job: Partial<JobPosting>,
  baselineKeywords: readonly string[]
): string {
  const plainDesc = sanitizeJobDescription(job.descriptionHtml || job.description || "");
  const trimmedDesc = plainDesc.slice(0, 6000);

  return `Extract up to ${MAX_ENRICHED_KEYWORDS} additional concrete technical skills, tools, frameworks, protocols, or role-specific domain terms from this Job Posting that are NOT already in the baseline list below.

Rules:
1. Every returned keyword MUST appear verbatim in the Job Posting text below.
2. Skip generic soft skills, job benefits, company marketing phrases, and terms already in the baseline list.
3. Keep each keyword concise (1 to 4 words).
4. Return ONLY valid JSON: {"keywords": ["Term 1", "Term 2"]}.

Job Title: ${job.title || "Target Role"}
Already Extracted Baseline Keywords: ${baselineKeywords.length > 0 ? baselineKeywords.join(", ") : "(none)"}

Job Posting Text:
"""
${trimmedDesc}
"""`;
}

/**
 * Parses an LLM keyword enrichment response and deterministically enforces strict
 * verbatim grounding against the Job Posting text and deduplication against the
 * $0 deterministic baseline.
 */
export function parseGroundedEnrichedKeywords(
  rawResponse: string,
  job: Partial<JobPosting>,
  baselineKeywords: readonly string[]
): string[] {
  const parsed = extractJsonObject(rawResponse);
  if (!parsed || !Array.isArray(parsed.keywords)) return [];

  const jdCorpus = `${job.title || ""}\n${sanitizeJobDescription(
    job.descriptionHtml || job.description || ""
  )}`;
  if (!jdCorpus.trim()) return [];

  const jdMatcher = createSkillMatcher(jdCorpus);
  const seenLower = new Set(
    baselineKeywords.map((k) => k.trim().toLowerCase()).filter(Boolean)
  );
  const grounded: string[] = [];

  for (const item of parsed.keywords) {
    if (typeof item !== "string") continue;
    const cleaned = item.replace(/\s+/g, " ").trim();
    if (!cleaned || cleaned.length < 2 || cleaned.length > 42) continue;
    if (cleaned.split(/\s+/).length > 4) continue;

    const lower = cleaned.toLowerCase();
    if (seenLower.has(lower)) continue;

    // Hard grounding gate: keyword must appear in the Job Posting text with safe boundaries
    if (!jdMatcher.has(cleaned)) continue;

    seenLower.add(lower);
    grounded.push(cleaned);
    if (grounded.length >= MAX_ENRICHED_KEYWORDS) break;
  }

  return grounded;
}

/**
 * Client helper to invoke optional LLM keyword enrichment inside a Tailoring Session.
 */
export async function enrichKeywordsWithLlmClient(
  input: {
    job: Partial<JobPosting>;
    provider?: LLMProvider;
    model?: string;
  },
  fetchImpl: typeof fetch = fetch
): Promise<KeywordEnrichmentResponse> {
  const res = await fetchImpl("/api/tailoring/enrich-keywords", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });

  if (!res.ok) {
    let message = `Keyword enrichment failed (${res.status}).`;
    try {
      const errBody = (await res.json()) as { error?: string };
      if (errBody?.error) message = errBody.error;
    } catch {
      // ignore non-JSON body
    }
    throw new Error(message);
  }

  return (await res.json()) as KeywordEnrichmentResponse;
}
