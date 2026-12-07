"use client";

import { useState, type ChangeEvent, type KeyboardEvent } from "react";
import { OnboardingShell } from "@/components/onboarding/OnboardingShell";
import { saveResumeStep } from "@/lib/onboarding-actions";
import {
  buildStructuredResumeFromDraft,
  parseSkillsInput,
  type OnboardingDraft,
} from "@/lib/onboarding";
import {
  createEmptyStructuredResume,
  normalizeLanguageProficiencies,
  normalizeStructuredResume,
  projectLanguagesForResume,
  type LanguageProficiencyEntry,
  type StructuredCertificationEntry,
  type StructuredEducationEntry,
  type StructuredExperienceEntry,
  type StructuredProjectEntry,
  type StructuredResumeContent,
} from "@/lib/structured-resume";
import { DEGREE_OPTIONS, FIELD_OF_STUDY_OPTIONS } from "@/lib/structured-inputs";
import type { PdfStyleProfile } from "@/lib/pdf/style-dna";
import type { LocationOption } from "@/lib/location-types";
import { LocationSearchInput } from "@/components/geo";
import {
  BilingualCombobox,
  LanguageProficiencyEditor,
  MonthYearPicker,
} from "@/components/forms";
import { FIELD, LABEL } from "@/lib/field-styles";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { CTA_FULL } from "@/lib/cta-styles";
import { useByokStatus } from "@/lib/llm/byok-client";

const MAX_RESUME_FILE_BYTES = 10 * 1024 * 1024;

interface ResumeStepFormProps {
  initialDraft: OnboardingDraft;
  actionError?: string;
  nextParam?: string;
}

function makeClientId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function hasAnyResumeContent(
  structured: StructuredResumeContent,
  languageCount = 0
): boolean {
  return (
    Boolean(structured.summary.trim()) ||
    structured.skills.length > 0 ||
    structured.experience.length > 0 ||
    structured.education.length > 0 ||
    structured.projects.length > 0 ||
    (structured.certifications?.length ?? 0) > 0 ||
    (structured.languages?.length ?? 0) > 0 ||
    languageCount > 0
  );
}

