import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MAX_RESUME_FILE_BYTES } from "../src/lib/cv-parser";
import { parseResumeUploadRequest } from "../src/lib/cv-parse-handler";
import { reparseCvWithAiRequest } from "../src/lib/cv-ai-reparse-handler";
import { NextRequest } from "next/server";
import { handleSaveByok } from "../src/lib/llm/byok-handler";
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

async function withTestEncryptionKey<T>(fn: () => Promise<T>): Promise<T> {
  const previous = process.env.ENCRYPTION_MASTER_KEY;
  process.env.ENCRYPTION_MASTER_KEY = Buffer.alloc(32, 7).toString("base64");
  try {
    return await fn();
  } finally {
    if (previous === undefined) {
      delete process.env.ENCRYPTION_MASTER_KEY;
    } else {
      process.env.ENCRYPTION_MASTER_KEY = previous;
    }
  }
}

test("POST /api/cv/reparse-ai returns 401 when unauthenticated and 400 when rawText is missing", async () => {
  const store = createInMemorySupabaseStore();
  const anonRes = await reparseCvWithAiRequest(
    new Request("http://localhost:3000/api/cv/reparse-ai", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rawText: "Sample resume" }),
    }),
    { supabase: store.asAnon() }
  );
  assert.equal(anonRes.status, 401);

  const user = seedAuthUser(store, { email: "maria@example.com", createPublicUser: true });
  const badRes = await reparseCvWithAiRequest(
    new Request("http://localhost:3000/api/cv/reparse-ai", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rawText: "   " }),
    }),
    { supabase: store.asUser(user.id) }
  );
  assert.equal(badRes.status, 400);
});

test("POST /api/cv/reparse-ai returns 422 when no AI Connection is configured", async () => {
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, { email: "maria@example.com", createPublicUser: true });

  const res = await withTestEncryptionKey(() =>
    reparseCvWithAiRequest(
      new Request("http://localhost:3000/api/cv/reparse-ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rawText: "María José Núñez\nSenior Data Engineer" }),
      }),
      { supabase: store.asUser(user.id) }
    )
  );
  assert.equal(res.status, 422);
  const body = (await res.json()) as { error?: string };
  assert.match(body.error ?? "", /AI Connection|BYOK|key/i);
});

test("POST /api/cv/reparse-ai returns schema-validated ParsedCvResult with normalized 2026 dates and strict spoken languages", async () => {
  await withTestEncryptionKey(async () => {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, { email: "maria@example.com", createPublicUser: true });
    const userSupabase = store.asUser(user.id);

    const saveRes = await handleSaveByok(
      new NextRequest("http://localhost:3000/api/byok", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "openai",
          apiKey: "sk-test-1234567890abcdef",
          model: "gpt-4o-mini",
        }),
      }),
      { supabase: userSupabase as never }
    );
    assert.equal(saveRes.status, 200);

    const stubbedAiJson = {
      contact: {
        fullName: "María José Núñez",
        email: "maria@example.com",
        phone: "+52 55 1234 5678",
        location: "Monterrey, Nuevo León, Mexico",
      },
      summary: "Senior Data Engineer specializing in lakehouse architectures.",
      skills: ["Python (Pandas, NumPy)", "SQL", "dbt"],
      experience: [
        {
          id: "exp-1",
          title: "Especialista en Datos",
          company: "Mercado Libre",
          location: "Mexico City",
          startDate: "2026",
          endDate: "",
          current: false,
          bullets: ["Built real-time feature pipelines"],
        },
        {
          id: "exp-2",
          title: "Data Analyst",
          company: "2026",
          location: "",
          startDate: "",
          endDate: "",
          current: false,
          bullets: ["Delivered BI dashboards"],
        },
      ],
      education: [
        {
          id: "edu-1",
          school: "Tecnológico de Monterrey",
          degree: "B.S.",
          field: "Computer Science",
          startDate: "2016",
          endDate: "2020",
        },
      ],
      projects: [
        {
          id: "proj-1",
          name: "Fraud Scoring Engine",
          startDate: "2026",
          endDate: "",
          bullets: ["Reduced false positives by 18%"],
        },
      ],
      certifications: [
        {
          id: "cert-1",
          name: "Solutions Architect – Associate",
          issuer: "Amazon Web Services",
          issueDate: "2025",
        },
      ],
      languages: [
        { language: "Communication", general: "C1" },
        { language: "English", general: "C1" },
        { language: "Spanish", general: "Native" },
      ],
    };

    const fetchStub: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: "```json\n" + JSON.stringify(stubbedAiJson) + "\n```",
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );

    const res = await reparseCvWithAiRequest(
      new Request("http://localhost:3000/api/cv/reparse-ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rawText: "María José Núñez\nMercado Libre | Especialista en Datos | 2026",
        }),
      }),
      { supabase: userSupabase, fetchImpl: fetchStub }
    );

    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      aiReparsed?: boolean;
      fullName: string;
      experienceEntries: Array<{ title: string; company: string; startDate: string; endDate: string; current: boolean }>;
      projectEntries: Array<{ name: string; startDate?: string; endDate?: string }>;
      certificationEntries: Array<{ name: string; issuer: string }>;
      languageProficiencies: Array<{ language: string; general: string }>;
      structuredContent: { experience: unknown[] };
    };

    assert.equal(body.aiReparsed, true);
    assert.equal(body.fullName, "María José Núñez");
    assert.equal(body.experienceEntries[0].startDate, "2026");
    assert.equal(body.experienceEntries[0].endDate, "2026");
    assert.equal(body.experienceEntries[0].current, false);
    assert.equal(body.experienceEntries[1].company, "");
    assert.equal(body.experienceEntries[1].startDate, "2026");
    assert.equal(body.experienceEntries[1].endDate, "2026");
    assert.equal(body.projectEntries[0].startDate, "2026");
    assert.equal(body.projectEntries[0].endDate, "2026");
    assert.deepEqual(
      body.languageProficiencies.map((l) => ({ language: l.language, general: l.general })),
      [
        { language: "English", general: "C1" },
        { language: "Spanish", general: "Native" },
      ]
    );
    assert.equal(body.structuredContent.experience.length, 2);
  });
});
