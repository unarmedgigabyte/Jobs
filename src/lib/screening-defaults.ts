import type { Json } from "@/lib/db-types";

export interface ScreeningDefaultBooleans {
  age18Plus: boolean;
  meetsBasicQualifications: boolean;
  acceptPrivacyNotice: boolean;
  workedHereBefore: boolean;
  relativesAtCompany: boolean;
  governmentOfficial: boolean;
  previousEmployerRestriction: boolean;
  activeInfonavitFonacotLoan: boolean;
}

export interface ScreeningDefaults extends ScreeningDefaultBooleans {
  workedAtCompanies: string[];
  relativesAtCompanies: string[];
}

export type ScreeningDefaultKey = keyof ScreeningDefaultBooleans;
export type ScreeningCompanyExceptionKey =
  | "workedAtCompanies"
  | "relativesAtCompanies";

export interface ScreeningDefaultFieldMeta {
  key: ScreeningDefaultKey;
  label: string;
  description: string;
  defaultValue: boolean;
  companyExceptionsKey?: ScreeningCompanyExceptionKey;
  companyExceptionsLabel?: string;
  companyExceptionsPlaceholder?: string;
}

export const DEFAULT_SCREENING_DEFAULTS: ScreeningDefaults = {
  age18Plus: true,
  meetsBasicQualifications: true,
  acceptPrivacyNotice: true,
  workedHereBefore: false,
  relativesAtCompany: false,
  governmentOfficial: false,
  previousEmployerRestriction: false,
  activeInfonavitFonacotLoan: false,
  workedAtCompanies: [],
  relativesAtCompanies: [],
};

export const SCREENING_DEFAULT_FIELDS: readonly ScreeningDefaultFieldMeta[] = [
  {
    key: "age18Plus",
    label: "Age 18 or older",
    description: "Confirm you meet minimum legal working age (18+).",
    defaultValue: DEFAULT_SCREENING_DEFAULTS.age18Plus,
  },
  {
    key: "meetsBasicQualifications",
    label: "Meets all basic qualifications",
    description: "Confirm you satisfy the role's baseline requirements.",
    defaultValue: DEFAULT_SCREENING_DEFAULTS.meetsBasicQualifications,
  },
  {
    key: "acceptPrivacyNotice",
    label: "Accept privacy notice & sensitive personal info",
    description: "Consent to employer applicant privacy and data processing notices.",
    defaultValue: DEFAULT_SCREENING_DEFAULTS.acceptPrivacyNotice,
  },
  {
    key: "workedHereBefore",
    label: "Worked at this company before",
    description: "Prior employment or internship with the hiring company.",
    defaultValue: DEFAULT_SCREENING_DEFAULTS.workedHereBefore,
    companyExceptionsKey: "workedAtCompanies",
    companyExceptionsLabel: "Except at these companies",
    companyExceptionsPlaceholder: "Add company (e.g. Konfío, Kavak)",
  },
  {
    key: "relativesAtCompany",
    label: "Relatives or intimate relationships at company",
    description: "Family members or close personal relationships currently employed there.",
    defaultValue: DEFAULT_SCREENING_DEFAULTS.relativesAtCompany,
    companyExceptionsKey: "relativesAtCompanies",
    companyExceptionsLabel: "Except at these companies",
    companyExceptionsPlaceholder: "Add company (e.g. Mercado Libre, BBVA)",
  },
  {
    key: "governmentOfficial",
    label: "Government official / public sector conflict",
    description: "Current or recent public official status or conflict-of-interest disclosure.",
    defaultValue: DEFAULT_SCREENING_DEFAULTS.governmentOfficial,
  },
  {
    key: "previousEmployerRestriction",
    label: "Under previous employer agreement / non-compete / policy restriction",
    description: "Active non-compete, NDA, or post-employment restriction affecting this role.",
    defaultValue: DEFAULT_SCREENING_DEFAULTS.previousEmployerRestriction,
  },
  {
    key: "activeInfonavitFonacotLoan",
    label: "Active INFONAVIT / FONACOT loan",
    description: "Active Mexican payroll deduction credit (INFONAVIT or FONACOT).",
    defaultValue: DEFAULT_SCREENING_DEFAULTS.activeInfonavitFonacotLoan,
  },
] as const;

