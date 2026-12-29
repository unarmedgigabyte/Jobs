import type {
  CloudResumeProfile,
  CvDiffEntry,
  StructuredResumeContent,
} from "@/lib/types";
import { resolveStructuredResumeContent } from "@/lib/structured-resume";

/**
 * Computes human-readable before/after diff entries between the base Resume Profile
 * and the tailored Resume Profile so PDF Review & Apply can highlight and summarize
 * every rewritten summary, bullet, or newly added skill.
 */
export function computeTailoredDiffEntries(
  baseStructured: StructuredResumeContent | null | undefined,
  tailoredStructured: StructuredResumeContent | null | undefined
): CvDiffEntry[] {
  if (!baseStructured || !tailoredStructured) return [];

  const diffs: CvDiffEntry[] = [];
  const norm = (value: string) => value.trim().replace(/\s+/g, " ");

  const baseSummary = norm(baseStructured.summary || "");
  const nextSummary = norm(tailoredStructured.summary || "");
  if (nextSummary && nextSummary !== baseSummary) {
    diffs.push({
      id: "diff-summary",
      section: "Summary",
      original: baseSummary,
      rewritten: nextSummary,
      reason: "Tailored professional summary",
    });
  }

  const baseSkillKeys = new Set(
    baseStructured.skills.map((s) => s.trim().toLowerCase())
  );
  const addedSkills = tailoredStructured.skills.filter(
    (s) => s.trim() && !baseSkillKeys.has(s.trim().toLowerCase())
  );
  if (addedSkills.length > 0) {
    diffs.push({
      id: "diff-skills",
      section: "Skills",
      original: baseStructured.skills.join(", "),
      rewritten: tailoredStructured.skills.join(", "),
      reason: `Added: ${addedSkills.join(", ")}`,
    });
  }

  for (let i = 0; i < tailoredStructured.experience.length; i += 1) {
    const nextExp = tailoredStructured.experience[i];
    const baseExp =
      baseStructured.experience.find(
        (e) => e.id && nextExp.id && e.id === nextExp.id
      ) ?? baseStructured.experience[i];
    const baseBullets = baseExp?.bullets ?? [];
    for (let b = 0; b < nextExp.bullets.length; b += 1) {
      const nextBullet = norm(nextExp.bullets[b] || "");
      const origBullet = norm(baseBullets[b] || "");
      if (nextBullet && nextBullet !== origBullet) {
        diffs.push({
          id: `diff-exp-${i}-${b}`,
          section: nextExp.company
            ? `${nextExp.title || "Experience"} · ${nextExp.company}`
            : nextExp.title || "Work Experience",
          original: origBullet,
          rewritten: nextBullet,
          reason: origBullet ? "Rewritten bullet" : "Added bullet",
        });
      }
    }
  }

  for (let i = 0; i < tailoredStructured.projects.length; i += 1) {
    const nextProj = tailoredStructured.projects[i];
    const baseProj =
      baseStructured.projects.find(
        (p) => p.id && nextProj.id && p.id === nextProj.id
      ) ?? baseStructured.projects[i];
    const baseBullets = baseProj?.bullets ?? [];
    for (let b = 0; b < nextProj.bullets.length; b += 1) {
      const nextBullet = norm(nextProj.bullets[b] || "");
      const origBullet = norm(baseBullets[b] || "");
      if (nextBullet && nextBullet !== origBullet) {
        diffs.push({
          id: `diff-proj-${i}-${b}`,
          section: nextProj.name ? `Project · ${nextProj.name}` : "Projects",
          original: origBullet,
          rewritten: nextBullet,
          reason: origBullet ? "Rewritten project bullet" : "Added project bullet",
        });
      }
    }
  }

  return diffs;
}

/**
 * Resolves before/after diff entries for `?review=tailored` extension direct uploads
 * by comparing the saved tailored Resume Profile against its base Resume Profile
 * (explicit `baseProfileId`, master Resume Profile, or most recent other profile).
 */
export function resolveTailoredReviewDiffEntries(params: {
  profiles: readonly CloudResumeProfile[];
  selectedProfileId?: string | null;
  baseProfileId?: string | null;
  activeProfileId?: string | null;
}): CvDiffEntry[] {
  const { profiles, selectedProfileId, baseProfileId, activeProfileId } = params;
  if (profiles.length < 2) return [];

  const tailoredProfile =
    (selectedProfileId
      ? profiles.find((p) => p.id === selectedProfileId)
      : undefined) ??
    (activeProfileId
      ? profiles.find((p) => p.id === activeProfileId)
      : undefined) ??
    profiles.find((p) => p.isActive) ??
    profiles[0];

  if (!tailoredProfile) return [];

  const otherProfiles = profiles.filter((p) => p.id !== tailoredProfile.id);
  if (otherProfiles.length === 0) return [];

  const baseProfile =
    (baseProfileId
      ? otherProfiles.find((p) => p.id === baseProfileId)
      : undefined) ??
    otherProfiles.find((p) => p.isMaster) ??
    [...otherProfiles].sort((a, b) =>
      (b.updatedAt || "").localeCompare(a.updatedAt || "")
    )[0];

  if (!baseProfile) return [];

  const baseStructured = resolveStructuredResumeContent({
    content: baseProfile.content,
    structuredContent: baseProfile.structuredContent,
    parsedSkills: baseProfile.parsedSkills,
  });
  const tailoredStructured = resolveStructuredResumeContent({
    content: tailoredProfile.content,
    structuredContent: tailoredProfile.structuredContent,
    parsedSkills: tailoredProfile.parsedSkills,
  });

  return computeTailoredDiffEntries(baseStructured, tailoredStructured);
}
