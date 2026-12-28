import type { CloudResumeProfile, StructuredResumeContent } from "@/lib/types";

export interface ResumeProfilesChangeMeta {
  source: "autosave" | "mutation";
  profileId?: string;
  revision?: number;
}

export interface CvAutosaveGuardState {
  localRevision: Record<string, number>;
  inFlightRevisions: Record<string, Set<number>>;
  pendingIds: Set<string>;
}

export function createCvAutosaveGuardState(): CvAutosaveGuardState {
  return {
    localRevision: {},
    inFlightRevisions: {},
    pendingIds: new Set<string>(),
  };
}

export function markLocalProfileEdit(
  state: CvAutosaveGuardState,
  profileId: string
): number {
  const next = (state.localRevision[profileId] ?? 0) + 1;
  state.localRevision[profileId] = next;
  state.pendingIds.add(profileId);
  return next;
}

export function markSaveFlushStarted(
  state: CvAutosaveGuardState,
  profileId: string
): number {
  const current = state.localRevision[profileId] ?? 0;
  state.pendingIds.delete(profileId);
  if (!state.inFlightRevisions[profileId]) {
    state.inFlightRevisions[profileId] = new Set<number>();
  }
  state.inFlightRevisions[profileId].add(current);
  return current;
}

export function markSaveFlushFinished(
  state: CvAutosaveGuardState,
  profileId: string,
  revision: number
): void {
  const set = state.inFlightRevisions[profileId];
  if (!set) return;
  set.delete(revision);
  if (set.size === 0) {
    delete state.inFlightRevisions[profileId];
  }
}

export function clearProfileAutosaveState(
  state: CvAutosaveGuardState,
  profileId: string
): void {
  state.pendingIds.delete(profileId);
  delete state.inFlightRevisions[profileId];
  delete state.localRevision[profileId];
}

export function hasPendingOrInFlightSave(
  state: CvAutosaveGuardState,
  profileId?: string
): boolean {
  if (profileId) {
    return (
      state.pendingIds.has(profileId) ||
      Boolean(state.inFlightRevisions[profileId]?.size)
    );
  }
  if (state.pendingIds.size > 0) return true;
  return Object.values(state.inFlightRevisions).some((set) => set.size > 0);
}

function mergePreservingLocalLiveDraft(
  local: CloudResumeProfile,
  server: CloudResumeProfile
): CloudResumeProfile {
  return {
    ...server,
    name: local.name,
    targetRole: local.targetRole,
    content: local.content,
    structuredContent: local.structuredContent,
    parsedSkills: local.parsedSkills,
    styleProfile: local.styleProfile,
  };
}

export function reconcileServerProfilesPayload(params: {
  localProfiles: CloudResumeProfile[];
  serverProfiles: CloudResumeProfile[];
  guard: CvAutosaveGuardState;
  responseFor?: { profileId: string; revision: number };
  meta?: ResumeProfilesChangeMeta;
}): { profiles: CloudResumeProfile[]; applied: boolean } {
  const { localProfiles, serverProfiles, guard, responseFor, meta } = params;

  const target =
    responseFor ??
    (meta?.source === "autosave" &&
    typeof meta.profileId === "string" &&
    typeof meta.revision === "number"
      ? { profileId: meta.profileId, revision: meta.revision }
      : undefined);

  if (target) {
    const latestLocalRev = guard.localRevision[target.profileId] ?? 0;
    const isStale =
      latestLocalRev > target.revision || guard.pendingIds.has(target.profileId);
    if (isStale) {
      return { profiles: localProfiles, applied: false };
    }
  }

  const localById = new Map(localProfiles.map((p) => [p.id, p]));
  const merged = serverProfiles.map((serverProfile) => {
    const localProfile = localById.get(serverProfile.id);
    if (!localProfile) return serverProfile;

    const isTargetAutosave = target?.profileId === serverProfile.id;
    const hasPendingOrInFlight =
      guard.pendingIds.has(serverProfile.id) ||
      Boolean(guard.inFlightRevisions[serverProfile.id]?.size);

    if (isTargetAutosave || hasPendingOrInFlight) {
      return mergePreservingLocalLiveDraft(localProfile, serverProfile);
    }

    return serverProfile;
  });

  return { profiles: merged, applied: true };
}

export function updateBulletAt(
  bullets: readonly string[],
  bulletIdx: number,
  text: string
): string[] {
  const base = bullets.length > 0 ? [...bullets] : [""];
  if (bulletIdx < 0) return base;
  if (bulletIdx >= base.length) {
    return [...base, text];
  }
  base[bulletIdx] = text;
  return base;
}

export function appendEmptyBullet(bullets: readonly string[]): string[] {
  const base = bullets.length > 0 ? [...bullets] : [""];
  return [...base, ""];
}

export function expandSectionOnAdd<
  T extends Partial<Record<string, boolean>>,
>(collapsed: T, section: keyof T & string): T {
  if (!collapsed[section]) return collapsed;
  return { ...collapsed, [section]: false };
}

export type CvRemovedItemKind =
  | "skill"
  | "bullet"
  | "experience"
  | "education"
  | "project"
  | "certification";

export interface CvItemRemovalEvent {
  kind: CvRemovedItemKind;
  itemName?: string;
  previousStructured: StructuredResumeContent;
}

export interface CvUndoEntry {
  id: string;
  kind: CvRemovedItemKind;
  label: string;
  previousStructured: StructuredResumeContent;
  createdAt: number;
}

export function cloneStructuredResume(
  doc: StructuredResumeContent
): StructuredResumeContent {
  return {
    contact: { ...doc.contact },
    summary: doc.summary,
    skills: [...doc.skills],
    experience: doc.experience.map((e) => ({ ...e, bullets: [...e.bullets] })),
    education: doc.education.map((ed) => ({ ...ed })),
    projects: doc.projects.map((p) => ({ ...p, bullets: [...p.bullets] })),
    ...(doc.certifications !== undefined
      ? { certifications: doc.certifications.map((c) => ({ ...c })) }
      : {}),
    ...(doc.languages !== undefined
      ? { languages: doc.languages.map((l) => ({ ...l })) }
      : {}),
  };
}

export function formatRemovedItemLabel(
  kind: CvRemovedItemKind,
  itemName?: string
): string {
  const cleanName = (itemName ?? "").trim();
  if (!cleanName || kind === "bullet") {
    return `Removed ${kind}`;
  }
  const truncated =
    cleanName.length > 48 ? `${cleanName.slice(0, 45).trimEnd()}...` : cleanName;
  return `Removed ${kind} "${truncated}"`;
}

let undoSeq = 0;

export function pushCvUndoEntry(
  stack: readonly CvUndoEntry[],
  event: CvItemRemovalEvent,
  maxEntries = 20
): CvUndoEntry[] {
  undoSeq += 1;
  const entry: CvUndoEntry = {
    id: `cv-undo-${Date.now()}-${undoSeq}`,
    kind: event.kind,
    label: formatRemovedItemLabel(event.kind, event.itemName),
    previousStructured: cloneStructuredResume(event.previousStructured),
    createdAt: Date.now(),
  };
  const next = [...stack, entry];
  return next.length > maxEntries ? next.slice(next.length - maxEntries) : next;
}

export function popCvUndoEntry(stack: readonly CvUndoEntry[]): {
  entry: CvUndoEntry | null;
  nextStack: CvUndoEntry[];
} {
  if (stack.length === 0) {
    return { entry: null, nextStack: [] };
  }
  const entry = stack[stack.length - 1];
  return {
    entry,
    nextStack: stack.slice(0, -1),
  };
}
