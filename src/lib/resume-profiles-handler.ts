import { NextResponse } from "next/server";
import {
  DOCX_MIME_TYPE,
  MAX_RESUME_PROFILES,
  ResumeProfileAuthError,
  ResumeProfileCapError,
  ResumeProfileNotFoundError,
  ResumeProfileValidationError,
  createResumeProfileRecord,
  deleteResumeProfileRecord,
  downloadResumeOriginalBytes,
  duplicateResumeProfileRecord,
  getResumeProfileRecord,
  listResumeProfiles,
  overrideResumeProfileRecord,
  requireResumeProfilesUser,
  resolveResumeProfilesSupabase,
  syncResumeProfileToCandidateProfile,
  updateResumeProfileRecord,
  uploadResumeOriginalRecord,
  type ProfileSyncResult,
  type ResumeProfilesDeps,
} from "@/lib/resume-profiles";
import { MAX_RESUME_FILE_BYTES } from "@/lib/cv-parser";
import { buildCvPdfExport } from "@/lib/cv-workspace";
import {
  extractPdfStyleProfile,
  mergePdfStyleProfile,
  type PdfStyleProfile,
} from "@/lib/pdf/style-dna";
import {
  extractDocxStyleProfile,
  patchDocxInPlace,
} from "@/lib/pdf/docx-patcher";
import {
  buildStyledResumeHtmlClone,
  renderHtmlCloneToAtsVectorPdf,
} from "@/lib/pdf/html-layout-clone";
import { formatPdfFilename } from "@/lib/pdf/vector-pdf";
import {
  normalizeLanguageProficiencies,
  projectLanguagesForResume,
  resolveStructuredResumeContent,
  type ResumeLanguageEntry,
  type StructuredResumeContent,
} from "@/lib/structured-resume";

function mapResumeProfileErrorToResponse(error: unknown): NextResponse {
  if (error instanceof ResumeProfileAuthError) {
    return NextResponse.json({ error: error.message }, { status: 401 });
  }
  if (error instanceof ResumeProfileValidationError) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  if (error instanceof ResumeProfileNotFoundError) {
    return NextResponse.json({ error: error.message }, { status: 404 });
  }
  if (error instanceof ResumeProfileCapError) {
    return NextResponse.json(
      {
        error: error.message,
        code: error.code,
        maxProfiles: MAX_RESUME_PROFILES,
      },
      { status: 409 }
    );
  }
  console.error("Resume profiles API error:", error);
  return NextResponse.json(
    {
      error:
        error instanceof Error
          ? error.message
          : "Unexpected error managing Resume Profiles.",
    },
    { status: 500 }
  );
}

export async function handleListResumeProfiles(
  _request: Request,
  deps: ResumeProfilesDeps = {}
): Promise<NextResponse> {
  try {
    const result = await listResumeProfiles(deps);
    return NextResponse.json(
      {
        profiles: result.profiles,
        activeProfileId: result.activeProfileId,
        maxProfiles: MAX_RESUME_PROFILES,
      },
      { status: 200 }
    );
  } catch (error) {
    return mapResumeProfileErrorToResponse(error);
  }
}

async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    throw new ResumeProfileValidationError("Request body must be valid JSON.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ResumeProfileValidationError("Request body must be a JSON object.");
  }
  return parsed as Record<string, unknown>;
}

function readStyleProfile(value: unknown): PdfStyleProfile | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  return mergePdfStyleProfile(value as Partial<PdfStyleProfile>);
}

function readStructuredContent(body: Record<string, unknown>): StructuredResumeContent | undefined {
  if (body.structuredContent === undefined) return undefined;
  return body.structuredContent as StructuredResumeContent;
}

type ResumeProfilesSupabase = Awaited<ReturnType<typeof resolveResumeProfilesSupabase>>;
type ResumeProfileRecord = Awaited<ReturnType<typeof getResumeProfileRecord>>;

/**
 * Shared tail of create/override/update: optionally syncs the saved Resume
 * Profile to the Candidate Profile, then returns the refreshed profile list.
 */
