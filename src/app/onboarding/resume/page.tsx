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
  city?: string;
  region?: string;
  country?: string;
  summary: string;
  skills: string[];
  workHistory: string[];
  education: string[];
};

export default function ResumeStepPage() {
  const [fileName, setFileName] = useState<string | null>(null);
  const [parsing, setParsing] = useState(false);
  const [parseSuccess, setParseSuccess] = useState(false);
  const [fields, setFields] = useState<ParsedFields>({
    fullName: "",
    email: "",
    phone: "",
    location: "",
    city: "",
    region: "",
    country: "",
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
    setParseSuccess(false);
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
        city: data.city ?? "",
        region: data.region ?? "",
        country: data.country ?? "",
        summary: data.summary ?? "",
        skills: Array.isArray(data.skills) ? data.skills : [],
        workHistory: Array.isArray(data.workHistory) ? data.workHistory : [],
        education: Array.isArray(data.education) ? data.education : [],
      });
      setParseSuccess(true);
    } catch (err) {
      console.error("Resume parse failed:", err);
    } finally {
      setParsing(false);
    }
  }

  return (
    <OnboardingShell
      step={1}
      title="Start with your resume"
      description="Upload your CV to automatically extract your skills, experience, and contact details."
    >
      <form action={saveResumeStep} className="space-y-5">
        {/* Hidden inputs to pass extracted full name, phone and location to the next step */}
        <input type="hidden" name="fullName" value={fields.fullName} />
        <input type="hidden" name="phone" value={fields.phone} />
        <input type="hidden" name="city" value={fields.city} />
        <input type="hidden" name="region" value={fields.region} />
        <input type="hidden" name="country" value={fields.country} />

        <div>
          <label className={LABEL}>Resume (PDF or Word)</label>
          <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-ink/15 bg-white/40 px-6 py-10 text-center transition-all hover:border-sky-deep hover:bg-white/80">
            <span className="text-3xl">📄</span>
            <span className="text-sm font-semibold text-ink">
              {fileName ?? "Click to upload your resume (PDF or DOCX)"}
            </span>
            <span className="text-xs text-slate">
              {parsing
                ? "Reading and extracting your CV details…"
                : "Up to 10MB • Auto-extracts skills, summary, and experience"}
            </span>
            <input type="file" accept=".pdf,.doc,.docx" className="hidden" onChange={handleFile} />
          </label>
        </div>

        {parseSuccess && (
          <div className="flex items-center gap-2 rounded-xl bg-emerald-50 px-4 py-3 text-xs text-emerald-800 border border-emerald-200">
            <span>✓</span>
            <span>Resume successfully parsed! Contact and location details will be ready for you on the next step.</span>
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
            placeholder="e.g. Mexico City, Mexico"
            className={FIELD}
          />
        </div>

        {(Boolean(fields.summary) ||
          fields.skills.length > 0 ||
          fields.workHistory.length > 0 ||
          fields.education.length > 0) && (
          <div className="space-y-3 rounded-2xl border border-line bg-surface p-5 text-sm text-ink">
            <h3 className="font-semibold text-ink">Extracted Resume Content</h3>
            {fields.summary && (
              <div>
                <label className={LABEL}>Professional summary</label>
                <textarea
                  name="summary"
                  value={fields.summary}
                  onChange={(e) => setFields({ ...fields, summary: e.target.value })}
                  className={`${FIELD} min-h-20`}
                />
              </div>
            )}
            <div>
              <label className={LABEL}>Skills</label>
              <textarea
                name="skills"
                value={fields.skills.join(", ")}
                onChange={(e) =>
                  setFields({
                    ...fields,
                    skills: e.target.value.split(",").map((s) => s.trim()).filter(Boolean),
                  })
                }
                className={`${FIELD} min-h-16`}
              />
            </div>
            {fields.workHistory.length > 0 && (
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
            )}
            {fields.education.length > 0 && (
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
            )}
          </div>
        )}

        <button type="submit" className={CTA_FULL}>
          Continue to contact details
        </button>
      </form>
    </OnboardingShell>
  );
}