const MAX_COMPANY_EXCEPTIONS = 100;
const MAX_COMPANY_NAME_LENGTH = 120;

const LEGAL_SUFFIX_PATTERNS: readonly RegExp[] = [
  /\bs\s+a\s+p\s+i\s+de\s+c\s+v$/i,
  /\bsapi\s+de\s+cv$/i,
  /\bs\s+a\s+b\s+de\s+c\s+v$/i,
  /\bsab\s+de\s+cv$/i,
  /\bs\s+a\s+de\s+c\s+v$/i,
  /\bsa\s+de\s+cv$/i,
  /\bs\s+de\s+r\s+l\s+de\s+c\s+v$/i,
  /\bs\s+de\s+rl\s+de\s+cv$/i,
  /\bs\s+de\s+r\s+l$/i,
  /\bs\s+de\s+rl$/i,
  /\bpty\s+ltd$/i,
  /\bs\s+a\s+s$/i,
  /\bs\s+a$/i,
  /\bs\s+l$/i,
  /\b(?:inc|incorporated|llc|ltd|limited|corp|corporation|co|company|plc|gmbh|ag|bv|nv|sa|sapi|sas|sl|sarl|holdings|group)$/i,
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function coerceBooleanOrFallback(value: unknown, fallback: boolean): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "true" || normalized === "yes" || normalized === "1") {
      return true;
    }
    if (normalized === "false" || normalized === "no" || normalized === "0") {
      return false;
    }
  }
  return fallback;
}

/**
 * Normalizes an employer name for deterministic company-scoped Screening Defaults
 * matching (diacritics folded, punctuation collapsed, trailing legal suffixes stripped).
 */
export function normalizeCompanyNameForScreening(raw: string): string {
  const cleaned = raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

  if (!cleaned) return "";

  let stripped = cleaned;
  let changed = true;
  while (changed) {
    changed = false;
    for (const pattern of LEGAL_SUFFIX_PATTERNS) {
      const next = stripped.replace(pattern, "").trim();
      if (next && next !== stripped) {
        stripped = next;
        changed = true;
      }
    }
  }

  return stripped || cleaned;
}

/**
 * Normalizes an array or delimited string of company exception names into a
 * deduplicated list of clean display names.
 */
export function normalizeCompanyExceptionList(raw: unknown): string[] {
  const rawItems: string[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === "string") {
        rawItems.push(item);
      }
    }
  } else if (typeof raw === "string") {
    for (const part of raw.split(/[,;\r\n]+/)) {
      rawItems.push(part);
    }
  } else {
    return [];
  }

  const seen = new Set<string>();
  const result: string[] = [];

  for (const item of rawItems) {
    const trimmed = item.trim().replace(/\s+/g, " ").slice(0, MAX_COMPANY_NAME_LENGTH);
    if (!trimmed) continue;
    const key = normalizeCompanyNameForScreening(trimmed);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
    if (result.length >= MAX_COMPANY_EXCEPTIONS) break;
  }

  return result;
}

export function matchesCompanyExceptionList(
  companyName: string | null | undefined,
  companies: readonly string[]
): boolean {
  if (!companyName || companies.length === 0) return false;
  const target = normalizeCompanyNameForScreening(companyName);
  if (!target) return false;

  for (const company of companies) {
    const entry = normalizeCompanyNameForScreening(company);
    if (!entry) continue;
    if (target === entry) return true;
    if (entry.length >= 2) {
      const boundary = new RegExp(`(?:^|\\s)${escapeRegExp(entry)}(?:\\s|$)`);
      if (boundary.test(target)) return true;
    }
  }

  return false;
}