async function respondWithProfileList(
  supabase: ResumeProfilesSupabase,
  profile: ResumeProfileRecord,
  syncToProfile: boolean,
  status: number,
  extra: Record<string, unknown> = {}
): Promise<NextResponse> {
  let syncResult: ProfileSyncResult | null = null;
  if (syncToProfile) {
    syncResult = await syncResumeProfileToCandidateProfile(profile.id, { supabase });
  }

  const list = await listResumeProfiles({ supabase });
  return NextResponse.json(
    {
      profile,
      profiles: list.profiles,
      activeProfileId: list.activeProfileId,
      maxProfiles: MAX_RESUME_PROFILES,
      ...extra,
      ...(syncResult
        ? { profileSynced: true, syncedCareer: syncResult.syncedCareer }
        : {}),
    },
    { status }
  );
}

export async function handleCreateResumeProfile(
  request: Request,
  deps: ResumeProfilesDeps = {}
): Promise<NextResponse> {
  try {
    const supabase = await resolveResumeProfilesSupabase(deps);
    await requireResumeProfilesUser(supabase);
    const body = await readJsonBody(request);

    const duplicateFromId =
      typeof body.duplicateFromId === "string" ? body.duplicateFromId.trim() : "";
    const overrideProfileId =
      typeof body.overrideProfileId === "string" ? body.overrideProfileId.trim() : "";
    const syncToProfile = body.syncToProfile === true;

    const isOverride = Boolean(overrideProfileId);
    const sharedProfileInput = {
      name: typeof body.name === "string" ? body.name : "",
      targetRole: typeof body.targetRole === "string" ? body.targetRole : undefined,
      content: typeof body.content === "string" ? body.content : undefined,
      structuredContent: readStructuredContent(body),
      parsedSkills: Array.isArray(body.parsedSkills)
        ? (body.parsedSkills as string[])
        : undefined,
      isActive: typeof body.isActive === "boolean" ? body.isActive : undefined,
      isMaster: typeof body.isMaster === "boolean" ? body.isMaster : undefined,
      originalFilePath:
        typeof body.originalFilePath === "string" ? body.originalFilePath : undefined,
      originalFileMime:
        typeof body.originalFileMime === "string" ? body.originalFileMime : undefined,
      originalFileName:
        typeof body.originalFileName === "string" ? body.originalFileName : undefined,
      originalDocxPath:
        typeof body.originalDocxPath === "string" ? body.originalDocxPath : undefined,
      styleProfile: readStyleProfile(body.styleProfile),
      hasUserEdits: typeof body.hasUserEdits === "boolean" ? body.hasUserEdits : undefined,
    };

    const profile = isOverride
      ? await overrideResumeProfileRecord(overrideProfileId, sharedProfileInput, { supabase })
      : duplicateFromId
        ? await duplicateResumeProfileRecord(
            duplicateFromId,
            {
              name: typeof body.name === "string" ? body.name : undefined,
              isActive: typeof body.isActive === "boolean" ? body.isActive : undefined,
            },
            { supabase }
          )
        : await createResumeProfileRecord(sharedProfileInput, { supabase });

    return await respondWithProfileList(
      supabase,
      profile,
      syncToProfile,
      isOverride ? 200 : 201,
      isOverride ? { overriddenProfileId: overrideProfileId } : {}
    );
  } catch (error) {
    return mapResumeProfileErrorToResponse(error);
  }
}

export async function handleGetResumeProfile(
  _request: Request,
  id: string,
  deps: ResumeProfilesDeps = {}
): Promise<NextResponse> {
  try {
    const profile = await getResumeProfileRecord(id, deps);
    return NextResponse.json({ profile }, { status: 200 });
  } catch (error) {
    return mapResumeProfileErrorToResponse(error);
  }
}

