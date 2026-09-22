import { NextRequest, NextResponse } from "next/server";

// TODO: replace with a real parsing pass through the LLM orchestration
// service (architecture doc §1.5) that extracts structured fields from
// an uploaded PDF/DOCX. This returns fixed, representative fields so the
// onboarding flow's UX can be built and reviewed independently of that
// service existing yet — the uploaded file's actual content is never
// read here.
export async function POST(request: NextRequest) {
  const formData = await request.formData();
  const file = formData.get("resume");

  if (!file) {
    return NextResponse.json({ error: "No resume file provided" }, { status: 400 });
  }

  return NextResponse.json({
    fullName: "Jordan Alvarez",
    email: "jordan.alvarez@example.com",
    phone: "+1 (555) 019-2231",
    location: "Austin, TX",
  });
}
