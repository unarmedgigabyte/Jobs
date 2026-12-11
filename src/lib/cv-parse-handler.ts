import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  MAX_RESUME_FILE_BYTES,
  ResumeExtractionError,
  UnsupportedResumeFormatError,
  extractTextFromFile,
  getResumeExtension,
  parseCvTextWithHeuristics,
} from "@/lib/cv-parser";
import { extractPdfStyleProfile } from "@/lib/pdf/style-dna";
import { extractDocxStyleProfile } from "@/lib/pdf/docx-patcher";

export interface CvParseAuthClient {
  auth: {
    getUser: () => Promise<{
      data: { user: { id: string; email?: string | null } | null };
      error: unknown;
    }>;
  };
}

export interface CvParseHandlerDeps {
  supabase?: CvParseAuthClient;
}

export async function parseResumeUploadRequest(
  request: Request,
  deps: CvParseHandlerDeps = {}
): Promise<NextResponse> {
  try {
    const supabase = deps.supabase ?? (await createClient());
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json(
        { error: "Authentication required to upload and parse a resume." },
        { status: 401 }
      );
    }

    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return NextResponse.json(
        { error: "Invalid multipart form data." },
        { status: 400 }
      );
    }

    const entry = formData.get("resume");
    if (!(entry instanceof File)) {
      return NextResponse.json(
        { error: "No resume file provided." },
        { status: 400 }
      );
    }

    if (entry.size === 0) {
      return NextResponse.json(
        { error: "Uploaded resume file is empty." },
        { status: 400 }
      );
    }

    if (entry.size > MAX_RESUME_FILE_BYTES) {
      return NextResponse.json(
        { error: "Resume file exceeds the 10 MB size limit." },
        { status: 413 }
      );
    }

    const ext = getResumeExtension(entry.name);
    if (ext !== "pdf" && ext !== "docx") {
      return NextResponse.json(
        { error: "Unsupported file format. Please upload a .pdf or .docx resume." },
        { status: 400 }
      );
    }

    const arrayBuffer = await entry.arrayBuffer();
    if (arrayBuffer.byteLength > MAX_RESUME_FILE_BYTES) {
      return NextResponse.json(
        { error: "Resume file exceeds the 10 MB size limit." },
        { status: 413 }
      );
    }

    const buffer = Buffer.from(arrayBuffer);
    // Extract text and visual style DNA in memory; original binary is persisted separately via /api/resumes/[id]/original.
    const rawText = await extractTextFromFile(buffer, entry.name);
    const parsed = parseCvTextWithHeuristics(rawText);
    const styleProfile =
      ext === "pdf"
        ? extractPdfStyleProfile(buffer)
        : ext === "docx"
          ? extractDocxStyleProfile(buffer)
          : undefined;

    return NextResponse.json(
      styleProfile ? { ...parsed, styleProfile } : parsed,
      { status: 200 }
    );
  } catch (error) {
    if (error instanceof UnsupportedResumeFormatError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (error instanceof ResumeExtractionError) {
      return NextResponse.json({ error: error.message }, { status: 422 });
    }
    console.error("CV parse error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to parse resume." },
      { status: 500 }
    );
  }
}
