"use client";

import { memo, useState } from "react";
import Link from "next/link";
import {
  createEmptyCertificationEntry,
  createEmptyEducationEntry,
  createEmptyExperienceEntry,
  createEmptyProjectEntry,
} from "@/lib/cv-workspace";
import {
  appendEmptyBullet,
  expandSectionOnAdd,
  updateBulletAt,
  type CvItemRemovalEvent,
} from "@/lib/cv-editor-state";
import {
  formatResumeLanguageLine,
  projectLanguagesForResume,
  type LanguageProficiencyEntry,
  type StructuredCertificationEntry,
  type StructuredEducationEntry,
  type StructuredExperienceEntry,
  type StructuredProjectEntry,
  type StructuredResumeContact,
  type StructuredResumeContent,
} from "@/lib/structured-resume";
import {
  DEGREE_OPTIONS,
  FIELD_OF_STUDY_OPTIONS,
  togglePresentEndDateState,
} from "@/lib/structured-inputs";
import { LocationSearchInput } from "@/components/geo";
import { BilingualCombobox, MonthYearPicker } from "@/components/forms";
import { TechnicalSkillsInput } from "./TechnicalSkillsInput";

export type StructuredResumeSectionKey =
  | "contact"
  | "summary"
  | "skills"
  | "experience"
  | "education"
  | "projects"
  | "certifications";

export interface StructuredResumeFormProps {
  value: StructuredResumeContent;
  onChange: (next: StructuredResumeContent) => void;
  onItemRemoved?: (event: CvItemRemovalEvent) => void;
  visibleSections?: StructuredResumeSectionKey[];
  compact?: boolean;
  candidateLanguages?: readonly LanguageProficiencyEntry[];
  initialCollapsedSections?: Partial<Record<StructuredResumeSectionKey, boolean>>;
}

const ALL_SECTIONS: StructuredResumeSectionKey[] = [
  "contact",
  "summary",
  "skills",
  "experience",
  "education",
  "projects",
  "certifications",
];

const INPUT_CLASS =
  "w-full rounded-xl border border-ink/15 bg-white px-3 py-2 text-xs text-ink placeholder:text-slate/70 transition-colors focus:border-sky-deep focus:outline-none focus:ring-2 focus:ring-sky-soft";
const LABEL_CLASS = "mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate";

