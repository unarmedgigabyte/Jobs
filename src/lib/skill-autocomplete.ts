import { stripDiacritics } from "@/lib/skill-match";
import {
  BILINGUAL_SKILL_ALIASES,
  SKILL_TAXONOMY_CATEGORIES,
} from "@/lib/skill-taxonomy";

export interface SkillAutocompleteSuggestion {
  value: string;
  category: string;
  aliases: readonly string[];
  matchedAlias?: string;
}

interface IndexedSkillItem {
  value: string;
  normValue: string;
  category: string;
  normCategory: string;
  aliases: readonly string[];
  normAliases: readonly string[];
}

function normalizeToken(raw: string): string {
  return stripDiacritics(raw).toLowerCase().replace(/\s+/g, " ").trim();
}

function buildIndexedCatalog(): {
  items: readonly IndexedSkillItem[];
  canonicalByLower: ReadonlyMap<string, string>;
} {
  const seen = new Set<string>();
  const items: IndexedSkillItem[] = [];
  const canonicalByLower = new Map<string, string>();

  for (const group of SKILL_TAXONOMY_CATEGORIES) {
    for (const skill of group.skills) {
      const lower = skill.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);

      const aliases = BILINGUAL_SKILL_ALIASES[skill] ?? [];
      const normAliases = aliases.map(normalizeToken);

      items.push({
        value: skill,
        normValue: normalizeToken(skill),
        category: group.category,
        normCategory: normalizeToken(group.category),
        aliases,
        normAliases,
      });
      canonicalByLower.set(lower, skill);
    }
  }

  return { items, canonicalByLower };
}

const { items: INDEXED_SKILLS, canonicalByLower: CANONICAL_SKILL_MAP } =
  buildIndexedCatalog();

export function searchSkillSuggestions(
  query: string,
  existingSkills: readonly string[],
  limit = 12
): SkillAutocompleteSuggestion[] {
  const existingSet = new Set(existingSkills.map((s) => s.trim().toLowerCase()));
  const normQuery = normalizeToken(query);

  if (!normQuery) {
    const defaults: SkillAutocompleteSuggestion[] = [];
    for (const item of INDEXED_SKILLS) {
      if (existingSet.has(item.value.toLowerCase())) continue;
      defaults.push({
        value: item.value,
        category: item.category,
        aliases: item.aliases,
      });
      if (defaults.length >= limit) break;
    }
    return defaults;
  }

  const tokens = normQuery.split(" ").filter(Boolean);
  const scored: Array<{ suggestion: SkillAutocompleteSuggestion; score: number }> = [];

  for (const item of INDEXED_SKILLS) {
    if (existingSet.has(item.value.toLowerCase())) continue;

    const searchable = [item.normValue, item.normCategory, ...item.normAliases];
    const allMatch = tokens.every((tok) =>
      searchable.some((field) => field.includes(tok))
    );
    if (!allMatch) continue;

    let score = 0;
    let matchedAlias: string | undefined;

    if (item.normValue === normQuery) {
      score = 100;
    } else {
      const exactAliasIdx = item.normAliases.findIndex((a) => a === normQuery);
      if (exactAliasIdx >= 0) {
        score = 92;
        matchedAlias = item.aliases[exactAliasIdx];
      } else if (item.normValue.startsWith(normQuery)) {
        score = 80;
      } else {
        const prefixAliasIdx = item.normAliases.findIndex((a) =>
          a.startsWith(normQuery)
        );
        if (prefixAliasIdx >= 0) {
          score = 68;
          matchedAlias = item.aliases[prefixAliasIdx];
        } else if (item.normValue.includes(normQuery)) {
          score = 50;
        } else {
          const containsAliasIdx = item.normAliases.findIndex((a) =>
            tokens.every((tok) => a.includes(tok))
          );
          if (containsAliasIdx >= 0) {
            score = 42;
            matchedAlias = item.aliases[containsAliasIdx];
          } else {
            score = 25;
          }
        }
      }
    }

    scored.push({
      score,
      suggestion: {
        value: item.value,
        category: item.category,
        aliases: item.aliases,
        ...(matchedAlias ? { matchedAlias } : {}),
      },
    });
  }

  scored.sort(
    (a, b) =>
      b.score - a.score || a.suggestion.value.length - b.suggestion.value.length
  );

  return scored.slice(0, limit).map((s) => s.suggestion);
}

export function shouldOfferCustomSkill(
  query: string,
  suggestions: readonly SkillAutocompleteSuggestion[],
  existingSkills: readonly string[]
): boolean {
  const trimmed = query.trim();
  if (!trimmed || trimmed.includes(",")) return false;

  const normQuery = normalizeToken(trimmed);
  if (!normQuery) return false;

  if (existingSkills.some((s) => normalizeToken(s) === normQuery)) {
    return false;
  }
  if (suggestions.some((s) => normalizeToken(s.value) === normQuery)) {
    return false;
  }
  if (CANONICAL_SKILL_MAP.has(trimmed.toLowerCase())) {
    return false;
  }
  return true;
}

export function addSkillsWithDeduplication(
  existingSkills: readonly string[],
  input: string | readonly string[]
): { nextSkills: string[]; added: string[] } {
  const rawTokens =
    typeof input === "string"
      ? input.split(",")
      : input.flatMap((entry) => entry.split(","));

  const seenLower = new Set(existingSkills.map((s) => s.trim().toLowerCase()));
  const nextSkills = [...existingSkills];
  const added: string[] = [];

  for (const raw of rawTokens) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if (seenLower.has(lower)) continue;

    const canonical = CANONICAL_SKILL_MAP.get(lower) ?? trimmed;
    seenLower.add(canonical.toLowerCase());
    nextSkills.push(canonical);
    added.push(canonical);
  }

  return { nextSkills, added };
}
