import type { Json } from "@/lib/db-types";

export interface ScreeningDefaults {
  age18Plus: boolean;
  meetsBasicQualifications: boolean;
  acceptPrivacyNotice: boolean;
  workedHereBefore: boolean;
  relativesAtCompany: boolean;
  governmentOfficial: boolean;
  previousEmployerRestriction: boolean;
  activeInfonavitFonacotLoan: boolean;
}

export type ScreeningDefaultKey = keyof ScreeningDefaults;

export interface ScreeningDefaultFieldMeta {
  key: ScreeningDefaultKey;
  label: string;
  description: string;
  defaultValue: boolean;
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
  },
  {
    key: "relativesAtCompany",
    label: "Relatives or intimate relationships at company",
    description: "Family members or close personal relationships currently employed there.",
    defaultValue: DEFAULT_SCREENING_DEFAULTS.relativesAtCompany,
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
 * Normalizes a persisted or submitted Screening Defaults payload into a complete,
 * strongly typed ScreeningDefaults object with fallback defaults for any missing keys.
 */
export function normalizeScreeningDefaults(raw: unknown): ScreeningDefaults {
  const record =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};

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
      record.acceptPrivacyNotice,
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
  };
}

export function serializeScreeningDefaults(raw: unknown): Json {
  return normalizeScreeningDefaults(raw) as unknown as Json;
}
