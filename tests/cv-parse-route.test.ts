import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MAX_RESUME_FILE_BYTES } from "../src/lib/cv-parser";
import { parseResumeUploadRequest } from "../src/lib/cv-parse-handler";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
} from "./helpers/in-memory-supabase";

const FIXTURES_DIR = join(process.cwd(), "tests", "fixtures");

function makeUploadRequest(file?: File): Request {
  const formData = new FormData();
  if (file) {
    formData.append("resume", file);
  }
  return new Request("http://localhost:3000/api/cv/parse", {
    method: "POST",
    body: formData,
  });
}

test("POST /api/cv/parse returns 401 when request is unauthenticated", async () => {
  const store = createInMemorySupabaseStore();
  const pdfBuffer = readFileSync(join(FIXTURES_DIR, "sample-resume.pdf"));
  const file = new File([pdfBuffer], "sample-resume.pdf", { type: "application/pdf" });

  const response = await parseResumeUploadRequest(makeUploadRequest(file), {
    supabase: store.asAnon(),
  });

  assert.equal(response.status, 401);
  const body = (await response.json()) as { error?: string };
  assert.ok(body.error);
});

test("POST /api/cv/parse returns 400 when no file is provided", async () => {
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, { email: "maria@example.com", createPublicUser: true });

  const response = await parseResumeUploadRequest(makeUploadRequest(), {
    supabase: store.asUser(user.id),
  });

  assert.equal(response.status, 400);
  const body = (await response.json()) as { error?: string };
  assert.ok(body.error);
});

test("POST /api/cv/parse enforces 10 MB file size cap with HTTP 413", async () => {
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, { email: "maria@example.com", createPublicUser: true });
  const oversized = new Uint8Array(MAX_RESUME_FILE_BYTES + 1);
  const file = new File([oversized], "huge.pdf", { type: "application/pdf" });

  const response = await parseResumeUploadRequest(makeUploadRequest(file), {
    supabase: store.asUser(user.id),
  });

  assert.equal(response.status, 413);
  const body = (await response.json()) as { error?: string };
  assert.match(body.error ?? "", /10\s*MB/i);
});

test("POST /api/cv/parse returns explicit HTTP errors for unsupported and corrupted uploads", async () => {
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, { email: "maria@example.com", createPublicUser: true });
  const supabase = store.asUser(user.id);

  const pngRes = await parseResumeUploadRequest(
    makeUploadRequest(new File([Buffer.from("png-data")], "avatar.png", { type: "image/png" })),
    { supabase }
  );
  assert.equal(pngRes.status, 400);

  const corruptPdfRes = await parseResumeUploadRequest(
    makeUploadRequest(new File([Buffer.from("not-a-pdf")], "corrupt.pdf", { type: "application/pdf" })),
    { supabase }
  );
  assert.equal(corruptPdfRes.status, 422);

  const corruptDocxRes = await parseResumeUploadRequest(
    makeUploadRequest(
      new File([Buffer.from("not-a-docx-zip")], "corrupt.docx", {
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      })
    ),
    { supabase }
  );
  assert.equal(corruptDocxRes.status, 422);
  const corruptDocxBody = (await corruptDocxRes.json()) as { error?: string };
  assert.match(corruptDocxBody.error ?? "", /docx|word/i);

  const emptyPdfRes = await parseResumeUploadRequest(
    makeUploadRequest(new File([], "empty.pdf", { type: "application/pdf" })),
    { supabase }
  );
  assert.equal(emptyPdfRes.status, 400);
  const emptyPdfBody = (await emptyPdfRes.json()) as { error?: string };
  assert.match(emptyPdfBody.error ?? "", /empty/i);
});

test("next.config.mjs externalizes mammoth alongside pdf-parse on the server", async () => {
  const configMod = (await import("../next.config.mjs")) as {
    default: { serverExternalPackages?: string[] };
  };
  const externals = configMod.default.serverExternalPackages ?? [];
  assert.ok(externals.includes("pdf-parse"), "Expected pdf-parse in serverExternalPackages");
  assert.ok(externals.includes("mammoth"), "Expected mammoth in serverExternalPackages");
});

