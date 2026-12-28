import type {
  CloudResumeProfile,
  ResumeProfile,
  StructuredResumeContent,
  SyncedCareerSnapshot,
} from "@/lib/types";
import type {
  PdfHeadingStyle,
  PdfSpacingDensity,
  PdfStyleProfile,
} from "@/lib/pdf/style-dna";
import type { ResumeProfilesChangeMeta } from "@/lib/cv-editor-state";

export const MAX_RESUME_PROFILES = 5;
export const RESUME_PROFILES_CHANGED_EVENT = "flowfru:resume-profiles-changed";

export interface ResumeProfilesPayload {
  profiles: CloudResumeProfile[];
  activeProfileId: string | null;
  maxProfiles: number;
  meta?: ResumeProfilesChangeMeta;
}

export interface ResumeProfileMutationResponse extends ResumeProfilesPayload {
  profile: CloudResumeProfile;
  overriddenProfileId?: string;
  profileSynced?: boolean;
  syncedCareer?: SyncedCareerSnapshot;
}

export interface ResumeProfileSyncResponse {
  profileSynced: boolean;
  resumeProfileId: string;
  headline: string | null;
  syncedCareer: SyncedCareerSnapshot;
}

export interface ResumeProfileDeleteResponse extends ResumeProfilesPayload {
  deletedId: string;
}

export class ResumeProfileApiError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "ResumeProfileApiError";
    this.status = status;
    this.code = code;
  }
}

export function notifyResumeProfilesChanged(payload: ResumeProfilesPayload): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<ResumeProfilesPayload>(RESUME_PROFILES_CHANGED_EVENT, {
      detail: payload,
    })
  );
}

async function parseResponseJson<T>(res: Response): Promise<T> {
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    const errObj =
      data && typeof data === "object"
        ? (data as { error?: string; code?: string })
        : {};
    throw new ResumeProfileApiError(
      errObj.error || `Request failed with status ${res.status}.`,
      res.status,
      errObj.code
    );
  }

  return data as T;
}

export async function fetchResumeProfiles(): Promise<ResumeProfilesPayload> {
  const res = await fetch("/api/resumes", {
    method: "GET",
    cache: "no-store",
  });
  return parseResponseJson<ResumeProfilesPayload>(res);
}

export async function createCloudResumeProfile(input: {
  name: string;
  targetRole?: string;
  content?: string;
  structuredContent?: StructuredResumeContent;
  parsedSkills?: string[];
  isActive?: boolean;
  overrideProfileId?: string;
  syncToProfile?: boolean;
  styleProfile?: PdfStyleProfile | null;
  hasUserEdits?: boolean;
}): Promise<ResumeProfileMutationResponse> {
  const res = await fetch("/api/resumes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const payload = await parseResponseJson<ResumeProfileMutationResponse>(res);
  notifyResumeProfilesChanged(payload);
  return payload;
}

export async function overrideCloudResumeProfile(
  overrideProfileId: string,
  input: {
    name: string;
    targetRole?: string;
    content?: string;
    structuredContent?: StructuredResumeContent;
    parsedSkills?: string[];
    isActive?: boolean;
    syncToProfile?: boolean;
  }
): Promise<ResumeProfileMutationResponse> {
  return createCloudResumeProfile({
    ...input,
    overrideProfileId,
  });
}

export async function uploadCloudResumeOriginal(
  id: string,
  file: File
): Promise<ResumeProfileMutationResponse> {
  const formData = new FormData();
  formData.append("file", file);
  const res = await fetch(`/api/resumes/${encodeURIComponent(id)}/original`, {
    method: "POST",
    body: formData,
  });
  const payload = await parseResponseJson<ResumeProfileMutationResponse>(res);
  notifyResumeProfilesChanged(payload);
  return payload;
}

export function buildResumePdfDownloadUrl(
  id: string,
  options: {
    templateFormat?: "name-company-role" | "name-role" | "name-resume" | "custom";
    candidateName?: string;
    company?: string;
    jobTitle?: string;
    fileName?: string;
    pageSize?: "letter" | "a4";
    format?: "pdf" | "docx" | "html";
    editable?: boolean;
    headingStyle?: PdfHeadingStyle;
    spacingDensity?: PdfSpacingDensity;
  } = {}
): string {
  const params = new URLSearchParams();
  if (options.templateFormat) params.set("templateFormat", options.templateFormat);
  if (options.candidateName) params.set("candidateName", options.candidateName);
  if (options.company) params.set("company", options.company);
  if (options.jobTitle) params.set("jobTitle", options.jobTitle);
  if (options.fileName) params.set("fileName", options.fileName);
  if (options.pageSize) params.set("pageSize", options.pageSize);
  if (options.format) params.set("format", options.format);
  if (options.editable) params.set("editable", "1");
  if (options.headingStyle) params.set("headingStyle", options.headingStyle);
  if (options.spacingDensity) params.set("spacingDensity", options.spacingDensity);
  const qs = params.toString();
  return `/api/resumes/${encodeURIComponent(id)}/pdf${qs ? `?${qs}` : ""}`;
}

export async function duplicateCloudResumeProfile(
  sourceId: string,
  options?: { name?: string; isActive?: boolean }
): Promise<ResumeProfileMutationResponse> {
  const res = await fetch("/api/resumes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      duplicateFromId: sourceId,
      name: options?.name,
      isActive: options?.isActive,
    }),
  });
  const payload = await parseResponseJson<ResumeProfileMutationResponse>(res);
  notifyResumeProfilesChanged(payload);
  return payload;
}

export async function updateCloudResumeProfile(
  id: string,
  patch: {
    name?: string;
    targetRole?: string;
    content?: string;
    structuredContent?: StructuredResumeContent;
    parsedSkills?: string[];
    isActive?: boolean;
    syncToProfile?: boolean;
    styleProfile?: PdfStyleProfile | null;
  },
  options?: { meta?: ResumeProfilesChangeMeta }
): Promise<ResumeProfileMutationResponse> {
  const res = await fetch(`/api/resumes/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
    keepalive: true,
  });
  const payload = await parseResponseJson<ResumeProfileMutationResponse>(res);
  notifyResumeProfilesChanged(
    options?.meta ? { ...payload, meta: options.meta } : payload
  );
  return payload;
}

export async function syncCloudResumeProfileToProfile(
  id: string
): Promise<ResumeProfileSyncResponse> {
  const res = await fetch(`/api/resumes/${encodeURIComponent(id)}/sync-profile`, {
    method: "POST",
  });
  return parseResponseJson<ResumeProfileSyncResponse>(res);
}

export async function setActiveCloudResumeProfile(
  id: string
): Promise<ResumeProfileMutationResponse> {
  return updateCloudResumeProfile(id, { isActive: true });
}

export async function deleteCloudResumeProfile(
  id: string
): Promise<ResumeProfileDeleteResponse> {
  const res = await fetch(`/api/resumes/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  const payload = await parseResponseJson<ResumeProfileDeleteResponse>(res);
  notifyResumeProfilesChanged(payload);
  return payload;
}

/**
 * Download a Resume Profile's markdown content directly to the user's device.
 */
export function exportProfileAsMarkdown(profile: ResumeProfile): void {
  if (typeof window === "undefined") return;

  const blob = new Blob([profile.content], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const sanitizedName = profile.name.toLowerCase().replace(/[^a-z0-9_-]/g, "_");
  a.href = url;
  a.download = `${sanitizedName || "resume"}.md`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