export async function handleUpdateResumeProfile(
  request: Request,
  id: string,
  deps: ResumeProfilesDeps = {}
): Promise<NextResponse> {
  try {
    const supabase = await resolveResumeProfilesSupabase(deps);
    await requireResumeProfilesUser(supabase);
    const body = await readJsonBody(request);
    const syncToProfile = body.syncToProfile === true;

    const profile = await updateResumeProfileRecord(
      id,
      {
        name: typeof body.name === "string" ? body.name : undefined,
        targetRole: typeof body.targetRole === "string" ? body.targetRole : undefined,
        content: typeof body.content === "string" ? body.content : undefined,
        structuredContent: readStructuredContent(body),
        parsedSkills: Array.isArray(body.parsedSkills)
          ? (body.parsedSkills as string[])
          : undefined,
        isActive: typeof body.isActive === "boolean" ? body.isActive : undefined,
        isMaster: typeof body.isMaster === "boolean" ? body.isMaster : undefined,
        styleProfile:
          body.styleProfile === null ? null : readStyleProfile(body.styleProfile),
        hasUserEdits: typeof body.hasUserEdits === "boolean" ? body.hasUserEdits : undefined,
      },
      { supabase }
    );

    return await respondWithProfileList(supabase, profile, syncToProfile, 200);
  } catch (error) {
    return mapResumeProfileErrorToResponse(error);
  }
}

export async function handleSyncResumeToProfile(
  _request: Request,
  id: string,
  deps: ResumeProfilesDeps = {}
): Promise<NextResponse> {
  try {
    const result = await syncResumeProfileToCandidateProfile(id, deps);
    return NextResponse.json(
      {
        profileSynced: true,
        resumeProfileId: result.resumeProfileId,
        headline: result.headline,
        syncedCareer: result.syncedCareer,
      },
      { status: 200 }
    );
  } catch (error) {
    return mapResumeProfileErrorToResponse(error);
  }
}

export async function handleDeleteResumeProfile(
  _request: Request,
  id: string,
  deps: ResumeProfilesDeps = {}
): Promise<NextResponse> {
  try {
    const result = await deleteResumeProfileRecord(id, deps);
    return NextResponse.json(
      {
        deletedId: result.deletedId,
        profiles: result.profiles,
        activeProfileId: result.activeProfileId,
        maxProfiles: MAX_RESUME_PROFILES,
      },
      { status: 200 }
    );
  } catch (error) {
    return mapResumeProfileErrorToResponse(error);
  }
}

export async function handleUploadResumeOriginal(
  request: Request,
  id: string,
  deps: ResumeProfilesDeps = {}
): Promise<NextResponse> {
  try {
    const supabase = await resolveResumeProfilesSupabase(deps);
    const user = await requireResumeProfilesUser(supabase, deps.user);

    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      throw new ResumeProfileValidationError("Invalid multipart form data.");
    }

    const entry = formData.get("file");
    if (!(entry instanceof File)) {
      throw new ResumeProfileValidationError("No original resume file provided.");
    }
    if (entry.size === 0) {
      throw new ResumeProfileValidationError("Uploaded resume file is empty.");
    }
    if (entry.size > MAX_RESUME_FILE_BYTES) {
      return NextResponse.json(
        { error: "Resume file exceeds the 10 MB size limit." },
        { status: 413 }
      );
    }
    const lowerName = entry.name.trim().toLowerCase();
    const isPdf = lowerName.endsWith(".pdf");
    const isDocx = lowerName.endsWith(".docx");
    if (!isPdf && !isDocx) {
      throw new ResumeProfileValidationError(
        "Only .pdf and .docx files can be stored as original resumes."
      );
    }

    const fileBytes = Buffer.from(await entry.arrayBuffer());
    const styleProfile = isPdf
      ? extractPdfStyleProfile(fileBytes)
      : extractDocxStyleProfile(fileBytes);
    const profile = await uploadResumeOriginalRecord(
      id,
      fileBytes,
      styleProfile,
      { supabase, user },
      {
        fileKind: isDocx ? "docx" : "pdf",
        fileName: entry.name.trim(),
      }
    );

    const list = await listResumeProfiles({ supabase, user });
    return NextResponse.json(
      {
        profile,
        profiles: list.profiles,
        activeProfileId: list.activeProfileId,
      },
      { status: 200 }
    );
  } catch (error) {
    return mapResumeProfileErrorToResponse(error);
  }
}

