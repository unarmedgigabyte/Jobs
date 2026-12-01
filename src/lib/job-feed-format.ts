import { sanitizeJobDescription } from "@/lib/job-description";
import { normalizeGeoText } from "@/lib/countries";

export type DatePostedFilter = "any" | "24h" | "week" | "month";
export type WorkplaceTypeFilter = "all" | "remote" | "hybrid" | "onsite";
export type EmploymentTypeFilter =
  | "all"
  | "full_time"
  | "part_time"
  | "contract"
  | "internship";
export type CanonicalEmploymentType = Exclude<EmploymentTypeFilter, "all">;

export interface FilterChoice<T extends string = string> {
  value: T;
  label: string;
}

export const DATE_POSTED_OPTIONS: readonly FilterChoice<DatePostedFilter>[] = [
  { value: "any", label: "Any time" },
  { value: "24h", label: "Past 24 hours" },
  { value: "week", label: "Past week" },
  { value: "month", label: "Past month" },
] as const;

export const WORKPLACE_TYPE_OPTIONS: readonly FilterChoice<WorkplaceTypeFilter>[] = [
  { value: "all", label: "Workplace" },
  { value: "remote", label: "Remote" },
  { value: "hybrid", label: "Hybrid" },
  { value: "onsite", label: "On-site" },
] as const;

export const EMPLOYMENT_TYPE_OPTIONS: readonly FilterChoice<EmploymentTypeFilter>[] = [
  { value: "all", label: "Employment type" },
  { value: "full_time", label: "Full-time" },
  { value: "part_time", label: "Part-time" },
  { value: "contract", label: "Contract" },
  { value: "internship", label: "Internship" },
] as const;

export const EMPLOYMENT_TYPE_LABELS: Record<CanonicalEmploymentType, string> = {
  full_time: "Full-time",
  part_time: "Part-time",
  contract: "Contract",
  internship: "Internship",
};

export const WORKPLACE_TYPE_LABELS: Record<Exclude<WorkplaceTypeFilter, "all">, string> = {
  remote: "Remote",
  hybrid: "Hybrid",
  onsite: "On-site",
};

export interface DescriptionSnippetResult {
  snippet: string;
  fullText: string;
  isTruncated: boolean;
}

/**
 * Strips raw HTML into clean text and produces a word-boundary snippet for
 * compact Job Feed cards and collapsible Overview descriptions.
 */
export function buildDescriptionSnippet(
  rawDescription?: string | null,
  maxChars = 160
): DescriptionSnippetResult {
  const fullText = sanitizeJobDescription(rawDescription);
  if (!fullText) {
    return { snippet: "", fullText: "", isTruncated: false };
  }

  const singleLine = fullText.replace(/\s+/g, " ").trim();
  const safeLimit = Math.max(20, maxChars);

  if (singleLine.length <= safeLimit) {
    return { snippet: singleLine, fullText, isTruncated: false };
  }

  const sliced = singleLine.slice(0, safeLimit);
  const lastSpace = sliced.lastIndexOf(" ");
  const boundary = lastSpace > safeLimit * 0.55 ? sliced.slice(0, lastSpace) : sliced;
  const cleaned = boundary.replace(/[,;:\-–—]+$/, "").trim();

  return {
    snippet: `${cleaned}…`,
    fullText,
    isTruncated: true,
  };
}

/**
 * Formats an ISO timestamp into compact LinkedIn-style relative labels
 * ("Just now", "3h ago", "2d ago", "2w ago", "1mo ago").
 */
