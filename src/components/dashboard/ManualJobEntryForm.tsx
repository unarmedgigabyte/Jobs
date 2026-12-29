"use client";

import { useState, type ClipboardEvent, type FormEvent } from "react";
import Link from "next/link";
import { FIELD, LABEL } from "@/lib/field-styles";
import type { JobPosting } from "@/lib/types";

export interface ManualJobEntryFormProps {
  mode?: "modal" | "page";
  onSuccess?: (job: JobPosting, meta: { duplicate: boolean }) => void;
  onCancel?: () => void;
}

type CaptureNotice = {
  tone: "warning" | "info";
  title?: string;
  text: string;
};

export function ManualJobEntryForm({
  mode = "page",
  onSuccess,
  onCancel,
}: ManualJobEntryFormProps) {
  const [url, setUrl] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<CaptureNotice | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function captureUrl(targetUrl: string) {
    const trimmed = targetUrl.trim();
    if (!trimmed) {
      setError("A valid http(s) Job Posting URL is required.");
      return;
    }

    setError(null);
    setNotice(null);
    setSubmitting(true);

    try {
      const res = await fetch("/api/jobs/manual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: trimmed }),
      });

      const body = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        status?: string;
        blocked?: boolean;
        message?: string;
        error?: string;
        duplicate?: boolean;
        job?: JobPosting;
      };

      if (res.ok && body.job) {
        if (onSuccess) {
          onSuccess(body.job, { duplicate: Boolean(body.duplicate) });
          return;
        }
        window.location.assign("/dashboard");
        return;
      }

      if (body.status === "blocked" || body.blocked) {
        setNotice({
          tone: "warning",
          title: "Capture with the FlowFRU Browser Extension",
          text:
            body.message ??
            "This site requires sign-in or blocks automated capture. Open the job in your browser and click the FlowFRU Browser Extension to capture this External Job in one click.",
        });
        return;
      }

      setError(
        body.error ??
          body.message ??
          "Could not auto-extract details from this Job Posting URL."
      );
    } catch {
      setError("Network error while capturing this External Job.");
    } finally {
      setSubmitting(false);
    }
  }

  function handleUrlPaste(event: ClipboardEvent<HTMLInputElement>) {
    const pasted = event.clipboardData.getData("text").trim();
    if (!pasted || submitting) return;
    if (/^https?:\/\//i.test(pasted)) {
      setUrl(pasted);
      event.preventDefault();
      void captureUrl(pasted);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await captureUrl(url);
  }

  function handleExtensionScanHandoff() {
    const trimmed = url.trim();
    if (!trimmed || typeof window === "undefined") return;
    const requestId = `ext_scan_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    let acknowledged = false;

    const onAck = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as { type?: string; requestId?: string; handled?: boolean } | null;
      if (
        data &&
        data.type === "FLOWFRU_EXTENSION_SCAN_EXTERNAL_JOB_ACK" &&
        data.requestId === requestId &&
        data.handled
      ) {
        acknowledged = true;
        window.removeEventListener("message", onAck);
      }
    };
    window.addEventListener("message", onAck);

    const payload = {
      type: "FLOWFRU_EXTENSION_SCAN_EXTERNAL_JOB",
      requestId,
      url: trimmed,
    };
    window.postMessage(payload, window.location.origin);
    window.dispatchEvent(
      new CustomEvent("flowfru:extension-scan-external-job", { detail: payload })
    );

    window.setTimeout(() => {
      window.removeEventListener("message", onAck);
      if (!acknowledged) {
        window.open(trimmed, "_blank", "noopener,noreferrer");
      }
    }, 400);
  }

  const isModal = mode === "modal";

  return (
    <form
      onSubmit={handleSubmit}
      className={isModal ? "space-y-4" : "max-w-2xl space-y-5"}
    >
      <div className="rounded-xl border border-sky-deep/20 bg-sky-soft/30 p-4">
        <label className={LABEL} htmlFor="mj-url">
          Job Posting URL
        </label>
        <input
          id="mj-url"
          name="url"
          type="url"
          required
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onPaste={handleUrlPaste}
          className={FIELD}
          placeholder="https://boards.greenhouse.io/company/jobs/12345"
        />
        <p className="mt-2 text-xs leading-relaxed text-slate">
          Paste a public or ATS Job Posting link (Greenhouse, Lever, Ashby, Workable,
          SmartRecruiters, Workday, or employer career page) to auto-extract and save it privately
          to your External Jobs in one step.
        </p>

        {notice && (
          <div
            role="status"
            data-testid="external-job-extension-prompt"
            className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs leading-relaxed text-amber-950"
          >
            {notice.title && (
              <p className="font-semibold text-amber-900">{notice.title}</p>
            )}
            <p className={notice.title ? "mt-1" : ""}>{notice.text}</p>
            {url.trim() && (
              <button
                type="button"
                data-testid="external-job-extension-handoff"
                onClick={handleExtensionScanHandoff}
                className="mt-2.5 inline-flex items-center gap-1.5 rounded-full bg-amber-900 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-amber-800"
              >
                Open page &amp; scan with Extension
              </button>
            )}
          </div>
        )}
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
          disabled={submitting || !url.trim()}
          className="inline-flex items-center gap-2 rounded-full bg-ink px-6 py-2.5 text-sm font-medium text-white shadow-sm transition-opacity hover:opacity-95 disabled:opacity-60"
        >
          {submitting && (
            <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white border-t-transparent" />
          )}
          <span>{submitting ? "Capturing…" : "Add External Job"}</span>
        </button>
      </div>
    </form>
  );
}
