import { NextRequest, NextResponse } from "next/server";
import type { CvDiffEntry } from "@/lib/types";

// TODO: this proxies to the Python LLM-orchestration service (architecture
// doc, §1.5) once it exists. Keeping this route thin now so the frontend
// contract is stable while that service is built independently, and so the
// factuality-guardrail behavior (rewrites only draw from the user's fact
// store, never invent credentials) is enforced server-side, not in the UI.
export async function POST(request: NextRequest) {
  const { jobId, profileId } = await request.json();

  if (!jobId || !profileId) {
    return NextResponse.json(
      { error: "jobId and profileId are both required" },
      { status: 400 }
    );
  }

  const diffEntries: CvDiffEntry[] = [
    {
      id: "diff_1",
      section: "Summary",
      original: "Managed cross-functional projects and reporting workflows.",
      rewritten:
        "Led cross-functional initiatives that streamlined reporting workflows, cutting manual review time by 30%.",
      reason: "Mirrors the JD's emphasis on process ownership and quantifiable impact.",
    },
  ];

  return NextResponse.json({
    draftId: `draft_${Date.now()}`,
    jobId,
    profileId,
    diffEntries,
  });
}
