"use client";

import { useState, type ChangeEvent } from "react";
import { OnboardingShell } from "@/components/onboarding/OnboardingShell";
import { saveResumeStep } from "@/lib/onboarding-actions";
import { parseSkillsInput, type OnboardingDraft } from "@/lib/onboarding";
import { FIELD, LABEL } from "@/lib/field-styles";
import { CTA_FULL } from "@/lib/cta-styles";

const MAX_RESUME_FILE_BYTES = 10 * 1024 * 1024;

type ParsedFields = {
  fullName: string;
  email: string;
  phone: string;
  location: string;
  city?: string;
  region?: string;
  country?: string;
  summary: string;
  skills: string[];
  workHistory: string[];
  education: string[];
  rawText: string;
};

interface ResumeStepFormProps {
  initialDraft: OnboardingDraft;
  actionError?: string;
  nextParam?: string;
}

export function ResumeStepForm({
  initialDraft,
  actionError,
  nextParam,
}: ResumeStepFormProps) {
  const [fileName, setFileName] = useState<string | null>(
    initialDraft.resumeFileName ?? null
  );
  const [parsing, setParsing] = useState(false);
  const [parseSuccess, setParseSuccess] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [skillsInput, setSkillsInput] = useState<string>(
    (initialDraft.skills ?? []).join(", ")
  );
  const [hasExtractedSection, setHasExtractedSection] = useState<boolean>(
    Boolean(initialDraft.summary) ||
      (initialDraft.skills?.length ?? 0) > 0 ||
      (initialDraft.workHistory?.length ?? 0) > 0 ||
      (initialDraft.education?.length ?? 0) > 0
  );
  const [fields, setFields] = useState<ParsedFields>({
    fullName: initialDraft.fullName ?? "",
    email: initialDraft.email ?? "",
    phone: initialDraft.phone ?? "",
    location: initialDraft.location ?? "",
    city: initialDraft.city ?? "",
    region: initialDraft.region ?? "",
    country: initialDraft.country ?? "",
    summary: initialDraft.summary ?? "",
    skills: initialDraft.skills ?? [],
    workHistory: initialDraft.workHistory ?? [],
    education: initialDraft.education ?? [],
    rawText: initialDraft.rawText ?? "",
  });

  async function handleFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setParseSuccess(false);
    setParseError(null);

    if (file.size > MAX_RESUME_FILE_BYTES) {
      setParseError(
        "Resume file exceeds the 10 MB limit. Please upload a smaller .pdf or .docx file."
      );
      return;
    }

    setParsing(true);
    try {
      const body = new FormData();
      body.append("resume", file);
      const res = await fetch("/api/cv/parse", { method: "POST", body });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        setParseSuccess(false);
        setParseError(
          typeof data?.error === "string" && data.error.trim()
            ? data.error
            : `Failed to parse resume (HTTP ${res.status}). Please upload a valid .pdf or .docx file.`
        );
        return;
      }

      const parsedSkills = Array.isArray(data.skills) ? data.skills : [];
      setSkillsInput(parsedSkills.join(", "));
      setHasExtractedSection(
        Boolean(data.summary) ||
          parsedSkills.length > 0 ||
          (Array.isArray(data.workHistory) && data.workHistory.length > 0) ||
          (Array.isArray(data.education) && data.education.length > 0)
      );
      setFields({
        fullName: data.fullName ?? "",
        email: data.email ?? "",
        phone: data.phone ?? "",
        location: data.location ?? "",
        city: data.city ?? "",
        region: data.region ?? "",
        country: data.country ?? "",
        summary: data.summary ?? "",
        skills: parsedSkills,
        workHistory: Array.isArray(data.workHistory) ? data.workHistory : [],
        education: Array.isArray(data.education) ? data.education : [],
        rawText: typeof data.rawText === "string" ? data.rawText : "",
      });
      setParseSuccess(true);
    } catch (err) {
      console.error("Resume parse failed:", err);
      setParseSuccess(false);
      setParseError("Network error while parsing your resume. Please try again.");
    } finally {
      setParsing(false);
    }
  }

  return (
    <OnboardingShell
      step={1}
      title="Start with your resume"
      description="Upload your .pdf or .docx resume to extract your skills, experience, and contact details for free before configuring any BYOK Key."
    >
      <form action={saveResumeStep} className="space-y-5">
        {(nextParam || initialDraft.next) && (
          <input type="hidden" name="next" value={nextParam || initialDraft.next || ""} />
        )}
        <input type="hidden" name="fullName" value={fields.fullName} />
        <input type="hidden" name="phone" value={fields.phone} />
        <input type="hidden" name="city" value={fields.city} />
        <input type="hidden" name="region" value={fields.region} />
        <input type="hidden" name="country" value={fields.country} />
        <input type="hidden" name="rawText" value={fields.rawText} />
        <input type="hidden" name="resumeFileName" value={fileName ?? ""} />

        {actionError && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800"
          >
            {actionError}
          </div>
        )}

        <div>
          <label className={LABEL}>Resume (PDF or DOCX)</label>
          <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-ink/15 bg-white/40 px-6 py-10 text-center transition-all hover:border-sky-deep hover:bg-white/80">
            <span className="text-3xl">📄</span>
            <span className="text-sm font-semibold text-ink">
              {fileName ?? "Click to upload your resume (.pdf or .docx)"}
            </span>
            <span className="text-xs text-slate">
              {parsing
                ? "Reading and extracting your CV details…"
                : "Up to 10 MB • Auto-extracts skills, summary, and experience"}
            </span>
            <input type="file" accept=".pdf,.docx" className="hidden" onChange={handleFile} />
          </label>
        </div>

        {parseError && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800"
          >
            <span aria-hidden="true">✕</span>
            <span>{parseError}</span>
          </div>
        )}

        {parseSuccess && !parseError && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800">
            <span aria-hidden="true">✓</span>
            <span>
              Resume parsed! Review and edit any extracted details below before continuing.
            </span>
          </div>
        )}

        <div>
          <label className={LABEL}>Email</label>
          <input
            name="email"
            type="email"
            value={fields.email}
            onChange={(e) => setFields({ ...fields, email: e.target.value })}
            placeholder="you@example.com"
            className={FIELD}
          />
        </div>

        <div>
          <label className={LABEL}>Current location</label>
          <input
            name="location"
            value={fields.location}
            onChange={(e) => setFields({ ...fields, location: e.target.value })}
            placeholder="e.g. Querétaro, Mexico"
            className={FIELD}
          />
        </div>

        {(hasExtractedSection ||
          Boolean(fields.summary) ||
          Boolean(skillsInput.trim()) ||
          fields.workHistory.length > 0 ||
          fields.education.length > 0) && (
          <div className="space-y-3 rounded-2xl border border-line bg-surface p-5 text-sm text-ink">
            <h3 className="font-semibold text-ink">Extracted Resume Content</h3>
            <div>
              <label className={LABEL}>Professional summary</label>
              <textarea
                name="summary"
                value={fields.summary}
                onChange={(e) => setFields({ ...fields, summary: e.target.value })}
                className={`${FIELD} min-h-20`}
              />
            </div>
            <div>
              <label className={LABEL}>Skills (comma-separated)</label>
              <textarea
                name="skills"
                value={skillsInput}
                onChange={(e) => setSkillsInput(e.target.value)}
                placeholder="e.g. SQL, Power BI, Python, C++, Node.js"
                className={`${FIELD} min-h-16`}
              />
              {parseSkillsInput(skillsInput).length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {parseSkillsInput(skillsInput).map((skill) => (
                    <span
                      key={skill}
                      className="rounded-full bg-sky-soft/70 px-2.5 py-0.5 text-2xs font-medium text-sky-deep"
                    >
                      {skill}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <div>
              <label className={LABEL}>Work history</label>
              <textarea
                name="workHistory"
                value={fields.workHistory.join("\n")}
                onChange={(e) =>
                  setFields({ ...fields, workHistory: e.target.value.split("\n") })
                }
                className={`${FIELD} min-h-24`}
              />
            </div>
            <div>
              <label className={LABEL}>Education</label>
              <textarea
                name="education"
                value={fields.education.join("\n")}
                onChange={(e) =>
                  setFields({ ...fields, education: e.target.value.split("\n") })
                }
                className={`${FIELD} min-h-16`}
              />
            </div>
          </div>
        )}

        <button type="submit" disabled={parsing} className={CTA_FULL}>
          {parsing ? "Parsing resume…" : "Continue to contact details"}
        </button>
      </form>
    </OnboardingShell>
  );
}
