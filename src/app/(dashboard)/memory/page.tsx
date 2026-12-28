import {
  extractRoleOptionsFromResume,
  listCareerMemories,
  type CareerMemoryRecord,
  type LinkedRoleOption,
} from "@/lib/career-memory";
import {
  listCareerInterviewSessions,
  type CareerInterviewSessionRecord,
} from "@/lib/career-interview";
import { listResumeProfiles } from "@/lib/resume-profiles";
import type { CloudResumeProfile } from "@/lib/types";
import type { WebAiActiveResumeInput } from "@/lib/web-ai-prompt";
import { CareerMemoryWorkspace } from "@/components/memory/CareerMemoryWorkspace";

interface MemoryPageProps {
  searchParams?: Promise<{
    review?: string | string[];
    source?: string | string[];
    captureTooLarge?: string | string[];
  }>;
}

function readSingleParam(val: string | string[] | undefined): string | null {
  if (typeof val === "string") return val.trim() || null;
  if (Array.isArray(val) && typeof val[0] === "string") return val[0].trim() || null;
  return null;
}

export default async function MemoryPage({ searchParams }: MemoryPageProps) {
  const resolvedParams = searchParams ? await searchParams : {};
  const reviewParam = readSingleParam(resolvedParams.review);
  const sourceParam = readSingleParam(resolvedParams.source);
  const captureTooLargeParam = readSingleParam(resolvedParams.captureTooLarge);
  const initialExtensionReview =
    reviewParam === "extension"
      ? {
          active: true,
          sourceProvider: sourceParam,
          captureTooLarge: captureTooLargeParam === "1" || captureTooLargeParam === "true",
        }
      : null;

  let memories: CareerMemoryRecord[] = [];
  let interviewSessions: CareerInterviewSessionRecord[] = [];
  let resumeProfiles: CloudResumeProfile[] = [];
  let roleOptions: LinkedRoleOption[] = [];
  let activeResumeName: string | null = null;
  let activeResume: (WebAiActiveResumeInput & { id?: string }) | null = null;
  let loadError: string | null = null;

  try {
    const [loadedMemories, loadedSessions, resumeResult] = await Promise.all([
      listCareerMemories(),
      listCareerInterviewSessions().catch(() => []),
      listResumeProfiles().catch(() => ({
        profiles: [],
        activeProfileId: null,
      })),
    ]);
    memories = loadedMemories;
    interviewSessions = loadedSessions;
    resumeProfiles = resumeResult.profiles;

    const activeResumeProfile =
      resumeProfiles.find((p) => p.isActive) ??
      resumeProfiles[0] ??
      null;
    if (activeResumeProfile) {
      activeResumeName = activeResumeProfile.name;
      activeResume = {
        id: activeResumeProfile.id,
        name: activeResumeProfile.name,
        targetRole: activeResumeProfile.targetRole,
        content: activeResumeProfile.content,
        structuredContent: activeResumeProfile.structuredContent,
        parsedSkills: activeResumeProfile.parsedSkills,
      };
      roleOptions = extractRoleOptionsFromResume(activeResumeProfile);
    }
  } catch (err) {
    loadError =
      err instanceof Error ? err.message : "Failed to load Career Memory.";
  }

  return (
    <CareerMemoryWorkspace
      initialMemories={memories}
      initialInterviewSessions={interviewSessions}
      resumeProfiles={resumeProfiles}
      roleOptions={roleOptions}
      activeResumeName={activeResumeName}
      activeResume={activeResume}
      initialLoadError={loadError}
      initialExtensionReview={initialExtensionReview}
    />
  );
}
