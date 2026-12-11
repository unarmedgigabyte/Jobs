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
import type { WebAiActiveResumeInput } from "@/lib/web-ai-prompt";
import { CareerMemoryWorkspace } from "@/components/memory/CareerMemoryWorkspace";

export default async function MemoryPage() {
  let memories: CareerMemoryRecord[] = [];
  let interviewSessions: CareerInterviewSessionRecord[] = [];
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

    const activeResumeProfile =
      resumeResult.profiles.find((p) => p.isActive) ??
      resumeResult.profiles[0] ??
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
      roleOptions={roleOptions}
      activeResumeName={activeResumeName}
      activeResume={activeResume}
      initialLoadError={loadError}
    />
  );
}
