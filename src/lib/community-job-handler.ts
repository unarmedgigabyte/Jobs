import { NextRequest, NextResponse } from "next/server";
import { parseCommunitySubmission } from "@/lib/discovery/community";
import { normalizeToJobPosting } from "@/lib/discovery/normalize";
import {
  getAuthenticatedUser,
  type SessionAuthSupabaseClient,
} from "@/lib/api-auth";

const MAX_REQUEST_BYTES = 5 * 1024 * 1024;

export async function handlePostCommunityJob(
  request: NextRequest,
  supabase?: SessionAuthSupabaseClient
): Promise<NextResponse> {
  const user = await getAuthenticatedUser(supabase);
  if (!user) {
    return NextResponse.json(
      { success: false, error: "Unauthorized" },
      { status: 401 }
    );
  }

  try {
    const contentLength = Number(request.headers.get("content-length") || 0);
    if (contentLength > MAX_REQUEST_BYTES) {
      return NextResponse.json(
        { success: false, error: "Submission is too large" },
        { status: 413 }
      );
    }
    const formData = await request.formData();
    const text = String(formData.get("text") ?? "").trim() || undefined;
    const url = String(formData.get("url") ?? "").trim() || undefined;
    const image = formData.get("image");
    const raw = await parseCommunitySubmission({
      text,
      url,
      image: image instanceof Blob ? image : undefined,
    });
    return NextResponse.json(
      { success: true, job: normalizeToJobPosting(raw, "community") },
      { status: 201 }
    );
  } catch (error) {
    return NextResponse.json(
      { success: false, error: (error as Error).message },
      { status: 400 }
    );
  }
}