/**
 * Normalizes a persisted or submitted Screening Defaults payload into a complete,
 * strongly typed ScreeningDefaults object with fallback defaults for any missing keys.
 */
export function normalizeScreeningDefaults(raw: unknown): ScreeningDefaults {
  const record =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};

  const privacyValue =
    record.acceptPrivacyNotice !== undefined
      ? record.acceptPrivacyNotice
      : record.privacyNoticeConsent;

  return {
    age18Plus: coerceBooleanOrFallback(
      record.age18Plus,
      DEFAULT_SCREENING_DEFAULTS.age18Plus
    ),
    meetsBasicQualifications: coerceBooleanOrFallback(
      record.meetsBasicQualifications,
      DEFAULT_SCREENING_DEFAULTS.meetsBasicQualifications
    ),
    acceptPrivacyNotice: coerceBooleanOrFallback(
      privacyValue,
      DEFAULT_SCREENING_DEFAULTS.acceptPrivacyNotice
    ),
    workedHereBefore: coerceBooleanOrFallback(
      record.workedHereBefore,
      DEFAULT_SCREENING_DEFAULTS.workedHereBefore
    ),
    relativesAtCompany: coerceBooleanOrFallback(
      record.relativesAtCompany,
      DEFAULT_SCREENING_DEFAULTS.relativesAtCompany
    ),
    governmentOfficial: coerceBooleanOrFallback(
      record.governmentOfficial,
      DEFAULT_SCREENING_DEFAULTS.governmentOfficial
    ),
    previousEmployerRestriction: coerceBooleanOrFallback(
      record.previousEmployerRestriction,
      DEFAULT_SCREENING_DEFAULTS.previousEmployerRestriction
    ),
    activeInfonavitFonacotLoan: coerceBooleanOrFallback(
      record.activeInfonavitFonacotLoan,
      DEFAULT_SCREENING_DEFAULTS.activeInfonavitFonacotLoan
    ),
    workedAtCompanies: normalizeCompanyExceptionList(record.workedAtCompanies),
    relativesAtCompanies: normalizeCompanyExceptionList(record.relativesAtCompanies),
  };
}

/**
 * Resolves a single Screening Default answer for a specific hiring employer,
 * evaluating company-scoped exception lists when applicable.
 */
export function resolveScreeningDefaultForCompany(
  rawDefaults: unknown,
  key: ScreeningDefaultKey,
  companyName?: string | null
): boolean {
  const normalized = normalizeScreeningDefaults(rawDefaults);

  if (key === "workedHereBefore") {
    return (
      normalized.workedHereBefore ||
      matchesCompanyExceptionList(companyName, normalized.workedAtCompanies)
    );
  }

  if (key === "relativesAtCompany") {
    return (
      normalized.relativesAtCompany ||
      matchesCompanyExceptionList(companyName, normalized.relativesAtCompanies)
    );
  }

  return normalized[key];
}

/**
 * Resolves all 8 Screening Default boolean answers for a specific hiring employer.
 */
export function resolveScreeningDefaultsForCompany(
  rawDefaults: unknown,
  companyName?: string | null
): ScreeningDefaultBooleans {
  const normalized = normalizeScreeningDefaults(rawDefaults);

  return {
    age18Plus: normalized.age18Plus,
    meetsBasicQualifications: normalized.meetsBasicQualifications,
    acceptPrivacyNotice: normalized.acceptPrivacyNotice,
    workedHereBefore:
      normalized.workedHereBefore ||
      matchesCompanyExceptionList(companyName, normalized.workedAtCompanies),
    relativesAtCompany:
      normalized.relativesAtCompany ||
      matchesCompanyExceptionList(companyName, normalized.relativesAtCompanies),
    governmentOfficial: normalized.governmentOfficial,
    previousEmployerRestriction: normalized.previousEmployerRestriction,
    activeInfonavitFonacotLoan: normalized.activeInfonavitFonacotLoan,
  };
}

export function serializeScreeningDefaults(raw: unknown): Json {
  return normalizeScreeningDefaults(raw) as unknown as Json;
}
