"use client";

import { useState, type ChangeEvent } from "react";
import { OnboardingShell } from "@/components/onboarding/OnboardingShell";
import { saveResumeStep } from "@/lib/onboarding-actions";
import { FIELD, LABEL } from "@/lib/field-styles";
import { CTA_FULL } from "@/lib/cta-styles";

type ParsedFields = {
  fullName: string;
  email: string;
  phone: string;
  location: string;
  summary: string;
  skills: string[];
  workHistory: string[];
  education: string[];
};

// Client component (not the usual pattern elsewhere in onboarding)
// because the resume upload needs to trigger a parse and populate the
// fields below it interactively, before the form is ever submitted.
// The Server Action (saveResumeStep) still does the actual saving —
// controlled inputs work fine as native form fields, since the browser
// reads their current DOM value at submit time either way.
export default function ResumeStepPage() {
  const [fileName, setFileName] = useState<string | null>(null);
  const [parsing, setParsing] = useState(false);
  const [fields, setFields] = useState<ParsedFields>({
    fullName: "",
    email: "",
    phone: "",
    location: "",
    summary: "",
    skills: [],
    workHistory: [],
    education: [],
  });

  async function handleFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setParsing(true);
    try {
      const body = new FormData();
      body.append("resume", file);
      const res = await fetch("/api/cv/parse", { method: "POST", body });
      const data = await res.json();
      setFields({
        fullName: data.fullName ?? "",
        email: data.email ?? "",
        phone: data.phone ?? "",
        location: data.location ?? "",
        summary: data.summary ?? "",
        skills: Array.isArray(data.skills) ? data.skills : [],
        workHistory: Array.isArray(data.workHistory) ? data.workHistory : [],
        education: Array.isArray(data.education) ? data.education : [],
      });
    } finally {
      setParsing(false);
    }
  }

  return (
    <OnboardingShell
      step={1}
      title="Start with your resume"
      description="We'll pull out the basics automatically — check them over before moving on."
    >
      <form action={saveResumeStep} className="space-y-5">
        <div>
          <label className={LABEL}>Resume (PDF or Word)</label>
          <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-ink/15 px-4 py-8 text-center transition-colors hover:border-sky-deep">
            <span className="text-sm font-medium text-ink">
              {fileName ?? "Click to upload your resume"}
            </span>
            <span className="text-xs text-slate">
              {parsing ? "Reading your resume…" : "PDF or DOCX, up to 10MB"}
            </span>
            <input type="file" accept=".pdf,.doc,.docx" className="hidden" onChange={handleFile} />
          </label>
        </div>

        <div>
          <label className={LABEL}>Full name</label>
          <input
            name="fullName"
            value={fields.fullName}
            onChange={(e) => setFields({ ...fields, fullName: e.target.value })}
            placeholder="Jordan Alvarez"
            className={FIELD}
          />
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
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
            <label className={LABEL}>Phone</label>
            <input
              name="phone"
              value={fields.phone}
              onChange={(e) => setFields({ ...fields, phone: e.target.value })}
              placeholder="+1 555 019 2231"
              className={FIELD}
            />
          </div>
        </div>
        <div>
          <label className={LABEL}>Current location</label>
          <input
            name="location"
            value={fields.location}
            onChange={(e) => setFields({ ...fields, location: e.target.value })}
            placeholder="Austin, TX"
            className={FIELD}
          />
        </div>

        {(Boolean(fields.summary) || fields.skills.length > 0 || fields.workHistory.length > 0 || fields.education.length > 0) && (
          <div className="space-y-3 rounded-xl border border-line bg-surface p-4 text-sm text-ink">
            <h3 className="font-semibold">Parsed resume preview</h3>
            <label className={LABEL}>Professional summary<textarea name="summary" value={fields.summary} onChange={(e) => setFields({ ...fields, summary: e.target.value })} className={`${FIELD} min-h-20`} /></label>
            <label className={LABEL}>Skills<textarea name="skills" value={fields.skills.join(", ")} onChange={(e) => setFields({ ...fields, skills: e.target.value.split(",").map((s) => s.trim()).filter(Boolean) })} className={`${FIELD} min-h-16`} /></label>
            <label className={LABEL}>Work history<textarea name="workHistory" value={fields.workHistory.join("\\n")} onChange={(e) => setFields({ ...fields, workHistory: e.target.value.split("\\n") })} className={`${FIELD} min-h-24`} /></label>
            <label className={LABEL}>Education<textarea name="education" value={fields.education.join("\\n")} onChange={(e) => setFields({ ...fields, education: e.target.value.split("\\n") })} className={`${FIELD} min-h-16`} /></label>
          </div>
        )}

        <button type="submit" className={CTA_FULL}>
          Continue
        </button>
      </form>
    </OnboardingShell>
  );
}
