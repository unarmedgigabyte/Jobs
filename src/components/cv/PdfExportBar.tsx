"use client";

import { useState } from "react";
import type { ResumeProfile } from "@/lib/types";
import { formatPdfFilename, generateAtsVectorPdf } from "@/lib/pdf/vector-pdf";

export function PdfExportBar({ profile, company, jobTitle }: { profile: ResumeProfile; company?: string; jobTitle?: string }) {
  const [template, setTemplate] = useState<"name-company-role" | "name-role" | "name-resume" | "custom">("name-company-role");
  const [filename, setFilename] = useState("");

  const resolvedRole = jobTitle || profile.targetRole;
  const resolvedFileName = formatPdfFilename({
    candidateName: profile.name,
    company,
    jobTitle: resolvedRole,
    templateFormat: template,
    fileName: filename,
  });

  function download() {
    const doc = generateAtsVectorPdf(profile.content, {
      candidateName: profile.name,
      company,
      jobTitle: resolvedRole,
    });
    doc.save(resolvedFileName);
  }

  return (
    <div className="no-print flex flex-wrap items-center gap-2 rounded-xl border border-line bg-white p-3">
      <label className="text-xs font-semibold text-slate" htmlFor="pdf-template">ATS Vector PDF</label>
      <select id="pdf-template" value={template} onChange={(event) => setTemplate(event.target.value as typeof template)} className="rounded-lg border border-line px-2 py-1.5 text-xs text-ink">
        <option value="name-company-role">Name - Company - Role</option>
        <option value="name-role">Name - Role - Resume</option>
        <option value="name-resume">Name - Resume</option>
        <option value="custom">Custom</option>
      </select>
      {template === "custom" && (
        <input
          aria-label="Custom PDF filename"
          value={filename}
          onChange={(event) => setFilename(event.target.value)}
          placeholder={`${profile.name} - Resume.pdf`}
          className="rounded-lg border border-line px-2 py-1.5 text-xs text-ink"
        />
      )}
      <span className="max-w-xs truncate text-xs text-slate" title={resolvedFileName}>
        {resolvedFileName}
      </span>
      <button type="button" onClick={download} className="rounded-lg bg-sky-deep px-3 py-1.5 text-xs font-semibold text-white">Download PDF</button>
    </div>
  );
}