export function ResumeStepForm({
  initialDraft,
  actionError,
  nextParam,
}: ResumeStepFormProps) {
  const initialStructured: StructuredResumeContent =
    initialDraft.structuredResume
      ? buildStructuredResumeFromDraft(initialDraft)
      : initialDraft.summary ||
          (initialDraft.skills?.length ?? 0) > 0 ||
          (initialDraft.workHistory?.length ?? 0) > 0 ||
          (initialDraft.education?.length ?? 0) > 0
        ? buildStructuredResumeFromDraft(initialDraft)
        : createEmptyStructuredResume({
            contact: {
              fullName: initialDraft.fullName ?? "",
              email: initialDraft.email ?? "",
              phone: initialDraft.phone ?? "",
              location: initialDraft.location ?? "",
              ...(initialDraft.linkedin ? { linkedin: initialDraft.linkedin } : {}),
            },
          });

  const [fileName, setFileName] = useState<string | null>(
    initialDraft.resumeFileName ?? null
  );
  const [styleProfile, setStyleProfile] = useState<PdfStyleProfile | null>(
    initialDraft.styleProfile ?? null
  );
  const [parsing, setParsing] = useState(false);
  const [reParsingAi, setReParsingAi] = useState(false);
  const [parseSuccess, setParseSuccess] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const { status: byokStatus } = useByokStatus();
  const hasAiConnection = byokStatus.configured;
  const [languageProficiencies, setLanguageProficiencies] = useState<LanguageProficiencyEntry[]>(
    () => normalizeLanguageProficiencies(initialDraft.languageProficiencies)
  );
  const [showManualEditor, setShowManualEditor] = useState<boolean>(
    hasAnyResumeContent(
      initialStructured,
      initialDraft.languageProficiencies?.length ?? 0
    )
  );

  const [structured, setStructured] = useState<StructuredResumeContent>(initialStructured);
  const [skillDraft, setSkillDraft] = useState("");
  const [geoHints, setGeoHints] = useState({
    city: initialDraft.city ?? "",
    region: initialDraft.region ?? "",
    country: initialDraft.country ?? "",
    rawText: initialDraft.rawText ?? "",
  });

  function applyParsedCvPayload(data: Record<string, unknown>, preserveExistingStyle = false) {
    const normalizedFromApi =
      normalizeStructuredResume(data.structuredContent) ??
      createEmptyStructuredResume({
        contact: {
          fullName: typeof data.fullName === "string" ? data.fullName : "",
          email: typeof data.email === "string" ? data.email : "",
          phone: typeof data.phone === "string" ? data.phone : "",
          location: typeof data.location === "string" ? data.location : "",
          ...(typeof data.linkedin === "string" && data.linkedin.trim()
            ? { linkedin: data.linkedin.trim() }
            : {}),
          ...(typeof data.website === "string" && data.website.trim()
            ? { website: data.website.trim() }
            : {}),
        },
        summary: typeof data.summary === "string" ? data.summary : "",
        skills: Array.isArray(data.skills) ? data.skills : [],
        experience: Array.isArray(data.experienceEntries) ? data.experienceEntries : [],
        education: Array.isArray(data.educationEntries) ? data.educationEntries : [],
        projects: Array.isArray(data.projectEntries) ? data.projectEntries : [],
      });

    // Ensure contact fields fall back to existing draft values if the uploaded file omitted them
    const mergedContact = {
      ...normalizedFromApi.contact,
      fullName: normalizedFromApi.contact.fullName || structured.contact.fullName,
      email: normalizedFromApi.contact.email || structured.contact.email,
      phone: normalizedFromApi.contact.phone || structured.contact.phone,
      location:
        (typeof data.location === "string" && data.location.trim()) ||
        normalizedFromApi.contact.location ||
        structured.contact.location,
      ...(normalizedFromApi.contact.linkedin || structured.contact.linkedin
        ? { linkedin: normalizedFromApi.contact.linkedin || structured.contact.linkedin }
        : {}),
      ...(normalizedFromApi.contact.website || structured.contact.website
        ? { website: normalizedFromApi.contact.website || structured.contact.website }
        : {}),
    };

    setStructured({
      ...normalizedFromApi,
      contact: mergedContact,
    });
    if (!preserveExistingStyle) {
      setStyleProfile((data.styleProfile as PdfStyleProfile | undefined) ?? null);
    }
    if (Array.isArray(data.languageProficiencies) && data.languageProficiencies.length > 0) {
      setLanguageProficiencies(normalizeLanguageProficiencies(data.languageProficiencies));
    }
    setGeoHints((prev) => ({
      city: typeof data.city === "string" ? data.city : prev.city,
      region: typeof data.region === "string" ? data.region : prev.region,
      country: typeof data.country === "string" ? data.country : prev.country,
      rawText: typeof data.rawText === "string" ? data.rawText : prev.rawText,
    }));
    setShowManualEditor(true);
    setParseSuccess(true);
  }

  async function handleSmartReparseWithAi() {
    const rawText = geoHints.rawText.trim();
    if (!rawText || !hasAiConnection || parsing || reParsingAi) return;

    setParseError(null);
    setReParsingAi(true);
    try {
      const res = await fetch("/api/cv/reparse-ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rawText }),
      });
      const data = await res.json().catch(() => null);

      if (!res.ok || !data || typeof data !== "object" || typeof data.error === "string") {
        setParseError(
          typeof data?.error === "string" && data.error.trim()
            ? data.error
            : `Smart Re-parse with AI failed (HTTP ${res.status}).`
        );
        return;
      }

      applyParsedCvPayload(data as Record<string, unknown>, true);
    } catch (err) {
      console.error("Smart Re-parse with AI failed:", err);
      setParseError("Network error during Smart Re-parse with AI. Please try again.");
    } finally {
      setReParsingAi(false);
    }
  }

  async function handleFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setParseSuccess(false);
    setParseError(null);

    if (file.size === 0) {
      setParseError("Uploaded resume file is empty. Please choose a valid .pdf or .docx file.");
      e.target.value = "";
      return;
    }

    if (file.size > MAX_RESUME_FILE_BYTES) {
      setParseError(
        "Resume file exceeds the 10 MB limit. Please upload a smaller .pdf or .docx file."
      );
      e.target.value = "";
      return;
    }

    const lowerName = file.name.trim().toLowerCase();
    if (!lowerName.endsWith(".pdf") && !lowerName.endsWith(".docx")) {
      setParseError("Unsupported file format. Please upload a .pdf or .docx resume.");
      e.target.value = "";
      return;
    }

    setParsing(true);
    try {
      const body = new FormData();
      body.append("resume", file);
      const res = await fetch("/api/cv/parse", { method: "POST", body });
      const data = await res.json().catch(() => null);

      if (!res.ok || !data || typeof data !== "object" || typeof data.error === "string") {
        setParseSuccess(false);
        setParseError(
          typeof data?.error === "string" && data.error.trim()
            ? data.error
            : `Failed to parse resume (HTTP ${res.status}). Please upload a valid .pdf or .docx file.`
        );
        return;
      }

      applyParsedCvPayload(data as Record<string, unknown>);
    } catch (err) {
      console.error("Resume parse failed:", err);
      setParseSuccess(false);
      setParseError("Network error while parsing your resume. Please try again.");
    } finally {
      setParsing(false);
      e.target.value = "";
    }
  }

  // --- Skill Handlers ---
  function addSkillsFromInput(raw: string) {
    const incoming = parseSkillsInput(raw);
    if (incoming.length === 0) return;
    setStructured((prev) => {
      const existingLower = new Set(prev.skills.map((s) => s.toLowerCase()));
      const additions = incoming.filter((s) => !existingLower.has(s.toLowerCase()));
      if (additions.length === 0) return prev;
      return { ...prev, skills: [...prev.skills, ...additions] };
    });
    setSkillDraft("");
  }

  function handleSkillKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      addSkillsFromInput(skillDraft);
    }
  }

  function removeSkill(skillToRemove: string) {
    setStructured((prev) => ({
      ...prev,
      skills: prev.skills.filter((s) => s !== skillToRemove),
    }));
  }

  // --- Experience Handlers ---
  function addExperience() {
    const entry: StructuredExperienceEntry = {
      id: makeClientId("exp"),
      title: "",
      company: "",
      location: "",
      startDate: "",
      endDate: "",
      current: false,
      bullets: [""],
    };
    setStructured((prev) => ({ ...prev, experience: [...prev.experience, entry] }));
  }

  function updateExperience(
    id: string,
    patch: Partial<StructuredExperienceEntry>
  ) {
    setStructured((prev) => ({
      ...prev,
      experience: prev.experience.map((entry) =>
        entry.id === id ? { ...entry, ...patch } : entry
      ),
    }));
  }

  function removeExperience(id: string) {
    setStructured((prev) => ({
      ...prev,
      experience: prev.experience.filter((entry) => entry.id !== id),
    }));
  }

  function updateExperienceBullet(id: string, bulletIdx: number, value: string) {
    setStructured((prev) => ({
      ...prev,
      experience: prev.experience.map((entry) => {
        if (entry.id !== id) return entry;
        const bullets = [...entry.bullets];
        bullets[bulletIdx] = value;
        return { ...entry, bullets };
      }),
    }));
  }

  function addExperienceBullet(id: string) {
    setStructured((prev) => ({
      ...prev,
      experience: prev.experience.map((entry) =>
        entry.id === id ? { ...entry, bullets: [...entry.bullets, ""] } : entry
      ),
    }));
  }

  function removeExperienceBullet(id: string, bulletIdx: number) {
    setStructured((prev) => ({
      ...prev,
      experience: prev.experience.map((entry) => {
        if (entry.id !== id) return entry;
        const bullets = entry.bullets.filter((_, idx) => idx !== bulletIdx);
        return { ...entry, bullets };
      }),
    }));
  }

  // --- Education Handlers ---
  function addEducation() {
    const entry: StructuredEducationEntry = {
      id: makeClientId("edu"),
      school: "",
      degree: "",
      field: "",
      startDate: "",
      endDate: "",
    };
    setStructured((prev) => ({ ...prev, education: [...prev.education, entry] }));
  }

  function updateEducation(
    id: string,
    patch: Partial<StructuredEducationEntry>
  ) {
    setStructured((prev) => ({
      ...prev,
      education: prev.education.map((entry) =>
        entry.id === id ? { ...entry, ...patch } : entry
      ),
    }));
  }

  function removeEducation(id: string) {
    setStructured((prev) => ({
      ...prev,
      education: prev.education.filter((entry) => entry.id !== id),
    }));
  }

  // --- Project Handlers ---
  function addProject() {
    const entry: StructuredProjectEntry = {
      id: makeClientId("proj"),
      name: "",
      role: "",
      startDate: "",
      endDate: "",
      url: "",
      bullets: [""],
    };
    setStructured((prev) => ({ ...prev, projects: [...prev.projects, entry] }));
  }

  function updateProject(id: string, patch: Partial<StructuredProjectEntry>) {
    setStructured((prev) => ({
      ...prev,
      projects: prev.projects.map((entry) =>
        entry.id === id ? { ...entry, ...patch } : entry
      ),
    }));
  }

  function removeProject(id: string) {
    setStructured((prev) => ({
      ...prev,
      projects: prev.projects.filter((entry) => entry.id !== id),
    }));
  }

  function updateProjectBullet(id: string, bulletIdx: number, value: string) {
    setStructured((prev) => ({
      ...prev,
      projects: prev.projects.map((entry) => {
        if (entry.id !== id) return entry;
        const bullets = [...entry.bullets];
        bullets[bulletIdx] = value;
        return { ...entry, bullets };
      }),
    }));
  }

  function addProjectBullet(id: string) {
    setStructured((prev) => ({
      ...prev,
      projects: prev.projects.map((entry) =>
        entry.id === id ? { ...entry, bullets: [...entry.bullets, ""] } : entry
      ),
    }));
  }

  function removeProjectBullet(id: string, bulletIdx: number) {
    setStructured((prev) => ({
      ...prev,
      projects: prev.projects.map((entry) => {
        if (entry.id !== id) return entry;
        const bullets = entry.bullets.filter((_, idx) => idx !== bulletIdx);
        return { ...entry, bullets };
      }),
    }));
  }

  // --- Certification Handlers ---
  const certifications = structured.certifications ?? [];

  function addCertification() {
    const entry: StructuredCertificationEntry = {
      id: makeClientId("cert"),
      name: "",
      issuer: "",
      issueDate: "",
      expirationDate: "",
      credentialId: "",
      url: "",
    };
    setStructured((prev) => ({
      ...prev,
      certifications: [...(prev.certifications ?? []), entry],
    }));
  }

  function updateCertification(
    id: string,
    patch: Partial<StructuredCertificationEntry>
  ) {
    setStructured((prev) => ({
      ...prev,
      certifications: (prev.certifications ?? []).map((entry) =>
        entry.id === id ? { ...entry, ...patch } : entry
      ),
    }));
  }

  function removeCertification(id: string) {
    setStructured((prev) => ({
      ...prev,
      certifications: (prev.certifications ?? []).filter((entry) => entry.id !== id),
    }));
  }

  // --- Language Proficiency Handler ---
  function handleLanguageProficienciesChange(next: LanguageProficiencyEntry[]) {
    setLanguageProficiencies(next);
    const projected = projectLanguagesForResume(next);
    setStructured((prev) => ({
      ...prev,
      languages: projected.length > 0 ? projected : undefined,
    }));
  }

  // --- Contact Location Autocomplete Handler ---
  function handleContactLocationSelect(option: LocationOption) {
    setStructured((prev) => ({
      ...prev,
      contact: { ...prev.contact, location: option.label },
    }));
    if (option.kind === "city") {
      setGeoHints((prev) => ({
        ...prev,
        city: option.city,
        region: option.region,
        country: option.countryName,
      }));
    } else if (option.kind === "country") {
      setGeoHints((prev) => ({
        ...prev,
        city: "",
        region: "",
        country: option.countryName,
      }));
    }
  }

  const shouldRenderStructuredSections =
    showManualEditor || hasAnyResumeContent(structured, languageProficiencies.length);

  const structuredPayloadJson = JSON.stringify(structured);

  return (
    <OnboardingShell
      step={1}
      wide
      title="Upload & review your resume"
      description="Upload a .pdf or .docx resume to split your work history, education, skills, and projects into structured cards — zero AI key required."
    >
      <form action={saveResumeStep} className="space-y-6">
        {(nextParam || initialDraft.next) && (
          <input type="hidden" name="next" value={nextParam || initialDraft.next || ""} />
        )}
        <input type="hidden" name="fullName" value={structured.contact.fullName} />
        <input type="hidden" name="phone" value={structured.contact.phone} />
        <input type="hidden" name="city" value={geoHints.city} />
        <input type="hidden" name="region" value={geoHints.region} />
        <input type="hidden" name="country" value={geoHints.country} />
        <input type="hidden" name="rawText" value={geoHints.rawText} />
        <input type="hidden" name="resumeFileName" value={fileName ?? ""} />
        <input
          type="hidden"
          name="styleProfile"
          value={styleProfile ? JSON.stringify(styleProfile) : ""}
        />
        <input type="hidden" name="structuredResume" value={structuredPayloadJson} />
        <input
          type="hidden"
          name="languageProficiencies"
          value={JSON.stringify(languageProficiencies)}
        />

        {actionError && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800"
          >
            <svg
              viewBox="0 0 16 16"
              fill="none"
              className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
              aria-hidden="true"
            >
              <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeWidth="1.4" />
              <path
                d="M5.75 5.75 10.25 10.25M10.25 5.75 5.75 10.25"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
              />
            </svg>
            <span>{actionError}</span>
          </div>
        )}

        {/* Upload Dropzone */}
        <div>
          <label className={LABEL}>Resume file (.pdf or .docx)</label>
          <label className="group flex cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-sky-deep/25 bg-surface-raised/50 px-6 py-8 text-center transition-all hover:border-sky hover:bg-sky-soft/30">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white text-sky-deep shadow-sm ring-1 ring-line transition-transform group-hover:-translate-y-0.5">
              <svg viewBox="0 0 24 24" fill="none" className="h-6 w-6" aria-hidden="true">
                <path
                  d="M12 16V4m0 0-4 4m4-4 4 4"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                />
              </svg>
            </span>
            <div className="space-y-1">
              <p className="text-sm font-semibold text-ink">
                {fileName ? fileName : "Click to upload your resume (.pdf or .docx)"}
              </p>
              <p className="text-xs text-slate">
                {parsing
                  ? "Extracting structured experience, education, projects, and skills…"
                  : "Up to 10 MB · Parsed privately in memory (file is never stored)"}
              </p>
            </div>
            <input
              type="file"
              name="originalPdf"
              accept=".pdf,.docx"
              className="hidden"
              onChange={handleFile}
            />
          </label>
        </div>

        {parseError && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800"
          >
            <svg
              viewBox="0 0 16 16"
              fill="none"
              className="mt-0.5 h-4 w-4 shrink-0 text-rose-600"
              aria-hidden="true"
            >
              <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeWidth="1.4" />
              <path
                d="M5.75 5.75 10.25 10.25M10.25 5.75 5.75 10.25"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
              />
            </svg>
            <span>{parseError}</span>
          </div>
        )}

        {parseSuccess && !parseError && (
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50/90 px-4 py-3 text-xs text-emerald-800">
            <div className="flex items-center gap-2.5">
              <svg
                viewBox="0 0 16 16"
                fill="none"
                className="h-4 w-4 shrink-0 text-emerald-600"
                aria-hidden="true"
              >
                <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeWidth="1.4" />
                <path
                  d="m5.2 8.2 1.9 1.9 3.7-3.9"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <span>
                Resume parsed into{" "}
                <strong>{structured.experience.length}</strong> experience{" "}
                {structured.experience.length === 1 ? "entry" : "entries"},{" "}
                <strong>{structured.education.length}</strong> education{" "}
                {structured.education.length === 1 ? "entry" : "entries"}, and{" "}
                <strong>{structured.skills.length}</strong> skills. Review or edit anything below.
              </span>
            </div>
            {geoHints.rawText.trim() && (
              <button
                type="button"
                onClick={handleSmartReparseWithAi}
                disabled={!hasAiConnection || parsing || reParsingAi}
                title={
                  hasAiConnection
                    ? "Re-extract complex multi-column or stylized layouts using your AI Connection"
                    : "Configure an AI Connection in Settings to enable Smart Re-parse with AI"
                }
                className="shrink-0 rounded-full border border-sky-deep/30 bg-white px-3 py-1 text-[11px] font-semibold text-sky-deep shadow-2xs transition-colors hover:bg-sky-soft/60 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {reParsingAi ? "Re-parsing with AI…" : "Smart Re-parse with AI"}
              </button>
            )}
          </div>
        )}

        {/* Quick Contact Snapshot */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className={LABEL}>Email</label>
            <input
              name="email"
              type="email"
              value={structured.contact.email}
              onChange={(e) =>
                setStructured((prev) => ({
                  ...prev,
                  contact: { ...prev.contact, email: e.target.value },
                }))
              }
              placeholder="you@example.com"
              className={FIELD}
            />
          </div>
          <div>
            <LocationSearchInput
              id="onboarding-contact-location"
              name="location"
              label="Current location"
              value={structured.contact.location}
              onChange={(nextLoc) =>
                setStructured((prev) => ({
                  ...prev,
                  contact: { ...prev.contact, location: nextLoc },
                }))
              }
              onSelect={handleContactLocationSelect}
              includeWorldwide={false}
              includeRemote={false}
              placeholder="Search city or country (e.g. Mexico City, Monterrey)..."
            />
          </div>
        </div>

        {/* Toggle to open structured builder if user hasn't uploaded a file yet */}
        {!shouldRenderStructuredSections && (
          <div className="flex items-center justify-between rounded-2xl border border-line bg-surface-raised/60 px-4 py-3.5">
            <div>
              <p className="text-xs font-semibold text-ink">No resume file handy?</p>
              <p className="text-xs text-slate">
                Add your experience, education, skills, and projects manually instead.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowManualEditor(true)}
              className="shrink-0 rounded-full border border-sky-deep/25 bg-white px-3.5 py-1.5 text-xs font-semibold text-sky-deep shadow-2xs transition-colors hover:bg-sky-soft/60"
            >
              + Add manually
            </button>
          </div>
        )}

        {/* Structured Resume Review Cards */}
        {shouldRenderStructuredSections && (
          <div className="space-y-5">
            {/* 1. Professional Summary */}
            <section className="rounded-2xl border border-line bg-surface-raised/35 p-5">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-ink">Professional Summary</h2>
                <span className="text-[11px] text-slate">Used for Match Scores & tailoring</span>
              </div>
              <textarea
                value={structured.summary}
                onChange={(e) =>
                  setStructured((prev) => ({ ...prev, summary: e.target.value }))
                }
                placeholder="Brief 2–3 sentence overview of your experience, domain focus, and key impact..."
                rows={3}
                className={`${FIELD} bg-white`}
              />
            </section>

            {/* 2. Skills */}
            <section className="rounded-2xl border border-line bg-surface-raised/35 p-5">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-ink">Skills</h2>
                  <span className="rounded-full bg-sky-soft px-2 py-0.5 text-[11px] font-semibold text-sky-deep">
                    {structured.skills.length}
                  </span>
                </div>
                <span className="text-[11px] text-slate">Press Enter or comma to add</span>
              </div>

              {structured.skills.length > 0 && (
                <div className="mb-3 flex flex-wrap gap-1.5">
                  {structured.skills.map((skill) => (
                    <span
                      key={skill}
                      className="inline-flex items-center gap-1 rounded-full border border-sky-deep/20 bg-white px-2.5 py-1 text-xs font-medium text-ink shadow-2xs"
                    >
                      <span>{skill}</span>
                      <button
                        type="button"
                        onClick={() => removeSkill(skill)}
                        aria-label={`Remove skill ${skill}`}
                        className="flex h-4 w-4 items-center justify-center rounded-full text-slate transition-colors hover:bg-ink/10 hover:text-ink"
                      >
                        <svg viewBox="0 0 12 12" fill="none" className="h-2.5 w-2.5" aria-hidden="true">
                          <path
                            d="M3 3l6 6M9 3 3 9"
                            stroke="currentColor"
                            strokeWidth="1.6"
                            strokeLinecap="round"
                          />
                        </svg>
                      </button>
                    </span>
                  ))}
                </div>
              )}

              <div className="flex gap-2">
                <input
                  type="text"
                  value={skillDraft}
                  onChange={(e) => setSkillDraft(e.target.value)}
                  onKeyDown={handleSkillKeyDown}
                  onBlur={() => addSkillsFromInput(skillDraft)}
                  placeholder="Add skills (e.g. SQL, Python, Power BI, C++, .NET)"
                  className={`${FIELD} bg-white`}
                />
                <button
                  type="button"
                  onClick={() => addSkillsFromInput(skillDraft)}
                  className="shrink-0 rounded-xl border border-sky-deep/25 bg-white px-4 text-xs font-semibold text-sky-deep shadow-2xs transition-colors hover:bg-sky-soft/60"
                >
                  Add
                </button>
              </div>
            </section>

            {/* 3. Work Experience Cards */}
            <section className="rounded-2xl border border-line bg-surface-raised/35 p-5">
              <div className="mb-4 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-ink">Work Experience</h2>
                  <span className="rounded-full bg-sky-soft px-2 py-0.5 text-[11px] font-semibold text-sky-deep">
                    {structured.experience.length}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={addExperience}
                  className="inline-flex items-center gap-1 rounded-full border border-sky-deep/25 bg-white px-3 py-1.5 text-xs font-semibold text-sky-deep shadow-2xs transition-colors hover:bg-sky-soft/60"
                >
                  <svg viewBox="0 0 14 14" fill="none" className="h-3.5 w-3.5" aria-hidden="true">
                    <path
                      d="M7 2.5v9M2.5 7h9"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                    />
                  </svg>
                  <span>Add experience</span>
                </button>
              </div>

              {structured.experience.length === 0 ? (
                <p className="rounded-xl border border-dashed border-line bg-white/80 px-4 py-5 text-center text-xs text-slate">
                  No work experience entries yet. Click{" "}
                  <strong className="text-ink">Add experience</strong> to add a role.
                </p>
              ) : (
                <div className="space-y-4">
                  {structured.experience.map((entry, idx) => (
                    <div
                      key={entry.id}
                      className="rounded-2xl border border-line bg-white p-4 shadow-2xs"
                    >
                      <div className="mb-3 flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold uppercase tracking-wide text-slate">
                          Role #{idx + 1}
                        </span>
                        <button
                          type="button"
                          onClick={() => removeExperience(entry.id)}
                          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-rose-600 transition-colors hover:bg-rose-50"
                        >
                          <svg viewBox="0 0 14 14" fill="none" className="h-3.5 w-3.5" aria-hidden="true">
                            <path
                              d="M2.5 4h9M5.5 4V2.8c0-.44.36-.8.8-.8h1.4c.44 0 .8.36.8.8V4m1.5 0-.5 7.2a1 1 0 0 1-1 .8h-3a1 1 0 0 1-1-.8L4 4"
                              stroke="currentColor"
                              strokeWidth="1.3"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                          <span>Remove</span>
                        </button>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className={LABEL}>Role / Job title</label>
                          <input
                            type="text"
                            value={entry.title}
                            onChange={(e) =>
                              updateExperience(entry.id, { title: e.target.value })
                            }
                            placeholder="e.g. Senior Data Analyst"
                            className={FIELD}
                          />
                        </div>
                        <div>
                          <label className={LABEL}>Company</label>
                          <input
                            type="text"
                            value={entry.company}
                            onChange={(e) =>
                              updateExperience(entry.id, { company: e.target.value })
                            }
                            placeholder="e.g. BBVA México"
                            className={FIELD}
                          />
                        </div>
                      </div>

                      <div className="mt-3 space-y-3">
                        <LocationSearchInput
                          label="Location"
                          value={entry.location}
                          onChange={(nextLoc) =>
                            updateExperience(entry.id, { location: nextLoc })
                          }
                          onSelect={(opt) =>
                            updateExperience(entry.id, { location: opt.label })
                          }
                          includeWorldwide={false}
                          includeRemote={true}
                          placeholder="Search city, country, or Remote..."
                        />

                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <MonthYearPicker
                            label="Start date"
                            value={entry.startDate}
                            onChange={(nextDate) =>
                              updateExperience(entry.id, { startDate: nextDate })
                            }
                          />
                          <MonthYearPicker
                            label="End date"
                            value={entry.current ? "Present" : entry.endDate}
                            onChange={(nextDate) =>
                              updateExperience(entry.id, {
                                endDate: nextDate,
                                current: nextDate.toLowerCase() === "present",
                              })
                            }
                            statusMode="present"
                            isStatusActive={entry.current}
                            onStatusToggle={(active) =>
                              updateExperience(entry.id, {
                                current: active,
                                endDate: active ? "Present" : "",
                              })
                            }
                          />
                        </div>
                      </div>

                      {/* Bullets */}
                      <div className="mt-4 space-y-2">
                        <div className="flex items-center justify-between">
                          <label className="text-xs font-medium text-slate">
                            Highlights & responsibilities
                          </label>
                          <button
                            type="button"
                            onClick={() => addExperienceBullet(entry.id)}
                            className="text-xs font-semibold text-sky-deep hover:underline"
                          >
                            + Add bullet
                          </button>
                        </div>
                        {entry.bullets.map((bullet, bIdx) => (
                          <div key={bIdx} className="flex items-start gap-2">
                            <span
                              aria-hidden="true"
                              className="mt-3 h-1.5 w-1.5 shrink-0 rounded-full bg-sky-deep/60"
                            />
                            <input
                              type="text"
                              value={bullet}
                              onChange={(e) =>
                                updateExperienceBullet(entry.id, bIdx, e.target.value)
                              }
                              placeholder="Quantified achievement or responsibility..."
                              className={`${FIELD} py-2`}
                            />
                            <button
                              type="button"
                              onClick={() => removeExperienceBullet(entry.id, bIdx)}
                              aria-label={`Remove bullet ${bIdx + 1}`}
                              className="mt-1.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate transition-colors hover:bg-rose-50 hover:text-rose-600"
                            >
                              <svg viewBox="0 0 12 12" fill="none" className="h-3 w-3" aria-hidden="true">
                                <path
                                  d="M3 3l6 6M9 3 3 9"
                                  stroke="currentColor"
                                  strokeWidth="1.6"
                                  strokeLinecap="round"
                                />
                              </svg>
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* 4. Education Cards */}
            <section className="rounded-2xl border border-line bg-surface-raised/35 p-5">
              <div className="mb-4 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-ink">Education</h2>
                  <span className="rounded-full bg-sky-soft px-2 py-0.5 text-[11px] font-semibold text-sky-deep">
                    {structured.education.length}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={addEducation}
                  className="inline-flex items-center gap-1 rounded-full border border-sky-deep/25 bg-white px-3 py-1.5 text-xs font-semibold text-sky-deep shadow-2xs transition-colors hover:bg-sky-soft/60"
                >
                  <svg viewBox="0 0 14 14" fill="none" className="h-3.5 w-3.5" aria-hidden="true">
                    <path
                      d="M7 2.5v9M2.5 7h9"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                    />
                  </svg>
                  <span>Add education</span>
                </button>
              </div>

              {structured.education.length === 0 ? (
                <p className="rounded-xl border border-dashed border-line bg-white/80 px-4 py-5 text-center text-xs text-slate">
                  No education entries yet. Click{" "}
                  <strong className="text-ink">Add education</strong> to add a degree or institution.
                </p>
              ) : (
                <div className="space-y-4">
                  {structured.education.map((entry, idx) => (
                    <div
                      key={entry.id}
                      className="rounded-2xl border border-line bg-white p-4 shadow-2xs"
                    >
                      <div className="mb-3 flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold uppercase tracking-wide text-slate">
                          Education #{idx + 1}
                        </span>
                        <button
                          type="button"
                          onClick={() => removeEducation(entry.id)}
                          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-rose-600 transition-colors hover:bg-rose-50"
                        >
                          <svg viewBox="0 0 14 14" fill="none" className="h-3.5 w-3.5" aria-hidden="true">
                            <path
                              d="M2.5 4h9M5.5 4V2.8c0-.44.36-.8.8-.8h1.4c.44 0 .8.36.8.8V4m1.5 0-.5 7.2a1 1 0 0 1-1 .8h-3a1 1 0 0 1-1-.8L4 4"
                              stroke="currentColor"
                              strokeWidth="1.3"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                          <span>Remove</span>
                        </button>
                      </div>

                      <div className="space-y-3">
                        <div>
                          <label className={LABEL}>Institution / University</label>
                          <input
                            type="text"
                            value={entry.school}
                            onChange={(e) =>
                              updateEducation(entry.id, { school: e.target.value })
                            }
                            placeholder="e.g. Tecnológico de Monterrey"
                            className={FIELD}
                          />
                        </div>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <BilingualCombobox
                            label="Degree"
                            value={entry.degree}
                            onChange={(nextDegree) =>
                              updateEducation(entry.id, { degree: nextDegree })
                            }
                            options={DEGREE_OPTIONS}
                            placeholder="Search B.S., Licenciatura, Ingeniería, M.S...."
                          />
                          <BilingualCombobox
                            label="Field of study"
                            value={entry.field}
                            onChange={(nextField) =>
                              updateEducation(entry.id, { field: nextField })
                            }
                            options={FIELD_OF_STUDY_OPTIONS}
                            placeholder="Search Computer Science, Ciencia de Datos..."
                          />
                        </div>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <MonthYearPicker
                            label="Start date"
                            value={entry.startDate}
                            onChange={(nextDate) =>
                              updateEducation(entry.id, { startDate: nextDate })
                            }
                          />
                          <MonthYearPicker
                            label="End date"
                            value={entry.endDate}
                            onChange={(nextDate) =>
                              updateEducation(entry.id, { endDate: nextDate })
                            }
                            statusMode="expected"
                          />
                        </div>
                        <div>
                          <label className={LABEL}>GPA (optional)</label>
                          <input
                            type="text"
                            value={entry.gpa ?? ""}
                            onChange={(e) =>
                              updateEducation(entry.id, { gpa: e.target.value })
                            }
                            placeholder="e.g. 9.4/10"
                            className={FIELD}
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* 5. Projects Cards */}
            <section className="rounded-2xl border border-line bg-surface-raised/35 p-5">
              <div className="mb-4 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-ink">Projects</h2>
                  <span className="rounded-full bg-sky-soft px-2 py-0.5 text-[11px] font-semibold text-sky-deep">
                    {structured.projects.length}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={addProject}
                  className="inline-flex items-center gap-1 rounded-full border border-sky-deep/25 bg-white px-3 py-1.5 text-xs font-semibold text-sky-deep shadow-2xs transition-colors hover:bg-sky-soft/60"
                >
                  <svg viewBox="0 0 14 14" fill="none" className="h-3.5 w-3.5" aria-hidden="true">
                    <path
                      d="M7 2.5v9M2.5 7h9"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                    />
                  </svg>
                  <span>Add project</span>
                </button>
              </div>

              {structured.projects.length === 0 ? (
                <p className="rounded-xl border border-dashed border-line bg-white/80 px-4 py-4 text-center text-xs text-slate">
                  Optional — highlight notable portfolio or open-source projects.
                </p>
              ) : (
                <div className="space-y-4">
                  {structured.projects.map((entry, idx) => (
                    <div
                      key={entry.id}
                      className="rounded-2xl border border-line bg-white p-4 shadow-2xs"
                    >
                      <div className="mb-3 flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold uppercase tracking-wide text-slate">
                          Project #{idx + 1}
                        </span>
                        <button
                          type="button"
                          onClick={() => removeProject(entry.id)}
                          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-rose-600 transition-colors hover:bg-rose-50"
                        >
                          <svg viewBox="0 0 14 14" fill="none" className="h-3.5 w-3.5" aria-hidden="true">
                            <path
                              d="M2.5 4h9M5.5 4V2.8c0-.44.36-.8.8-.8h1.4c.44 0 .8.36.8.8V4m1.5 0-.5 7.2a1 1 0 0 1-1 .8h-3a1 1 0 0 1-1-.8L4 4"
                              stroke="currentColor"
                              strokeWidth="1.3"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                          <span>Remove</span>
                        </button>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className={LABEL}>Project name</label>
                          <input
                            type="text"
                            value={entry.name}
                            onChange={(e) =>
                              updateProject(entry.id, { name: e.target.value })
                            }
                            placeholder="e.g. CDMX Transit Forecast"
                            className={FIELD}
                          />
                        </div>
                        <div>
                          <label className={LABEL}>Role (optional)</label>
                          <input
                            type="text"
                            value={entry.role ?? ""}
                            onChange={(e) =>
                              updateProject(entry.id, { role: e.target.value })
                            }
                            placeholder="e.g. Creator / Lead"
                            className={FIELD}
                          />
                        </div>
                      </div>

                      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <MonthYearPicker
                          label="Start date"
                          value={entry.startDate ?? ""}
                          onChange={(nextDate) =>
                            updateProject(entry.id, { startDate: nextDate })
                          }
                        />
                        <MonthYearPicker
                          label="End date"
                          value={entry.endDate ?? ""}
                          onChange={(nextDate) =>
                            updateProject(entry.id, { endDate: nextDate })
                          }
                          statusMode="present"
                        />
                      </div>
                      <div className="mt-3">
                        <label className={LABEL}>URL (optional)</label>
                        <input
                          type="text"
                          value={entry.url ?? ""}
                          onChange={(e) =>
                            updateProject(entry.id, { url: e.target.value })
                          }
                          placeholder="https://github.com/..."
                          className={FIELD}
                        />
                      </div>

                      <div className="mt-4 space-y-2">
                        <div className="flex items-center justify-between">
                          <label className="text-xs font-medium text-slate">
                            Project highlights
                          </label>
                          <button
                            type="button"
                            onClick={() => addProjectBullet(entry.id)}
                            className="text-xs font-semibold text-sky-deep hover:underline"
                          >
                            + Add bullet
                          </button>
                        </div>
                        {entry.bullets.map((bullet, bIdx) => (
                          <div key={bIdx} className="flex items-start gap-2">
                            <span
                              aria-hidden="true"
                              className="mt-3 h-1.5 w-1.5 shrink-0 rounded-full bg-sky-deep/60"
                            />
                            <input
                              type="text"
                              value={bullet}
                              onChange={(e) =>
                                updateProjectBullet(entry.id, bIdx, e.target.value)
                              }
                              placeholder="What you built and the measurable outcome..."
                              className={`${FIELD} py-2`}
                            />
                            <button
                              type="button"
                              onClick={() => removeProjectBullet(entry.id, bIdx)}
                              aria-label={`Remove project bullet ${bIdx + 1}`}
                              className="mt-1.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate transition-colors hover:bg-rose-50 hover:text-rose-600"
                            >
                              <svg viewBox="0 0 12 12" fill="none" className="h-3 w-3" aria-hidden="true">
                                <path
                                  d="M3 3l6 6M9 3 3 9"
                                  stroke="currentColor"
                                  strokeWidth="1.6"
                                  strokeLinecap="round"
                                />
                              </svg>
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* 6. Certifications Cards */}
            <section className="rounded-2xl border border-line bg-surface-raised/35 p-5">
              <div className="mb-4 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-ink">Certifications</h2>
                  <span className="rounded-full bg-sky-soft px-2 py-0.5 text-[11px] font-semibold text-sky-deep">
                    {certifications.length}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={addCertification}
                  className="inline-flex items-center gap-1 rounded-full border border-sky-deep/25 bg-white px-3 py-1.5 text-xs font-semibold text-sky-deep shadow-2xs transition-colors hover:bg-sky-soft/60"
                >
                  <svg viewBox="0 0 14 14" fill="none" className="h-3.5 w-3.5" aria-hidden="true">
                    <path
                      d="M7 2.5v9M2.5 7h9"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                    />
                  </svg>
                  <span>Add certification</span>
                </button>
              </div>

              {certifications.length === 0 ? (
                <p className="rounded-xl border border-dashed border-line bg-white/80 px-4 py-4 text-center text-xs text-slate">
                  Optional — add licenses or certifications (AWS, Power BI, dbt, Scrum) to boost your Match Score.
                </p>
              ) : (
                <div className="space-y-4">
                  {certifications.map((entry, idx) => (
                    <div
                      key={entry.id}
                      className="rounded-2xl border border-line bg-white p-4 shadow-2xs"
                    >
                      <div className="mb-3 flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold uppercase tracking-wide text-slate">
                          Certification #{idx + 1}
                        </span>
                        <button
                          type="button"
                          onClick={() => removeCertification(entry.id)}
                          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-rose-600 transition-colors hover:bg-rose-50"
                        >
                          <svg viewBox="0 0 14 14" fill="none" className="h-3.5 w-3.5" aria-hidden="true">
                            <path
                              d="M2.5 4h9M5.5 4V2.8c0-.44.36-.8.8-.8h1.4c.44 0 .8.36.8.8V4m1.5 0-.5 7.2a1 1 0 0 1-1 .8h-3a1 1 0 0 1-1-.8L4 4"
                              stroke="currentColor"
                              strokeWidth="1.3"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                          <span>Remove</span>
                        </button>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className={LABEL}>Certification name</label>
                          <input
                            type="text"
                            value={entry.name}
                            onChange={(e) =>
                              updateCertification(entry.id, { name: e.target.value })
                            }
                            placeholder="e.g. Microsoft Certified: Power BI Data Analyst"
                            className={FIELD}
                          />
                        </div>
                        <div>
                          <label className={LABEL}>Issuing organization</label>
                          <input
                            type="text"
                            value={entry.issuer}
                            onChange={(e) =>
                              updateCertification(entry.id, { issuer: e.target.value })
                            }
                            placeholder="e.g. Microsoft, AWS, Google"
                            className={FIELD}
                          />
                        </div>
                        <MonthYearPicker
                          label="Issue date"
                          value={entry.issueDate ?? ""}
                          onChange={(nextDate) =>
                            updateCertification(entry.id, { issueDate: nextDate })
                          }
                        />
                        <MonthYearPicker
                          label="Expiration / Expected"
                          value={entry.expirationDate ?? ""}
                          onChange={(nextDate) =>
                            updateCertification(entry.id, { expirationDate: nextDate })
                          }
                          statusMode="expected"
                        />
                        <div>
                          <label className={LABEL}>Credential ID (optional)</label>
                          <input
                            type="text"
                            value={entry.credentialId ?? ""}
                            onChange={(e) =>
                              updateCertification(entry.id, { credentialId: e.target.value })
                            }
                            placeholder="e.g. PL300-7712"
                            className={FIELD}
                          />
                        </div>
                        <div>
                          <label className={LABEL}>Credential URL (optional)</label>
                          <input
                            type="text"
                            value={entry.url ?? ""}
                            onChange={(e) =>
                              updateCertification(entry.id, { url: e.target.value })
                            }
                            placeholder="https://..."
                            className={FIELD}
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* 7. Language Proficiency (4-Dimension CEFR) */}
            <section className="rounded-2xl border border-line bg-surface-raised/35 p-5">
              <div className="mb-3">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-ink">Language Proficiency (CEFR)</h2>
                  <span className="rounded-full bg-sky-soft px-2 py-0.5 text-[11px] font-semibold text-sky-deep">
                    {languageProficiencies.length}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-slate">
                  Selecting a General level auto-fills Reading, Speaking, and Writing; adjust any individual skill below if needed.
                </p>
              </div>
              <LanguageProficiencyEditor
                value={languageProficiencies}
                onChange={handleLanguageProficienciesChange}
              />
            </section>
          </div>
        )}

        <div className="pt-2">
          <SubmitButton
            disabled={parsing}
            pendingText="Saving & continuing…"
            className={CTA_FULL}
          >
            {parsing ? "Parsing resume…" : "Continue to Contact & Location"}
          </SubmitButton>
        </div>
      </form>
    </OnboardingShell>
  );
}
