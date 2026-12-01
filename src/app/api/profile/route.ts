import { NextResponse } from "next/server";
import {
  mergeCandidateProfileLanguages,
  ProfileAuthError,
  ProfilePersistenceError,
} from "@/lib/profile-service";

export async function PUT(request: Request) {
  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON payload." },
        { status: 400 }
      );
    }

    if (
      !body ||
      typeof body !== "object" ||
      !("languageProficiencies" in body) ||
      !Array.isArray((body as { languageProficiencies?: unknown }).languageProficiencies)
    ) {
      return NextResponse.json(
        { error: "languageProficiencies array is required." },
        { status: 400 }
      );
    }

    const merged = await mergeCandidateProfileLanguages(
      (body as { languageProficiencies: unknown[] }).languageProficiencies
    );

    return NextResponse.json({ languageProficiencies: merged }, { status: 200 });
  } catch (error) {
    if (error instanceof ProfileAuthError) {
      return NextResponse.json({ error: error.message }, { status: 401 });
    }
    if (error instanceof ProfilePersistenceError) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to update Candidate Profile." },
      { status: 500 }
    );
  }
}
