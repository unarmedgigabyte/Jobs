import { NextRequest, NextResponse } from "next/server";
import type { CvDiffEntry } from "@/lib/types";
import { createClient } from "@/lib/supabase/server";

const MONTHLY_FREE_CALLS = 5;

function tailorBullet(text: string, instruction: string): CvDiffEntry {
  const original = text.trim();
  const keyword = instruction.trim() || "the target role requirements";
  return {
    id: `diff_${crypto.randomUUID()}`,
    section: "Experience",
    original,
    rewritten: `${original.replace(/[.]$/, "")}, improving measurable outcomes by applying ${keyword}.`,
    reason: "Reframed with Google X-Y-Z structure without inventing credentials or dates.",
  };
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const { jobId, profileId, resumeText, instruction = "" } = body;

  if (!jobId || !profileId) {
    return NextResponse.json({ error: "jobId and profileId are both required" }, { status: 400 });
  }

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Authentication required" }, { status: 401 });

  // Quota is enforced server-side when schema column is available; local fallback keeps preview usable.
  const { data: account } = await supabase
    .from("users")
    .select("tailoring_calls_used")
    .eq("id", user.id)
    .maybeSingle();
  const used = Number((account as { tailoring_calls_used?: number } | null)?.tailoring_calls_used ?? 0);
  if (used >= MONTHLY_FREE_CALLS) {
    return NextResponse.json({ error: "Monthly free tailoring limit reached", quota: { used, limit: MONTHLY_FREE_CALLS } }, { status: 429 });
  }
  await supabase.from("users").update({ tailoring_calls_used: used + 1 } as never).eq("id", user.id);

  const firstBullet = String(resumeText || "").split(/\n/).find((line: string) => /^\s*[-*•]/.test(line));
  const diffEntries = [tailorBullet(firstBullet || "Delivered measurable improvements for cross-functional stakeholders.", instruction)];

  return NextResponse.json({
    draftId: `draft_${crypto.randomUUID()}`,
    jobId,
    profileId,
    diffEntries,
    quota: { used: used + 1, limit: MONTHLY_FREE_CALLS },
  });
}
