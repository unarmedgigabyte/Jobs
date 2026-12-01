"use client";

import { useState, type ClipboardEvent, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FIELD, LABEL } from "@/lib/field-styles";
import type { ExtractedJobData, ExtractedSourceKind } from "@/lib/job-url-extractor";
import type { JobPosting } from "@/lib/types";

export interface ManualJobEntryFormProps {
  mode?: "modal" | "page";
  onSuccess?: (job: JobPosting, meta: { duplicate: boolean }) => void;
  onCancel?: () => void;
}

type ExtractNotice = {
  tone: "success" | "warning" | "info";
  text: string;
};

const SOURCE_LABELS: Record<ExtractedSourceKind, string> = {
  greenhouse: "Greenhouse ATS API",
  lever: "Lever ATS API",
  ashby: "Ashby ATS API",
  workable: "Workable ATS API",
  smartrecruiters: "SmartRecruiters ATS API",
  workday: "Workday ATS API",
  jsonld: "Job Posting metadata (JSON-LD)",
  opengraph: "page metadata",
};

function isoToDateInputValue(iso?: string | null): string {
  if (!iso) return "";
  const match = iso.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : "";
}

export function ManualJobEntryForm({
  mode = "page",
  onSuccess,
  onCancel,
}: ManualJobEntryFormProps) {
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [company, setCompany] = useState("");
  const [location, setLocation] = useState("");
  const [postedDate, setPostedDate] = useState("");
  const [description, setDescription] = useState("");

  const [extracting, setExtracting] = useState(false);
  const [extractNotice, setExtractNotice] = useState<ExtractNotice | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function runUrlExtraction(targetUrl: string) {
    const trimmed = targetUrl.trim();
    if (!trimmed) {
      setExtractNotice({
        tone: "info",
        text: "Paste an HTTPS Job Posting link above to auto-extract details.",
      });
      return;
    }

    setExtracting(true);
    setError(null);
    setExtractNotice(null);

    try {
      const res = await fetch("/api/jobs/parse-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: trimmed }),
      });

      const body = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        status?: string;
        blocked?: boolean;
        url?: string;
        message?: string;
        error?: string;
        job?: ExtractedJobData;
      };

      if (body.success && body.status === "extracted" && body.job) {
        const extracted = body.job;
        setUrl(extracted.url || trimmed);
        if (extracted.title) setTitle(extracted.title);
        if (extracted.company) setCompany(extracted.company);
        if (extracted.location) setLocation(extracted.location);
        if (extracted.postedAt) setPostedDate(isoToDateInputValue(extracted.postedAt));
        if (extracted.description) setDescription(extracted.description);

        const sourceLabel = SOURCE_LABELS[extracted.sourceKind] ?? "Job Posting link";
        setExtractNotice({
          tone: "success",
          text: `Extracted from ${sourceLabel}. Review the fields below and save your Manual Job Entry.`,
        });
        return;
      }

      if (body.status === "blocked" || body.blocked) {
        if (body.url) setUrl(body.url);
        setExtractNotice({
          tone: "warning",
          text:
            body.message ??
            "This portal blocks automated fetching. Your link is pre-filled below—paste the job details to save this Manual Job Entry.",
        });
        return;
      }

      setExtractNotice({
        tone: "info",
        text:
          body.message ??
          body.error ??
          "Could not auto-extract details from this link. Your link is kept below for quick manual paste.",
      });
    } catch {
      setExtractNotice({
        tone: "info",
        text: "Network error while extracting this link. You can still paste the job details below.",
      });
    } finally {
      setExtracting(false);
    }
  }

  function handleUrlPaste(event: ClipboardEvent<HTMLInputElement>) {
    const pasted = event.clipboardData.getData("text").trim();
    if (!pasted) return;
    if (/^https?:\/\//i.test(pasted) && !title.trim() && !description.trim()) {
      setUrl(pasted);
      event.preventDefault();
      void runUrlExtraction(pasted);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const res = await fetch("/api/jobs/manual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          company,
          url,
          location,
          postedAt: postedDate ? `${postedDate}T00:00:00.000Z` : null,
          description,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        duplicate?: boolean;
        job?: JobPosting;
      };
      if (!res.ok || !body.job) {
        setError(body.error ?? "Could not save this Manual Job Entry.");
        return;
      }

      if (onSuccess) {
        onSuccess(body.job, { duplicate: Boolean(body.duplicate) });
        return;
      }

      router.push("/dashboard");
      router.refresh();
    } catch {
      setError("Could not save this Manual Job Entry.");
    } finally {
      setSubmitting(false);
    }
  }

  const isModal = mode === "modal";

  return (
    <form
      onSubmit={handleSubmit}
      className={isModal ? "space-y-4" : "max-w-2xl space-y-5"}
    >
      {/* URL Paste + Auto-Extract Bar */}
      <div className="rounded-xl border border-sky-deep/20 bg-sky-soft/30 p-3.5">
        <label className={LABEL} htmlFor="mj-url">
          Job Posting URL
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id="mj-url"
            name="url"
            type="url"
            required
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onPaste={handleUrlPaste}
            className={`${FIELD} flex-1`}
            placeholder="https://boards.greenhouse.io/company/jobs/12345"
          />
          <button
            type="button"
            disabled={extracting || !url.trim()}
            onClick={() => void runUrlExtraction(url)}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-sky-deep px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-sky disabled:cursor-not-allowed disabled:opacity-55"
          >
            {extracting && (
              <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white border-t-transparent" />
            )}
            <span>{extracting ? "Extracting…" : "Auto-extract"}</span>
          </button>
        </div>
        <p className="mt-1.5 text-[11px] leading-relaxed text-slate">
          Paste a Greenhouse, Lever, Ashby, Workable, SmartRecruiters, Workday, or public employer
          career link to fill fields automatically. Bot-blocked sites stay ready for manual paste.
        </p>

        {extractNotice && (
          <div
            role="status"
            className={`mt-2.5 rounded-lg border px-3 py-2 text-xs leading-relaxed ${
              extractNotice.tone === "success"
                ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                : extractNotice.tone === "warning"
                  ? "border-amber-200 bg-amber-50 text-amber-900"
                  : "border-sky-deep/20 bg-white text-slate"
            }`}
          >
            {extractNotice.text}
          </div>
        )}
      </div>

      {/* Editable Manual Job Entry Fields */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={LABEL} htmlFor="mj-title">
            Job title
          </label>
          <input
            id="mj-title"
            name="title"
            required
            maxLength={200}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className={FIELD}
            placeholder="Senior Data Analyst"
          />
        </div>
        <div>
          <label className={LABEL} htmlFor="mj-company">
            Company
          </label>
          <input
            id="mj-company"
            name="company"
            required
            maxLength={150}
            value={company}
            onChange={(e) => setCompany(e.target.value)}
            className={FIELD}
            placeholder="Clip"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={LABEL} htmlFor="mj-location">
            Location (optional)
          </label>
          <input
            id="mj-location"
            name="location"
            maxLength={150}
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            className={FIELD}
            placeholder="Mexico City, Mexico"
          />
        </div>
        <div>
          <label className={LABEL} htmlFor="mj-posted-date">
            Employer posted date (optional)
          </label>
          <input
            id="mj-posted-date"
            name="postedDate"
            type="date"
            value={postedDate}
            onChange={(e) => setPostedDate(e.target.value)}
            className={FIELD}
          />
        </div>
      </div>

      <div>
        <label className={LABEL} htmlFor="mj-description">
          Job description
        </label>
        <textarea
          id="mj-description"
          name="description"
          required
          rows={isModal ? 8 : 12}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          className={FIELD}
          placeholder="Paste or review the full Job Posting description, requirements, and skills..."
        />
      </div>

      {error && (
        <p role="alert" className="text-sm font-medium text-red-600">
          {error}
        </p>
      )}

      <div className="flex items-center justify-end gap-3 border-t border-line/70 pt-3">
        {onCancel ? (
          <button
            type="button"
            onClick={onCancel}
            className="rounded-full border border-line bg-white px-5 py-2.5 text-sm font-medium text-slate transition-colors hover:bg-surface-raised hover:text-ink"
          >
            Cancel
          </button>
        ) : (
          <Link
            href="/dashboard"
            className="rounded-full border border-line bg-white px-5 py-2.5 text-sm font-medium text-slate transition-colors hover:bg-surface-raised hover:text-ink"
          >
            Cancel
          </Link>
        )}
        <button
          type="submit"
          disabled={submitting || extracting}
          className="inline-flex items-center gap-2 rounded-full bg-ink px-6 py-2.5 text-sm font-medium text-white shadow-sm transition-opacity hover:opacity-95 disabled:opacity-60"
        >
          {submitting && (
            <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white border-t-transparent" />
          )}
          <span>{submitting ? "Saving…" : "Save Manual Job Entry"}</span>
        </button>
      </div>
    </form>
  );
}
