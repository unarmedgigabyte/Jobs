import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Privacy Policy — FlowFRU",
  description:
    "How FlowFRU encrypts credentials, isolates Voluntary EEO Responses, protects your Candidate Profile, and gives you full data ownership.",
};

const POLICY_SECTIONS = [
  {
    id: "data-collected",
    title: "1. Information You Store in FlowFRU",
    paragraphs: [
      "FlowFRU stores only the information you explicitly provide to discover roles, compute Match Scores, tailor resumes, and power Application Autofill. This includes your account email and authentication provider metadata, your Candidate Profile (contact details, Citizenship, Apply Scope, Language Proficiency, and company-scoped Screening Defaults), your Resume Profiles (and uploaded original PDF or DOCX files), your verified Career Memory, your saved External Jobs, and your application tracking states.",
      "You can browse the public Job Posting feed in Guest Preview without creating an account.",
    ],
  },
  {
    id: "encryption",
    title: "2. Server-Side Encryption (AES-256-GCM)",
    paragraphs: [
      "Sensitive credentials and personal details—including AI Connection API keys, street address, phone number, and Voluntary EEO Responses—are encrypted on the server with AES-256-GCM before being written to the database.",
      "Plaintext AI Connection API keys are never returned to browser code, never stored in browser localStorage, and are decrypted only on the server for the duration of an authorized AI request.",
    ],
  },
  {
    id: "eeo-isolation",
    title: "3. Zero-Cache Isolated Voluntary EEO Responses",
    paragraphs: [
      "Voluntary EEO Responses (gender, race or ethnicity, veteran status, and disability status) are strictly optional and stored encrypted in an isolated database table separate from your Candidate Profile.",
      "The Browser Extension never caches Voluntary EEO Responses on disk or in browser session storage. EEO data is requested over an authenticated no-store endpoint only when you explicitly opt in during an active Application Autofill session, and can be permanently erased at any time from Settings or Candidate Profile.",
    ],
  },
  {
    id: "extension-autofill",
    title: "4. Browser Extension & Application Autofill Safeguards",
    paragraphs: [
      "When you pair the FlowFRU Browser Extension, extension access tokens are stored server-side only as SHA-256 hashes (never plaintext) and can be revoked immediately from Settings.",
      "During Application Autofill, FlowFRU keeps volatile profile data only in short-lived browser session memory, respects your manual form edits, and never automatically clicks final employer ATS Submit buttons. When using external Web AI tabs, FlowFRU never runs automated message-sending loops or background chat scraping—any capture happens only on your explicit click.",
    ],
  },
  {
    id: "ai-processing",
    title: "5. AI Connections & Web AI Workflows",
    paragraphs: [
      "When you configure an AI Connection with your own API key, FlowFRU sends only the context needed for your requested Tailoring Session, Career Interview, or open-ended application draft directly to your chosen AI provider.",
      "When you choose zero-API Web AI prompts, you review and control every prompt and response yourself before importing verified Career Memory or tailored Resume Profile updates back into FlowFRU.",
    ],
  },
  {
    id: "ownership-erasure",
    title: "6. Data Ownership, Export & Permanent Erasure",
    paragraphs: [
      "Your career data belongs to you. At any time from Settings, you can download a complete JSON archive via Export My Data, clear Voluntary EEO Responses without affecting your Candidate Profile, revoke Browser Extension access, or permanently delete your account—which purges your authentication account, all database tables, and stored resume files.",
    ],
  },
  {
    id: "contact",
    title: "7. Contact & Privacy Questions",
    paragraphs: [
      "If you have questions about this Privacy Policy, data encryption, or account deletion, contact us at hello@4u.app.",
    ],
  },
] as const;

export default function PrivacyPage() {
  return (
    <div className="min-h-screen bg-gradient-to-b from-[#EAF6FF] to-white text-ink">
      <header className="border-b border-ink/10 bg-white/60 backdrop-blur-sm">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-6 py-4 md:px-10">
          <Link
            href="/"
            className="font-display text-2xl font-bold tracking-tight text-ink"
          >
            FlowFRU
          </Link>
          <nav
            aria-label="Privacy page navigation"
            className="flex items-center gap-3 text-sm"
          >
            <Link
              href="/dashboard"
              className="rounded-full px-3.5 py-1.5 font-medium text-slate transition-colors hover:bg-white hover:text-ink"
            >
              Job feed
            </Link>
            <Link
              href="/settings"
              className="rounded-full border border-line bg-white px-4 py-1.5 font-semibold text-ink transition-colors hover:border-sky-deep/30 hover:bg-surface-raised"
            >
              Settings
            </Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-6 py-10 md:px-10 md:py-14">
        <article className="rounded-3xl border border-line bg-white p-6 shadow-md shadow-ink/5 sm:p-10">
          <header className="border-b border-line pb-6">
            <h1 className="font-display text-3xl font-semibold tracking-tight text-ink md:text-4xl">
              Privacy Policy
            </h1>
            <p className="mt-2 text-sm text-slate">
              How FlowFRU protects your Candidate Profile, encrypts sensitive
              credentials, isolates Voluntary EEO Responses, and keeps you in
              control of your data.
            </p>
          </header>

          <div className="mt-8 space-y-8">
            {POLICY_SECTIONS.map((section) => (
              <section key={section.id} id={section.id} className="space-y-2.5">
                <h2 className="text-base font-semibold text-ink">
                  {section.title}
                </h2>
                {section.paragraphs.map((paragraph, idx) => (
                  <p
                    key={idx}
                    className="text-sm leading-relaxed text-slate"
                  >
                    {paragraph}
                  </p>
                ))}
              </section>
            ))}
          </div>

          <footer className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-6 text-xs text-slate">
            <span>
              Questions? Reach us at{" "}
              <a
                href="mailto:hello@4u.app"
                className="font-medium text-sky-deep underline underline-offset-4 hover:text-ink"
              >
                hello@4u.app
              </a>
            </span>
            <Link
              href="/settings"
              className="font-semibold text-sky-deep hover:underline"
            >
              Manage Privacy &amp; Data in Settings →
            </Link>
          </footer>
        </article>
      </main>
    </div>
  );
}
