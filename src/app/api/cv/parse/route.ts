import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { prisma } from "@/lib/db";
import { extractTextFromFile, parseCvTextWithHeuristics } from "@/lib/cv-parser";

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const file = formData.get("resume") as File | null;
    if (!file) return NextResponse.json({ error: "No resume file provided" }, { status: 400 });

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    // Extract text from uploaded PDF or document
    const rawText = await extractTextFromFile(buffer, file.name);
    const parsed = parseCvTextWithHeuristics(rawText);

    // If user is authenticated, store resume file in Supabase storage and DB
    if (user) {
      try {
        const path = `${user.id}/${Date.now()}-${file.name.replace(/[^a-zA-Z0-9.-]/g, "_")}`;
        await supabase.storage.from("resumes").upload(path, file, {
          contentType: file.type || "application/pdf",
          upsert: true,
        });

        // Ensure user exists in prisma
        await prisma.user.upsert({
          where: { id: user.id },
          update: { email: user.email ?? "" },
          create: { id: user.id, email: user.email ?? "" },
        });

        await prisma.resume.create({
          data: {
            userId: user.id,
            fileUrl: path,
            parsedSkills: parsed.skills,
          },
        });
      } catch (storageErr) {
        console.warn("Storage upload warning (will still return parsed CV):", storageErr);
      }
    }

    return NextResponse.json(parsed);
  } catch (error: any) {
    console.error("CV parse error:", error);
    return NextResponse.json(
      { error: error?.message || "Failed to parse resume" },
      { status: 500 }
    );
  }
}
