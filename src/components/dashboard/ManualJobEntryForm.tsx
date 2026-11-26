"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FIELD, LABEL } from "@/lib/field-styles";

export function ManualJobEntryForm() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    const data = new FormData(event.currentTarget);
    try {
      const res = await fetch("/api/jobs/manual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: data.get("title"),
          company: data.get("company"),
          url: data.get("url"),
          location: data.get("location"),
          description: data.get("description"),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        job?: { id: string };
      };
      if (!res.ok || !body.job) {
        setError(body.error ?? "Could not save this job.");
        return;
      }
      router.push("/dashboard");
      router.refresh();
    } catch {
      setError("Could not save this job.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="max-w-2xl space-y-5">
      <div>
        <label className={LABEL} htmlFor="mj-title">Job title</label>
        <input id="mj-title" name="title" required maxLength={200} className={FIELD} />
      </div>
      <div>
        <label className={LABEL} htmlFor="mj-company">Company</label>
        <input id="mj-company" name="company" required maxLength={150} className={FIELD} />
      </div>
      <div>
        <label className={LABEL} htmlFor="mj-url">Job link</label>
        <input id="mj-url" name="url" type="url" required className={FIELD} placeholder="https://" />
      </div>
      <div>
        <label className={LABEL} htmlFor="mj-location">Location (optional)</label>
        <input id="mj-location" name="location" maxLength={150} className={FIELD} placeholder="Mexico City, Mexico" />
      </div>
      <div>
        <label className={LABEL} htmlFor="mj-description">Job description</label>
        <textarea id="mj-description" name="description" required rows={12} className={FIELD} />
      </div>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <div className="flex items-center gap-4">
        <button
          type="submit"
          disabled={submitting}
          className="rounded-full bg-ink px-6 py-3 text-sm font-medium text-white disabled:opacity-60"
        >
          {submitting ? "Saving..." : "Add job"}
        </button>
        <Link href="/dashboard" className="text-sm text-slate underline">Cancel</Link>
      </div>
    </form>
  );
}