export const StructuredResumeForm = memo(function StructuredResumeForm({
  value,
  onChange,
  onItemRemoved,
  visibleSections = ALL_SECTIONS,
  compact = false,
  candidateLanguages,
  initialCollapsedSections,
}: StructuredResumeFormProps) {
  const [collapsedSections, setCollapsedSections] = useState<
    Partial<Record<StructuredResumeSectionKey, boolean>>
  >(() => ({ ...(initialCollapsedSections ?? {}) }));
  const [previousEndDates, setPreviousEndDates] = useState<Record<string, string>>({});

  const show = (key: StructuredResumeSectionKey) => visibleSections.includes(key);
  const toggleSection = (key: StructuredResumeSectionKey) => {
    setCollapsedSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const updateContact = (patch: Partial<StructuredResumeContact>) => {
    onChange({
      ...value,
      contact: {
        ...value.contact,
        ...patch,
      },
    });
  };

  const handleAddSkills = (nextSkills: string[]) => {
    setCollapsedSections((prev) => expandSectionOnAdd(prev, "skills"));
    onChange({ ...value, skills: nextSkills });
  };

  const removeSkill = (skillToRemove: string) => {
    onItemRemoved?.({
      kind: "skill",
      itemName: skillToRemove,
      previousStructured: value,
    });
    onChange({
      ...value,
      skills: value.skills.filter((s) => s !== skillToRemove),
    });
  };

  // Experience helpers
  const updateExperience = (
    index: number,
    patch: Partial<StructuredExperienceEntry>
  ) => {
    const next = value.experience.map((entry, idx) =>
      idx === index ? { ...entry, ...patch } : entry
    );
    onChange({ ...value, experience: next });
  };

  const addExperience = () => {
    setCollapsedSections((prev) => expandSectionOnAdd(prev, "experience"));
    onChange({
      ...value,
      experience: [
        ...value.experience,
        createEmptyExperienceEntry(value.experience.length + 1),
      ],
    });
  };

  const removeExperience = (index: number) => {
    const removed = value.experience[index];
    onItemRemoved?.({
      kind: "experience",
      itemName: removed?.title || removed?.company,
      previousStructured: value,
    });
    const removedKey = removed?.id || `exp-${index}`;
    setPreviousEndDates((prev) => {
      if (!(removedKey in prev)) return prev;
      const next = { ...prev };
      delete next[removedKey];
      return next;
    });
    onChange({
      ...value,
      experience: value.experience.filter((_, idx) => idx !== index),
    });
  };

  const updateExperienceBullet = (expIdx: number, bulletIdx: number, text: string) => {
    const entry = value.experience[expIdx];
    if (!entry) return;
    updateExperience(expIdx, {
      bullets: updateBulletAt(entry.bullets, bulletIdx, text),
    });
  };

  const addExperienceBullet = (expIdx: number) => {
    const entry = value.experience[expIdx];
    if (!entry) return;
    setCollapsedSections((prev) => expandSectionOnAdd(prev, "experience"));
    updateExperience(expIdx, { bullets: appendEmptyBullet(entry.bullets) });
  };

  const removeExperienceBullet = (expIdx: number, bulletIdx: number) => {
    const entry = value.experience[expIdx];
    if (!entry) return;
    onItemRemoved?.({
      kind: "bullet",
      previousStructured: value,
    });
    const nextBullets = entry.bullets.filter((_, i) => i !== bulletIdx);
    updateExperience(expIdx, { bullets: nextBullets.length > 0 ? nextBullets : [""] });
  };

  // Education helpers
  const updateEducation = (
    index: number,
    patch: Partial<StructuredEducationEntry>
  ) => {
    const next = value.education.map((entry, idx) =>
      idx === index ? { ...entry, ...patch } : entry
    );
    onChange({ ...value, education: next });
  };

  const addEducation = () => {
    setCollapsedSections((prev) => expandSectionOnAdd(prev, "education"));
    onChange({
      ...value,
      education: [
        ...value.education,
        createEmptyEducationEntry(value.education.length + 1),
      ],
    });
  };

  const removeEducation = (index: number) => {
    const removed = value.education[index];
    onItemRemoved?.({
      kind: "education",
      itemName: removed?.school || removed?.degree,
      previousStructured: value,
    });
    onChange({
      ...value,
      education: value.education.filter((_, idx) => idx !== index),
    });
  };

  // Project helpers
  const updateProject = (
    index: number,
    patch: Partial<StructuredProjectEntry>
  ) => {
    const next = value.projects.map((entry, idx) =>
      idx === index ? { ...entry, ...patch } : entry
    );
    onChange({ ...value, projects: next });
  };

  const addProject = () => {
    setCollapsedSections((prev) => expandSectionOnAdd(prev, "projects"));
    onChange({
      ...value,
      projects: [
        ...value.projects,
        createEmptyProjectEntry(value.projects.length + 1),
      ],
    });
  };

  const removeProject = (index: number) => {
    const removed = value.projects[index];
    onItemRemoved?.({
      kind: "project",
      itemName: removed?.name,
      previousStructured: value,
    });
    onChange({
      ...value,
      projects: value.projects.filter((_, idx) => idx !== index),
    });
  };

  const updateProjectBullet = (projIdx: number, bulletIdx: number, text: string) => {
    const entry = value.projects[projIdx];
    if (!entry) return;
    updateProject(projIdx, {
      bullets: updateBulletAt(entry.bullets, bulletIdx, text),
    });
  };

  const addProjectBullet = (projIdx: number) => {
    const entry = value.projects[projIdx];
    if (!entry) return;
    setCollapsedSections((prev) => expandSectionOnAdd(prev, "projects"));
    updateProject(projIdx, { bullets: appendEmptyBullet(entry.bullets) });
  };

  const removeProjectBullet = (projIdx: number, bulletIdx: number) => {
    const entry = value.projects[projIdx];
    if (!entry) return;
    onItemRemoved?.({
      kind: "bullet",
      previousStructured: value,
    });
    const nextBullets = entry.bullets.filter((_, i) => i !== bulletIdx);
    updateProject(projIdx, { bullets: nextBullets.length > 0 ? nextBullets : [""] });
  };

  // Certification helpers
  const certifications = value.certifications ?? [];

  const updateCertification = (
    index: number,
    patch: Partial<StructuredCertificationEntry>
  ) => {
    const next = certifications.map((entry, idx) =>
      idx === index ? { ...entry, ...patch } : entry
    );
    onChange({ ...value, certifications: next });
  };

  const addCertification = () => {
    setCollapsedSections((prev) => expandSectionOnAdd(prev, "certifications"));
    onChange({
      ...value,
      certifications: [
        ...certifications,
        createEmptyCertificationEntry(certifications.length + 1),
      ],
    });
  };

  const removeCertification = (index: number) => {
    const removed = certifications[index];
    onItemRemoved?.({
      kind: "certification",
      itemName: removed?.name || removed?.issuer,
      previousStructured: value,
    });
    onChange({
      ...value,
      certifications: certifications.filter((_, idx) => idx !== index),
    });
  };

  const projectedLanguages =
    candidateLanguages && candidateLanguages.length > 0
      ? projectLanguagesForResume(candidateLanguages)
      : projectLanguagesForResume(value.languages ?? []);

  const cardPadding = compact ? "p-4" : "p-5";

  return (
    <div className="space-y-4">
      {/* 1. Contact */}
      {show("contact") && (
        <section className={`rounded-2xl border border-line bg-white shadow-sm ${cardPadding}`}>
          <button
            type="button"
            onClick={() => toggleSection("contact")}
            className="flex w-full items-center justify-between text-left"
          >
            <div>
              <h3 className="text-sm font-semibold text-ink">Contact</h3>
              <p className="text-xs text-slate">Header identity and links shown on your CV</p>
            </div>
            <ChevronIcon rotated={!collapsedSections.contact} />
          </button>

          {!collapsedSections.contact && (
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className={LABEL_CLASS}>Full name</label>
                <input
                  type="text"
                  value={value.contact.fullName}
                  onChange={(e) => updateContact({ fullName: e.target.value })}
                  placeholder="Sofía Garza"
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>Email</label>
                <input
                  type="email"
                  value={value.contact.email}
                  onChange={(e) => updateContact({ email: e.target.value })}
                  placeholder="you@example.com"
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>Phone</label>
                <input
                  type="text"
                  value={value.contact.phone}
                  onChange={(e) => updateContact({ phone: e.target.value })}
                  placeholder="+52 55 1234 5678"
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>Location</label>
                <LocationSearchInput
                  value={value.contact.location}
                  onChange={(nextLoc) => updateContact({ location: nextLoc })}
                  onSelect={(opt) => updateContact({ location: opt.label })}
                  includeWorldwide={false}
                  includeRemote={false}
                  variant="compact"
                  placeholder="Mexico City, Mexico"
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>LinkedIn</label>
                <input
                  type="text"
                  value={value.contact.linkedin ?? ""}
                  onChange={(e) => updateContact({ linkedin: e.target.value })}
                  placeholder="linkedin.com/in/username"
                  className={INPUT_CLASS}
                />
              </div>
              <div className="sm:col-span-2">
                <label className={LABEL_CLASS}>Portfolio / Website</label>
                <input
                  type="text"
                  value={value.contact.website ?? ""}
                  onChange={(e) => updateContact({ website: e.target.value })}
                  placeholder="github.com/username"
                  className={INPUT_CLASS}
                />
              </div>
            </div>
          )}
        </section>
      )}

      {/* 2. Summary */}
      {show("summary") && (
        <section className={`rounded-2xl border border-line bg-white shadow-sm ${cardPadding}`}>
          <button
            type="button"
            onClick={() => toggleSection("summary")}
            className="flex w-full items-center justify-between text-left"
          >
            <div>
              <h3 className="text-sm font-semibold text-ink">Professional Summary</h3>
              <p className="text-xs text-slate">Concise 2–3 sentence pitch for recruiters and ATS</p>
            </div>
            <ChevronIcon rotated={!collapsedSections.summary} />
          </button>

          {!collapsedSections.summary && (
            <div className="mt-3">
              <textarea
                rows={3}
                value={value.summary}
                onChange={(e) => onChange({ ...value, summary: e.target.value })}
                placeholder="Data Analyst with 4+ years building SQL, Python, and Power BI pipelines..."
                className={`${INPUT_CLASS} min-h-[84px] resize-y leading-relaxed`}
              />
            </div>
          )}
        </section>
      )}

      {/* 3. Skills */}
      {show("skills") && (
        <section className={`rounded-2xl border border-line bg-white shadow-sm ${cardPadding}`}>
          <button
            type="button"
            onClick={() => toggleSection("skills")}
            className="flex w-full items-center justify-between text-left"
          >
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold text-ink">Technical Skills</h3>
              <span className="rounded-full bg-surface-raised px-2 py-0.5 text-[11px] font-semibold text-slate">
                {value.skills.length}
              </span>
            </div>
            <ChevronIcon rotated={!collapsedSections.skills} />
          </button>

          {!collapsedSections.skills && (
            <div className="mt-3 space-y-3">
              <TechnicalSkillsInput
                existingSkills={value.skills}
                onAddSkills={handleAddSkills}
              />

              {value.skills.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {value.skills.map((skill) => (
                    <span
                      key={skill}
                      className="inline-flex items-center gap-1 rounded-full border border-sky-deep/20 bg-sky-soft/70 px-2.5 py-1 text-xs font-medium text-ink"
                    >
                      <span>{skill}</span>
                      <button
                        type="button"
                        onClick={() => removeSkill(skill)}
                        aria-label={`Remove ${skill}`}
                        className="ml-0.5 rounded-full p-0.5 text-slate transition-colors hover:bg-ink/10 hover:text-ink"
                      >
                        ✕
                      </button>
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate">No skills added yet.</p>
              )}
            </div>
          )}
        </section>
      )}

      {/* 4. Work Experience */}
      {show("experience") && (
        <section className={`rounded-2xl border border-line bg-white shadow-sm ${cardPadding}`}>
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => toggleSection("experience")}
              className="flex flex-1 items-center justify-between text-left"
            >
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold text-ink">Work Experience</h3>
                <span className="rounded-full bg-surface-raised px-2 py-0.5 text-[11px] font-semibold text-slate">
                  {value.experience.length}
                </span>
              </div>
              <ChevronIcon rotated={!collapsedSections.experience} />
            </button>
            <button
              type="button"
              onClick={addExperience}
              className="rounded-full border border-sky-deep/30 bg-sky-soft/60 px-3 py-1 text-xs font-semibold text-sky-deep transition-colors hover:bg-sky-deep hover:text-white"
            >
              + Add Experience
            </button>
          </div>

          {!collapsedSections.experience && (
            <div className="mt-4 space-y-4">
              {value.experience.length === 0 ? (
                <div className="rounded-xl border border-dashed border-line bg-surface-raised/40 p-4 text-center text-xs text-slate">
                  No work experience entries yet. Click <strong>+ Add Experience</strong> to add a role.
                </div>
              ) : (
                value.experience.map((entry, expIdx) => (
                  <div
                    key={entry.id || `exp-${expIdx}`}
                    className="rounded-xl border border-line bg-surface-raised/35 p-4 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-ink">
                        Role #{expIdx + 1}
                        {entry.company ? ` · ${entry.company}` : ""}
                      </span>
                      <button
                        type="button"
                        onClick={() => removeExperience(expIdx)}
                        className="rounded-lg px-2 py-1 text-[11px] font-medium text-rose-600 transition-colors hover:bg-rose-50"
                      >
                        Remove
                      </button>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className={LABEL_CLASS}>Job title</label>
                        <input
                          type="text"
                          value={entry.title}
                          onChange={(e) =>
                            updateExperience(expIdx, { title: e.target.value })
                          }
                          placeholder="Senior Data Analyst"
                          className={INPUT_CLASS}
                        />
                      </div>
                      <div>
                        <label className={LABEL_CLASS}>Company</label>
                        <input
                          type="text"
                          value={entry.company}
                          onChange={(e) =>
                            updateExperience(expIdx, { company: e.target.value })
                          }
                          placeholder="Konfío"
                          className={INPUT_CLASS}
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className={LABEL_CLASS}>Location</label>
                        <LocationSearchInput
                          value={entry.location}
                          onChange={(nextLoc) =>
                            updateExperience(expIdx, { location: nextLoc })
                          }
                          onSelect={(opt) =>
                            updateExperience(expIdx, { location: opt.label })
                          }
                          includeWorldwide={false}
                          includeRemote={true}
                          variant="compact"
                          placeholder="Mexico City, Mexico or Remote"
                        />
                      </div>
                      <MonthYearPicker
                        label="Start date"
                        value={entry.startDate}
                        onChange={(nextDate) =>
                          updateExperience(expIdx, { startDate: nextDate })
                        }
                        compact
                      />
                      <MonthYearPicker
                        label="End date"
                        value={entry.current ? "Present" : entry.endDate}
                        onChange={(nextDate) => {
                          const entryKey = entry.id || `exp-${expIdx}`;
                          const isNextPresent = nextDate.trim().toLowerCase() === "present";
                          if (!isNextPresent) {
                            setPreviousEndDates((prev) => ({
                              ...prev,
                              [entryKey]: nextDate,
                            }));
                          }
                          updateExperience(expIdx, {
                            endDate: nextDate,
                            current: isNextPresent,
                          });
                        }}
                        statusMode="present"
                        isStatusActive={entry.current}
                        onStatusToggle={(active) => {
                          const entryKey = entry.id || `exp-${expIdx}`;
                          const nextState = togglePresentEndDateState(
                            { current: entry.current, endDate: entry.endDate },
                            previousEndDates[entryKey],
                            active
                          );
                          setPreviousEndDates((prev) => ({
                            ...prev,
                            [entryKey]: nextState.previousEndDate,
                          }));
                          updateExperience(expIdx, {
                            current: nextState.current,
                            endDate: nextState.endDate,
                          });
                        }}
                        compact
                      />
                    </div>

                    <div className="space-y-2 pt-1">
                      <div className="flex items-center justify-between">
                        <label className={LABEL_CLASS}>Impact bullets</label>
                        <button
                          type="button"
                          onClick={() => addExperienceBullet(expIdx)}
                          className="text-[11px] font-semibold text-sky-deep hover:underline"
                        >
                          + Add bullet
                        </button>
                      </div>
                      {(entry.bullets.length > 0 ? entry.bullets : [""]).map(
                        (bullet, bulletIdx) => (
                          <div key={bulletIdx} className="flex items-start gap-2">
                            <span className="mt-2 text-xs font-bold text-sky-deep">•</span>
                            <textarea
                              rows={2}
                              value={bullet}
                              onChange={(e) =>
                                updateExperienceBullet(expIdx, bulletIdx, e.target.value)
                              }
                              placeholder="Built automated dbt pipeline reducing reporting latency by 40%..."
                              className={`${INPUT_CLASS} min-h-[54px] resize-y leading-relaxed`}
                            />
                            <button
                              type="button"
                              onClick={() => removeExperienceBullet(expIdx, bulletIdx)}
                              aria-label="Remove bullet"
                              className="mt-1.5 rounded-lg px-1.5 py-1 text-xs text-slate transition-colors hover:bg-rose-50 hover:text-rose-600"
                            >
                              ✕
                            </button>
                          </div>
                        )
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </section>
      )}

      {/* 5. Education */}
      {show("education") && (
        <section className={`rounded-2xl border border-line bg-white shadow-sm ${cardPadding}`}>
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => toggleSection("education")}
              className="flex flex-1 items-center justify-between text-left"
            >
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold text-ink">Education</h3>
                <span className="rounded-full bg-surface-raised px-2 py-0.5 text-[11px] font-semibold text-slate">
                  {value.education.length}
                </span>
              </div>
              <ChevronIcon rotated={!collapsedSections.education} />
            </button>
            <button
              type="button"
              onClick={addEducation}
              className="rounded-full border border-sky-deep/30 bg-sky-soft/60 px-3 py-1 text-xs font-semibold text-sky-deep transition-colors hover:bg-sky-deep hover:text-white"
            >
              + Add Education
            </button>
          </div>

          {!collapsedSections.education && (
            <div className="mt-4 space-y-4">
              {value.education.length === 0 ? (
                <div className="rounded-xl border border-dashed border-line bg-surface-raised/40 p-4 text-center text-xs text-slate">
                  No education entries yet. Click <strong>+ Add Education</strong> to add a degree.
                </div>
              ) : (
                value.education.map((entry, eduIdx) => (
                  <div
                    key={entry.id || `edu-${eduIdx}`}
                    className="rounded-xl border border-line bg-surface-raised/35 p-4 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-ink">
                        Education #{eduIdx + 1}
                        {entry.school ? ` · ${entry.school}` : ""}
                      </span>
                      <button
                        type="button"
                        onClick={() => removeEducation(eduIdx)}
                        className="rounded-lg px-2 py-1 text-[11px] font-medium text-rose-600 transition-colors hover:bg-rose-50"
                      >
                        Remove
                      </button>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="sm:col-span-2">
                        <label className={LABEL_CLASS}>Institution / School</label>
                        <input
                          type="text"
                          value={entry.school}
                          onChange={(e) =>
                            updateEducation(eduIdx, { school: e.target.value })
                          }
                          placeholder="Tecnológico de Monterrey (ITESM)"
                          className={INPUT_CLASS}
                        />
                      </div>
                      <BilingualCombobox
                        label="Degree"
                        value={entry.degree}
                        onChange={(nextDegree) =>
                          updateEducation(eduIdx, { degree: nextDegree })
                        }
                        options={DEGREE_OPTIONS}
                        placeholder="Search B.S., Licenciatura, Ingeniería, M.S...."
                        compact
                      />
                      <BilingualCombobox
                        label="Field of study"
                        value={entry.field}
                        onChange={(nextField) =>
                          updateEducation(eduIdx, { field: nextField })
                        }
                        options={FIELD_OF_STUDY_OPTIONS}
                        placeholder="Search Computer Science, Ciencia de Datos..."
                        compact
                      />
                      <MonthYearPicker
                        label="Start date"
                        value={entry.startDate}
                        onChange={(nextDate) =>
                          updateEducation(eduIdx, { startDate: nextDate })
                        }
                        compact
                      />
                      <MonthYearPicker
                        label="End date"
                        value={entry.endDate}
                        onChange={(nextDate) =>
                          updateEducation(eduIdx, { endDate: nextDate })
                        }
                        statusMode="expected"
                        compact
                      />
                      <div className="sm:col-span-2">
                        <label className={LABEL_CLASS}>GPA (optional)</label>
                        <input
                          type="text"
                          value={entry.gpa ?? ""}
                          onChange={(e) =>
                            updateEducation(eduIdx, { gpa: e.target.value })
                          }
                          placeholder="95/100"
                          className={INPUT_CLASS}
                        />
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </section>
      )}

      {/* 6. Projects */}
      {show("projects") && (
        <section className={`rounded-2xl border border-line bg-white shadow-sm ${cardPadding}`}>
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => toggleSection("projects")}
              className="flex flex-1 items-center justify-between text-left"
            >
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold text-ink">Projects</h3>
                <span className="rounded-full bg-surface-raised px-2 py-0.5 text-[11px] font-semibold text-slate">
                  {value.projects.length}
                </span>
              </div>
              <ChevronIcon rotated={!collapsedSections.projects} />
            </button>
            <button
              type="button"
              onClick={addProject}
              className="rounded-full border border-sky-deep/30 bg-sky-soft/60 px-3 py-1 text-xs font-semibold text-sky-deep transition-colors hover:bg-sky-deep hover:text-white"
            >
              + Add Project
            </button>
          </div>

          {!collapsedSections.projects && (
            <div className="mt-4 space-y-4">
              {value.projects.length === 0 ? (
                <div className="rounded-xl border border-dashed border-line bg-surface-raised/40 p-4 text-center text-xs text-slate">
                  No projects added yet. Highlight portfolio or open-source work with <strong>+ Add Project</strong>.
                </div>
              ) : (
                value.projects.map((entry, projIdx) => (
                  <div
                    key={entry.id || `proj-${projIdx}`}
                    className="rounded-xl border border-line bg-surface-raised/35 p-4 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-ink">
                        Project #{projIdx + 1}
                        {entry.name ? ` · ${entry.name}` : ""}
                      </span>
                      <button
                        type="button"
                        onClick={() => removeProject(projIdx)}
                        className="rounded-lg px-2 py-1 text-[11px] font-medium text-rose-600 transition-colors hover:bg-rose-50"
                      >
                        Remove
                      </button>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className={LABEL_CLASS}>Project name</label>
                        <input
                          type="text"
                          value={entry.name}
                          onChange={(e) =>
                            updateProject(projIdx, { name: e.target.value })
                          }
                          placeholder="CDMX Transit Analytics"
                          className={INPUT_CLASS}
                        />
                      </div>
                      <div>
                        <label className={LABEL_CLASS}>Role (optional)</label>
                        <input
                          type="text"
                          value={entry.role ?? ""}
                          onChange={(e) =>
                            updateProject(projIdx, { role: e.target.value })
                          }
                          placeholder="Lead Developer"
                          className={INPUT_CLASS}
                        />
                      </div>
                      <MonthYearPicker
                        label="Start date"
                        value={entry.startDate ?? ""}
                        onChange={(nextDate) =>
                          updateProject(projIdx, { startDate: nextDate })
                        }
                        compact
                      />
                      <MonthYearPicker
                        label="End date"
                        value={entry.endDate ?? ""}
                        onChange={(nextDate) =>
                          updateProject(projIdx, { endDate: nextDate })
                        }
                        statusMode="present"
                        compact
                      />
                      <div className="sm:col-span-2">
                        <label className={LABEL_CLASS}>URL (optional)</label>
                        <input
                          type="text"
                          value={entry.url ?? ""}
                          onChange={(e) =>
                            updateProject(projIdx, { url: e.target.value })
                          }
                          placeholder="https://github.com/..."
                          className={INPUT_CLASS}
                        />
                      </div>
                    </div>

                    <div className="space-y-2 pt-1">
                      <div className="flex items-center justify-between">
                        <label className={LABEL_CLASS}>Highlights</label>
                        <button
                          type="button"
                          onClick={() => addProjectBullet(projIdx)}
                          className="text-[11px] font-semibold text-sky-deep hover:underline"
                        >
                          + Add bullet
                        </button>
                      </div>
                      {(entry.bullets.length > 0 ? entry.bullets : [""]).map(
                        (bullet, bulletIdx) => (
                          <div key={bulletIdx} className="flex items-start gap-2">
                            <span className="mt-2 text-xs font-bold text-sky-deep">•</span>
                            <textarea
                              rows={2}
                              value={bullet}
                              onChange={(e) =>
                                updateProjectBullet(projIdx, bulletIdx, e.target.value)
                              }
                              placeholder="Designed interactive Power BI dashboard analyzing 2M+ trips..."
                              className={`${INPUT_CLASS} min-h-[54px] resize-y leading-relaxed`}
                            />
                            <button
                              type="button"
                              onClick={() => removeProjectBullet(projIdx, bulletIdx)}
                              aria-label="Remove bullet"
                              className="mt-1.5 rounded-lg px-1.5 py-1 text-xs text-slate transition-colors hover:bg-rose-50 hover:text-rose-600"
                            >
                              ✕
                            </button>
                          </div>
                        )
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </section>
      )}

      {/* 7. Certifications */}
      {show("certifications") && (
        <section className={`rounded-2xl border border-line bg-white shadow-sm ${cardPadding}`}>
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => toggleSection("certifications")}
              className="flex flex-1 items-center justify-between text-left"
            >
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold text-ink">Certifications</h3>
                <span className="rounded-full bg-surface-raised px-2 py-0.5 text-[11px] font-semibold text-slate">
                  {certifications.length}
                </span>
              </div>
              <ChevronIcon rotated={!collapsedSections.certifications} />
            </button>
            <button
              type="button"
              onClick={addCertification}
              className="rounded-full border border-sky-deep/30 bg-sky-soft/60 px-3 py-1 text-xs font-semibold text-sky-deep transition-colors hover:bg-sky-deep hover:text-white"
            >
              + Add Certification
            </button>
          </div>

          {!collapsedSections.certifications && (
            <div className="mt-4 space-y-4">
              {certifications.length === 0 ? (
                <div className="rounded-xl border border-dashed border-line bg-surface-raised/40 p-4 text-center text-xs text-slate">
                  No certifications added yet. Click <strong>+ Add Certification</strong> to highlight credentials that boost your Match Score.
                </div>
              ) : (
                certifications.map((entry, certIdx) => (
                  <div
                    key={entry.id || `cert-${certIdx}`}
                    className="space-y-3 rounded-xl border border-line bg-surface-raised/35 p-4"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-ink">
                        Certification #{certIdx + 1}
                        {entry.name ? ` · ${entry.name}` : ""}
                      </span>
                      <button
                        type="button"
                        onClick={() => removeCertification(certIdx)}
                        className="rounded-lg px-2 py-1 text-[11px] font-medium text-rose-600 transition-colors hover:bg-rose-50"
                      >
                        Remove
                      </button>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className={LABEL_CLASS}>Certification name</label>
                        <input
                          type="text"
                          value={entry.name}
                          onChange={(e) =>
                            updateCertification(certIdx, { name: e.target.value })
                          }
                          placeholder="AWS Certified Data Engineer – Associate"
                          className={INPUT_CLASS}
                        />
                      </div>
                      <div>
                        <label className={LABEL_CLASS}>Issuing organization</label>
                        <input
                          type="text"
                          value={entry.issuer}
                          onChange={(e) =>
                            updateCertification(certIdx, { issuer: e.target.value })
                          }
                          placeholder="Amazon Web Services"
                          className={INPUT_CLASS}
                        />
                      </div>
                      <MonthYearPicker
                        label="Issue date"
                        value={entry.issueDate ?? ""}
                        onChange={(nextDate) =>
                          updateCertification(certIdx, { issueDate: nextDate })
                        }
                        compact
                      />
                      <MonthYearPicker
                        label="Expiration / Expected"
                        value={entry.expirationDate ?? ""}
                        onChange={(nextDate) =>
                          updateCertification(certIdx, { expirationDate: nextDate })
                        }
                        statusMode="expected"
                        compact
                      />
                      <div>
                        <label className={LABEL_CLASS}>Credential ID (optional)</label>
                        <input
                          type="text"
                          value={entry.credentialId ?? ""}
                          onChange={(e) =>
                            updateCertification(certIdx, { credentialId: e.target.value })
                          }
                          placeholder="PL300-7712"
                          className={INPUT_CLASS}
                        />
                      </div>
                      <div>
                        <label className={LABEL_CLASS}>Credential URL (optional)</label>
                        <input
                          type="text"
                          value={entry.url ?? ""}
                          onChange={(e) =>
                            updateCertification(certIdx, { url: e.target.value })
                          }
                          placeholder="https://learn.microsoft.com/..."
                          className={INPUT_CLASS}
                        />
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </section>
      )}

      {/* 8. Concise Projected Languages Summary (4-dimension CEFR edited in Candidate Profile) */}
      <section className={`rounded-2xl border border-line bg-white shadow-sm ${cardPadding}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-ink">Languages (General Summary)</h3>
            <p className="text-xs text-slate">
              Projected as Language (General) on this Resume Profile and ATS Vector PDF.
            </p>
          </div>
          <Link
            href="/profile#language-proficiency"
            className="rounded-full border border-sky-deep/30 bg-sky-soft/60 px-3 py-1 text-xs font-semibold text-sky-deep transition-colors hover:bg-sky-deep hover:text-white"
          >
            Edit CEFR levels in Profile →
          </Link>
        </div>

        <div className="mt-3">
          {projectedLanguages.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {projectedLanguages.map((lang) => (
                <span
                  key={lang.language}
                  className="inline-flex items-center rounded-full border border-sky-deep/20 bg-sky-soft/60 px-2.5 py-1 text-xs font-medium text-ink"
                >
                  {formatResumeLanguageLine(lang)}
                </span>
              ))}
            </div>
          ) : (
            <p className="text-xs text-slate">
              No languages configured yet. Add languages with CEFR Reading, Speaking, Writing, and General levels in your Candidate Profile.
            </p>
          )}
        </div>
      </section>
    </div>
  );
});

function ChevronIcon({ rotated }: { rotated: boolean }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      className={`h-4 w-4 shrink-0 text-slate transition-transform duration-150 ${
        rotated ? "rotate-180" : ""
      }`}
    >
      <path
        d="M4 6l4 4 4-4"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