export async function handleDownloadResumePdf(
  request: Request,
  id: string,
  deps: ResumeProfilesDeps = {}
): Promise<NextResponse> {
  try {
    const supabase = await resolveResumeProfilesSupabase(deps);
    const user = await requireResumeProfilesUser(supabase, deps.user);
    const profile = await getResumeProfileRecord(id, { supabase, user });

    const url = new URL(request.url);
    const templateFormatParam = url.searchParams.get("templateFormat");
    const templateFormat =
      templateFormatParam === "name-company-role" ||
      templateFormatParam === "name-role" ||
      templateFormatParam === "name-resume" ||
      templateFormatParam === "custom"
        ? templateFormatParam
        : undefined;
    const candidateName = url.searchParams.get("candidateName") ?? undefined;
    const company = url.searchParams.get("company") ?? undefined;
    const jobTitle = url.searchParams.get("jobTitle") ?? profile.targetRole;
    const fileNameParam = url.searchParams.get("fileName") ?? undefined;

    const styleOverrides: Partial<PdfStyleProfile> = { pageSize: "letter" };
    const accentColor = url.searchParams.get("accentColor");
    const fontFamily = url.searchParams.get("fontFamily");
    const layout = url.searchParams.get("layout");
    const headingStyle = url.searchParams.get("headingStyle");
    const spacingDensity = url.searchParams.get("spacingDensity");
    if (accentColor) styleOverrides.accentColor = accentColor;
    if (fontFamily === "sans" || fontFamily === "serif" || fontFamily === "mono") {
      styleOverrides.fontFamily = fontFamily;
    }
    if (layout === "single-column" || layout === "two-column") {
      styleOverrides.layout = layout;
    }
    if (
      headingStyle === "uppercase-rule" ||
      headingStyle === "accent-bar" ||
      headingStyle === "clean-bold" ||
      headingStyle === "centered"
    ) {
      styleOverrides.headingStyle = headingStyle;
    }
    if (
      spacingDensity === "compact" ||
      spacingDensity === "normal" ||
      spacingDensity === "relaxed"
    ) {
      styleOverrides.spacingDensity = spacingDensity;
    }

    const formatParam = url.searchParams.get("format")?.toLowerCase();
    const requestedFormat =
      formatParam === "docx" || formatParam === "html" ? formatParam : "pdf";
    const editableParam = url.searchParams.get("editable")?.toLowerCase();
    const editableHtml = editableParam === "1" || editableParam === "true";

    const resolvedFileName = formatPdfFilename({
      candidateName: candidateName || profile.structuredContent?.contact?.fullName || profile.name,
      company,
      jobTitle,
      templateFormat: templateFormat ?? (company ? "name-company-role" : "name-role"),
      fileName: fileNameParam,
    });
    const encodedFileName = encodeURIComponent(resolvedFileName);
    const safeDispositionName = resolvedFileName.replace(/"/g, "");

    const docxStoragePath =
      profile.originalDocxPath ||
      (profile.originalFilePath?.toLowerCase().endsWith(".docx")
        ? profile.originalFilePath
        : null) ||
      (profile.originalFileMime === DOCX_MIME_TYPE ? profile.originalFilePath ?? null : null);

    const isOriginalPdf = Boolean(
      profile.originalFilePath &&
        !docxStoragePath &&
        (profile.originalFilePath.toLowerCase().endsWith(".pdf") ||
          profile.originalFileMime === "application/pdf" ||
          !profile.originalFileMime)
    );

    const resolvedStructured = resolveStructuredResumeContent({
      content: profile.content,
      structuredContent: profile.structuredContent,
      parsedSkills: profile.parsedSkills,
    });

    // Project Candidate Profile Language Proficiency (`profiles.languages_json`) using the
    // exact same projection logic as CvSplitEditor for 100% WYSIWYG PDF/HTML parity.
    let projectedLanguages: ResumeLanguageEntry[] = projectLanguagesForResume(
      resolvedStructured.languages ?? []
    );
    try {
      const { data: candidateProfileRow, error: candidateProfileError } = (await supabase
        .from("profiles")
        .select("languages_json")
        .eq("user_id", user.id)
        .maybeSingle()) as {
        data: { languages_json?: unknown } | null;
        error: { message: string } | null;
      };
      if (!candidateProfileError && candidateProfileRow?.languages_json !== undefined) {
        const candidateLanguages = normalizeLanguageProficiencies(
          candidateProfileRow.languages_json
        );
        if (candidateLanguages.length > 0) {
          projectedLanguages = projectLanguagesForResume(candidateLanguages);
        }
      }
    } catch {
      // Fall back to resume-embedded languages if candidate profile lookup is unavailable
    }

    // Direct .docx download (when explicitly requested via ?format=docx)
    if (docxStoragePath && requestedFormat === "docx") {
      const originalDocxBytes = await downloadResumeOriginalBytes(docxStoragePath, {
        supabase,
        user,
      });
      if (originalDocxBytes && originalDocxBytes.byteLength > 0) {
        const patchedDocxBytes = profile.hasUserEdits
          ? patchDocxInPlace(originalDocxBytes, resolvedStructured).buffer
          : originalDocxBytes;

        const docxFileName = resolvedFileName.replace(/\.pdf$/i, ".docx");
        const encodedDocxName = encodeURIComponent(docxFileName);
        return new NextResponse(new Uint8Array(patchedDocxBytes), {
          status: 200,
          headers: {
            "Content-Type": DOCX_MIME_TYPE,
            "Content-Disposition": `attachment; filename="${docxFileName.replace(/"/g, "")}"; filename*=UTF-8''${encodedDocxName}`,
            "Cache-Control": "no-store",
            "X-FlowFRU-Export-Tier": "tier2-docx-patched",
          },
        });
      }
    }

    // Style-matched US Letter WYSIWYG export for both unedited and edited resumes (ADR-0010)
    let effectiveStyleProfile = profile.styleProfile ?? null;
    if (!effectiveStyleProfile && isOriginalPdf && profile.originalFilePath) {
      const originalPdfBytes = await downloadResumeOriginalBytes(profile.originalFilePath, {
        supabase,
        user,
      });
      if (originalPdfBytes && originalPdfBytes.byteLength > 0) {
        effectiveStyleProfile = extractPdfStyleProfile(originalPdfBytes);
      }
    } else if (!effectiveStyleProfile && docxStoragePath) {
      const originalDocxBytes = await downloadResumeOriginalBytes(docxStoragePath, {
        supabase,
        user,
      });
      if (originalDocxBytes && originalDocxBytes.byteLength > 0) {
        effectiveStyleProfile = extractDocxStyleProfile(originalDocxBytes);
      }
    }

    if (requestedFormat === "html") {
      const htmlClone = buildStyledResumeHtmlClone(resolvedStructured, {
        styleProfile: effectiveStyleProfile,
        styleOverrides,
        candidateName: candidateName || resolvedStructured.contact.fullName || profile.name,
        candidateLanguages: projectedLanguages,
        editable: editableHtml,
      });
      return new NextResponse(htmlClone.html, {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "X-FlowFRU-Export-Tier": "wysiwyg-letter-html",
        },
      });
    }

    const hasStructuredFields =
      Boolean(resolvedStructured.contact.fullName) ||
      Boolean(resolvedStructured.summary) ||
      resolvedStructured.skills.length > 0 ||
      resolvedStructured.experience.length > 0 ||
      resolvedStructured.education.length > 0 ||
      resolvedStructured.projects.length > 0 ||
      (resolvedStructured.certifications?.length ?? 0) > 0 ||
      projectedLanguages.length > 0;

    const pdfDoc = hasStructuredFields
      ? renderHtmlCloneToAtsVectorPdf(resolvedStructured, {
          candidateName: candidateName || resolvedStructured.contact.fullName || profile.name,
          company,
          jobTitle,
          templateFormat,
          fileName: fileNameParam,
          candidateLanguages: projectedLanguages,
          styleProfile: effectiveStyleProfile,
          styleOverrides,
        }).doc
      : buildCvPdfExport(
          { ...profile, styleProfile: effectiveStyleProfile },
          {
            candidateName,
            company,
            jobTitle,
            templateFormat,
            fileName: fileNameParam,
            candidateLanguages: projectedLanguages,
            styleOverrides,
          }
        ).doc;

    const vectorBytes = new Uint8Array(pdfDoc.output("arraybuffer"));
    return new NextResponse(vectorBytes, {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${safeDispositionName}"; filename*=UTF-8''${encodedFileName}`,
        "Cache-Control": "no-store",
        "X-FlowFRU-Pdf-Source": "vector-styled",
        "X-FlowFRU-Export-Tier": "wysiwyg-letter-vector",
      },
    });
  } catch (error) {
    return mapResumeProfileErrorToResponse(error);
  }
}