test("POST /api/cv/parse maps PDF parser initialization errors and encrypted PDFs to user-safe HTTP 422", async () => {
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, { email: "maria@example.com", createPublicUser: true });
  const supabase = store.asUser(user.id);

  // Minimal PDF header referencing an /Encrypt dictionary triggers pdfjs PasswordException / invalid encrypted PDF error
  const encryptedLikePdf = Buffer.from(
    "%PDF-1.7\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\n3 0 obj << /Filter /Standard /V 2 /R 3 /O (12345678901234567890123456789012) /U (12345678901234567890123456789012) /P -4 >> endobj\ntrailer << /Root 1 0 R /Encrypt 3 0 R >>\n%%EOF",
    "utf-8"
  );
  const res = await parseResumeUploadRequest(
    makeUploadRequest(new File([encryptedLikePdf], "locked.pdf", { type: "application/pdf" })),
    { supabase }
  );
  assert.equal(res.status, 422);
  const body = (await res.json()) as { error?: string };
  assert.ok(body.error && body.error.length > 10);
  assert.doesNotMatch(body.error, /TypeError|stack|undefined/i);
});

test("POST /api/cv/parse parses real PDF and DOCX fixtures and discards raw upload binaries", async () => {
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, { email: "maria@example.com", createPublicUser: true });
  const supabase = store.asUser(user.id);

  const pdfBuffer = readFileSync(join(FIXTURES_DIR, "sample-resume.pdf"));
  const pdfRes = await parseResumeUploadRequest(
    makeUploadRequest(new File([pdfBuffer], "sample-resume.pdf", { type: "application/pdf" })),
    { supabase }
  );
  assert.equal(pdfRes.status, 200);
  const pdfParsed = (await pdfRes.json()) as {
    fullName: string;
    city: string;
    skills: string[];
    experienceEntries: Array<{ title: string; company: string; startDate: string; endDate: string; bullets: string[] }>;
    educationEntries: Array<{ school: string; degree: string; field: string }>;
    structuredContent: {
      contact: { fullName: string };
      experience: unknown[];
      education: unknown[];
    };
  };
  assert.equal(pdfParsed.fullName, "María José Núñez");
  assert.equal(pdfParsed.city, "Querétaro");
  assert.ok(pdfParsed.skills.includes("C++"));
  assert.ok(pdfParsed.skills.includes("Power BI"));
  assert.equal(pdfParsed.experienceEntries.length, 1);
  assert.equal(pdfParsed.experienceEntries[0].title, "Data Engineer");
  assert.equal(pdfParsed.experienceEntries[0].company, "TechMX");
  assert.equal(pdfParsed.experienceEntries[0].startDate, "2021");
  assert.equal(pdfParsed.experienceEntries[0].endDate, "2025");
  assert.equal(pdfParsed.experienceEntries[0].bullets.length, 1);
  assert.equal(pdfParsed.educationEntries.length, 1);
  assert.equal(pdfParsed.educationEntries[0].school, "Tecnológico de Monterrey");
  assert.equal(pdfParsed.structuredContent.contact.fullName, "María José Núñez");

  const docxBuffer = readFileSync(join(FIXTURES_DIR, "sample-resume.docx"));
  const docxRes = await parseResumeUploadRequest(
    makeUploadRequest(
      new File([docxBuffer], "sample-resume.docx", {
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      })
    ),
    { supabase }
  );
  assert.equal(docxRes.status, 200);
  const docxParsed = (await docxRes.json()) as {
    fullName: string;
    city: string;
    skills: string[];
    experienceEntries: Array<{ title: string; company: string }>;
    educationEntries: Array<{ school: string }>;
    structuredContent: { experience: unknown[]; education: unknown[] };
  };
  assert.equal(docxParsed.fullName, "María José Núñez");
  assert.equal(docxParsed.city, "Querétaro");
  assert.ok(docxParsed.skills.includes("C#"));
  assert.ok(docxParsed.skills.includes(".NET"));
  assert.equal(docxParsed.experienceEntries.length, 1);
  assert.equal(docxParsed.experienceEntries[0].company, "TechMX");
  assert.equal(docxParsed.educationEntries.length, 1);
  assert.equal(docxParsed.educationEntries[0].school, "Tecnológico de Monterrey");
  assert.equal(docxParsed.structuredContent.experience.length, 1);

  // No raw storage bucket calls (InMemorySupabaseClient has no storage property) and no stray DB writes
  assert.equal(store.tables.resume_profiles.length, 0);
});