export function formatRelativePostedDate(
  postedAt?: string | null,
  referenceDate: Date = new Date()
): string {
  const raw = (postedAt ?? "").trim();
  if (!raw) return "Recently";

  const timestamp = Date.parse(raw);
  if (!Number.isFinite(timestamp)) {
    return raw;
  }

  const diffMs = Math.max(0, referenceDate.getTime() - timestamp);
  const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
  if (diffHours < 1) return "Just now";
  if (diffHours < 24) return `${diffHours}h ago`;

  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d ago`;

  const diffWeeks = Math.floor(diffDays / 7);
  if (diffDays < 30) return `${diffWeeks}w ago`;

  const diffMonths = Math.max(1, Math.floor(diffDays / 30));
  if (diffMonths < 12) return `${diffMonths}mo ago`;

  const diffYears = Math.max(1, Math.floor(diffDays / 365));
  return `${diffYears}y ago`;
}

const UTC_FULL_DATE_FORMATTER = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

const UTC_SHORT_DATE_FORMATTER = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

export interface FormattedJobDateInfo {
  detailLabel: string;
  compactLabel: string;
  isEmployerDateListed: boolean;
  calendarDate: string | null;
  relativeAge: string | null;
}

/**
 * Formats a Job Posting's employer posted date honestly:
 * - When `postedAt` is present: `Posted <Month Day, Year> · <relative>`
 * - When `postedAt` is null and `firstSeenAt` exists: `First seen <Month Day, Year> (employer date unlisted)`
 * - When neither date is available: `Employer date unlisted`
 */
export function formatJobPostedDate(
  input: { postedAt?: string | null; firstSeenAt?: string | null },
  referenceDate: Date = new Date()
): FormattedJobDateInfo {
  const postedRaw = (input.postedAt ?? "").trim();
  const postedMs = postedRaw ? Date.parse(postedRaw) : Number.NaN;
  if (Number.isFinite(postedMs)) {
    const calendarDate = UTC_FULL_DATE_FORMATTER.format(new Date(postedMs));
    const relativeAge = formatRelativePostedDate(postedRaw, referenceDate);
    return {
      detailLabel: `Posted ${calendarDate} · ${relativeAge}`,
      compactLabel: relativeAge,
      isEmployerDateListed: true,
      calendarDate,
      relativeAge,
    };
  }

  const firstSeenRaw = (input.firstSeenAt ?? "").trim();
  const firstSeenMs = firstSeenRaw ? Date.parse(firstSeenRaw) : Number.NaN;
  if (Number.isFinite(firstSeenMs)) {
    const seenDate = new Date(firstSeenMs);
    const calendarDate = UTC_FULL_DATE_FORMATTER.format(seenDate);
    const shortDate = UTC_SHORT_DATE_FORMATTER.format(seenDate);
    const relativeAge = formatRelativePostedDate(firstSeenRaw, referenceDate);
    return {
      detailLabel: `First seen ${calendarDate} (employer date unlisted)`,
      compactLabel: `First seen ${shortDate}`,
      isEmployerDateListed: false,
      calendarDate,
      relativeAge,
    };
  }

  return {
    detailLabel: "Employer date unlisted",
    compactLabel: "Date unlisted",
    isEmployerDateListed: false,
    calendarDate: null,
    relativeAge: null,
  };
}

export function normalizeEmploymentType(
  raw?: string | null
): CanonicalEmploymentType | null {
  const norm = normalizeGeoText(raw ?? "");
  if (!norm || norm === "all" || norm === "any") return null;

  if (
    norm === "full_time" ||
    norm === "full-time" ||
    norm === "full time" ||
    norm === "fulltime" ||
    norm.includes("tiempo completo") ||
    norm.includes("jornada completa") ||
    norm === "permanent" ||
    norm === "indefinido"
  ) {
    return "full_time";
  }

  if (
    norm === "part_time" ||
    norm === "part-time" ||
    norm === "part time" ||
    norm === "parttime" ||
    norm.includes("medio tiempo") ||
    norm.includes("tiempo parcial")
  ) {
    return "part_time";
  }

  if (
    norm === "contract" ||
    norm === "contractor" ||
    norm === "freelance" ||
    norm === "temporary" ||
    norm === "temp" ||
    norm === "consulting" ||
    norm.includes("contrato") ||
    norm.includes("por proyecto") ||
    norm.includes("temporal")
  ) {
    return "contract";
  }

  if (
    norm === "internship" ||
    norm === "intern" ||
    norm === "trainee" ||
    norm === "becario" ||
    norm === "practicante" ||
    norm === "practicas" ||
    norm.includes("pasantia") ||
    norm.includes("estad")
  ) {
    return "internship";
  }

  return null;
}

const INTERNSHIP_TEXT_RE =
  /\b(intern|internship|trainee|becario|practicante|pr[áa]cticas\s+profesionales|pasant[íi]a)\b/i;
const CONTRACT_TEXT_RE =
  /\b(contract(?:or)?|freelance|fixed[\s-]term|por\s+proyecto|temporary\s+role)\b/i;
const PART_TIME_TEXT_RE =
  /\b(part[\s-]time|medio\s+tiempo|tiempo\s+parcial)\b/i;

export function inferJobEmploymentType(job: {
  title?: string | null;
  employmentType?: string | null;
  description?: string | null;
}): CanonicalEmploymentType {
  const explicit = normalizeEmploymentType(job.employmentType);
  if (explicit) return explicit;

  const title = job.title ?? "";
  if (INTERNSHIP_TEXT_RE.test(title)) return "internship";
  if (PART_TIME_TEXT_RE.test(title)) return "part_time";
  if (CONTRACT_TEXT_RE.test(title)) return "contract";

  const desc = (job.description ?? "").slice(0, 600);
  if (PART_TIME_TEXT_RE.test(desc)) return "part_time";
  if (CONTRACT_TEXT_RE.test(desc)) return "contract";

  return "full_time";
}

export function getEmploymentTypeLabel(
  job: {
    title?: string | null;
    employmentType?: string | null;
    description?: string | null;
  }
): string {
  return EMPLOYMENT_TYPE_LABELS[inferJobEmploymentType(job)];
}

export function getWorkplaceTypeLabel(
  workplaceType?: "remote" | "hybrid" | "onsite" | null,
  remote?: boolean
): string {
  if (workplaceType && WORKPLACE_TYPE_LABELS[workplaceType]) {
    return WORKPLACE_TYPE_LABELS[workplaceType];
  }
  return remote ? "Remote" : "On-site";
}
