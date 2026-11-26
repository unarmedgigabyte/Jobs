import Link from "next/link";
import { WindLines } from "./WindLines";

export function CvPanel({ fullName, skills }: { fullName: string | null; skills: string[] }) {
  const hasCv = fullName !== null;

  return (
    <div className="flex h-full flex-col">
      <h2 className="font-display text-lg text-ink">Your CV</h2>

      <div className="mt-4 rounded-2xl bg-white p-5 shadow-md shadow-ink/5">
        <WindLines className="mb-3 h-6 w-full text-sky" />
        {hasCv ? (
          <>
            <p className="font-display text-base text-ink">{fullName}</p>
            {skills.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {skills.map((skill) => (
                  <span key={skill} className="rounded-full bg-sky-soft px-2 py-0.5 text-xs text-sky-deep">
                    {skill}
                  </span>
                ))}
              </div>
            )}
          </>
        ) : (
          <>
            <p className="font-display text-base text-ink">No CV yet</p>
            <Link href="/onboarding/resume" className="mt-3 inline-block rounded-full border border-sky-deep px-4 py-2 text-sm font-medium text-sky-deep transition-colors hover:bg-sky-soft">
              Add your CV
            </Link>
          </>
        )}
      </div>

      <div className="mt-4 rounded-2xl bg-white p-5 shadow-md shadow-ink/5">
        <h3 className="text-xs font-medium uppercase tracking-wide text-slate">Potential changes</h3>
        <p className="mt-2 text-sm text-slate">Once you've uploaded a CV, suggested edits for the role you're viewing will show up here.</p>
      </div>

      <div className="mt-4 rounded-2xl bg-white p-5 shadow-md shadow-ink/5">
        <h3 className="text-xs font-medium uppercase tracking-wide text-slate">Keywords to add</h3>
        <p className="mt-2 text-sm text-slate">Terms from the job description that aren&apos;t on your CV yet will be listed here.</p>
      </div>
    </div>
  );
}