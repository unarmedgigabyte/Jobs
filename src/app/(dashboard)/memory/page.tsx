import {
  extractRoleOptionsFromResume,
  listCareerMemories,
  type CareerMemoryRecord,
  type LinkedRoleOption,
} from "@/lib/career-memory";
import { listResumeProfiles } from "@/lib/resume-profiles";
import { CareerMemoryWorkspace } from "@/components/memory/CareerMemoryWorkspace";

export default async function MemoryPage() {
  let memories: CareerMemoryRecord[] = [];
  let roleOptions: LinkedRoleOption[] = [];
  let activeResumeName: string | null = null;
  let loadError: string | null = null;

  try {
    const [loadedMemories, resumeResult] = await Promise.all([
      listCareerMemories(),
      listResumeProfiles().catch(() => ({
        profiles: [],
        activeProfileId: null,
      })),
    ]);
    memories = loadedMemories;

    const activeResume =
      resumeResult.profiles.find((p) => p.isActive) ??
      resumeResult.profiles[0] ??
      null;
    if (activeResume) {
      activeResumeName = activeResume.name;
      roleOptions = extractRoleOptionsFromResume(activeResume);
    }
  } catch (err) {
    loadError =
      err instanceof Error ? err.message : "Failed to load Career Memory.";
  }

  return (
    <CareerMemoryWorkspace
      initialMemories={memories}
      roleOptions={roleOptions}
      activeResumeName={activeResumeName}
      initialLoadError={loadError}
    />
  );
}
