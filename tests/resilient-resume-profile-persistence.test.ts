import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
  type InMemorySupabaseClient,
} from "./helpers/in-memory-supabase";
import { DEFAULT_PDF_STYLE_PROFILE, type PdfStyleProfile } from "../src/lib/pdf/style-profile";
import {
  completeOnboarding,
  saveResumeStepDraft,
} from "../src/lib/onboarding-service";
import {
  createResumeProfileRecord,
  overrideResumeProfileRecord,
  updateResumeProfileRecord,
  uploadResumeOriginalRecord,
} from "../src/lib/resume-profiles";

const WAVE3_COLUMNS = ["original_file_path", "style_profile", "has_user_edits"] as const;

function withMissingWave3SchemaCache(
  baseClient: InMemorySupabaseClient
): InMemorySupabaseClient {
  return new Proxy(baseClient, {
    get(target, prop, receiver) {
      if (prop === "from") {
        return (table: Parameters<InMemorySupabaseClient["from"]>[0]) => {
          const queryBuilder = target.from(table) as unknown as Record<string, unknown>;
          if (table !== "resume_profiles") {
            return queryBuilder;
          }

          return new Proxy(queryBuilder, {
            get(qbTarget, qbProp, qbReceiver) {
              if (qbProp === "insert" || qbProp === "update") {
                return (payload: Record<string, unknown>) => {
                  const missingCol = WAVE3_COLUMNS.find((col) =>
                    Object.prototype.hasOwnProperty.call(payload, col)
                  );
                  if (missingCol) {
                    const pgrstError = {
                      code: "PGRST204",
                      message: `Could not find the '${missingCol}' column of 'resume_profiles' in the schema cache`,
                    };
                    const failingBuilder: Record<string, unknown> = {
                      eq: () => failingBuilder,
                      select: () => failingBuilder,
                      single: async () => ({ data: null, error: pgrstError }),
                      maybeSingle: async () => ({ data: null, error: pgrstError }),
                      then: (
                        onFulfilled?: (val: { data: null; error: typeof pgrstError }) => unknown,
                        onRejected?: (err: unknown) => unknown
                      ) =>
                        Promise.resolve({ data: null, error: pgrstError }).then(
                          onFulfilled,
                          onRejected
                        ),
                    };
                    return failingBuilder;
                  }
                  const fn = qbTarget[qbProp] as (p: Record<string, unknown>) => unknown;
                  return fn.call(qbTarget, payload);
                };
              }
              return Reflect.get(qbTarget, qbProp, qbReceiver);
            },
          });
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  });
}

test("Wave 3 migration is idempotent and triggers PostgREST schema cache reload", () => {
  const sql = readFileSync(
    join(process.cwd(), "supabase/migrations/20261203000003_wave3_resume_pdf_fidelity.sql"),
    "utf8"
  );
  assert.match(sql, /ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+original_file_path\s+TEXT/i);
  assert.match(sql, /ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+style_profile\s+JSONB/i);
  assert.match(sql, /ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+has_user_edits\s+BOOLEAN/i);
  assert.match(sql, /NOTIFY\s+pgrst\s*,\s*'reload schema'/i);
});

test("completeOnboarding succeeds on PGRST204 schema-cache error and preserves Active Resume and Candidate Profile", async () => {
  const prevKey = process.env.ENCRYPTION_MASTER_KEY;
  process.env.ENCRYPTION_MASTER_KEY = randomBytes(32).toString("base64");
  try {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "pgrst-onboard@example.com",
      createPublicUser: true,
    });
    const supabase = withMissingWave3SchemaCache(store.asUser(user.id));

    const step1Form = new FormData();
    step1Form.set("fullName", "Carlos Mendoza");
    step1Form.set("email", "pgrst-onboard@example.com");
    step1Form.set("headline", "Analytics Engineer");
    step1Form.set("resumeFileName", "carlos-cv.pdf");
    step1Form.set(
      "styleProfile",
      JSON.stringify({
        version: 1,
        fontFamily: "sans",
        accentColor: "#1d4ed8",
        textColor: "#111827",
        mutedColor: "#4b5563",
        layout: "single-column",
        headingStyle: "uppercase-rule",
        headerAlignment: "left",
        density: "balanced",
        baseFontSizePt: 10,
        marginPt: 36,
      })
    );

    await saveResumeStepDraft(step1Form, { supabase });

    const step4Form = new FormData();
    step4Form.set("gender", "Prefer not to say");
    await completeOnboarding(step4Form, { supabase });

    assert.equal(store.tables.resume_profiles.length, 1);
    const activeResume = store.tables.resume_profiles[0];
    assert.equal(activeResume.is_active, true);
    assert.equal(activeResume.user_id, user.id);

    const profile = store.tables.profiles.find((p) => p.user_id === user.id);
    assert.ok(profile, "Candidate Profile must be saved");
    assert.equal(profile.synced_resume_id, activeResume.id);
  } finally {
    if (prevKey === undefined) delete process.env.ENCRYPTION_MASTER_KEY;
    else process.env.ENCRYPTION_MASTER_KEY = prevKey;
  }
});

test("create, update, override, and original-PDF metadata writes on Resume Profiles fall back gracefully on PGRST204", async () => {
  const prevKey = process.env.ENCRYPTION_MASTER_KEY;
  process.env.ENCRYPTION_MASTER_KEY = randomBytes(32).toString("base64");
  try {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "pgrst-profiles@example.com",
      createPublicUser: true,
    });
    const supabase = withMissingWave3SchemaCache(store.asUser(user.id));

    const created = await createResumeProfileRecord(
      {
        name: "Data Analyst CV",
        targetRole: "Data Analyst",
        content: "# Ana Lopez\n\n## Summary\nSQL and Python analyst.",
        originalFilePath: `${user.id}/init/original.pdf`,
        hasUserEdits: false,
      },
      { supabase }
    );
    assert.equal(created.name, "Data Analyst CV");
    assert.equal(created.isActive, true);

    const updated = await updateResumeProfileRecord(
      created.id,
      {
        name: "Senior Data Analyst CV",
        content: "# Ana Lopez\n\n## Summary\nSenior SQL and dbt analyst.",
      },
      { supabase }
    );
    assert.equal(updated.name, "Senior Data Analyst CV");

    // Updating only Wave 3 metadata when schema cache lacks those columns should not fail
    const metadataOnlyUpdate = await updateResumeProfileRecord(
      created.id,
      {
        hasUserEdits: false,
      },
      { supabase }
    );
    assert.equal(metadataOnlyUpdate.id, created.id);

    const overridden = await overrideResumeProfileRecord(
      created.id,
      {
        name: "Analytics Engineer CV",
        targetRole: "Analytics Engineer",
        content: "# Ana Lopez\n\n## Summary\nAnalytics Engineer.",
      },
      { supabase }
    );
    assert.equal(overridden.name, "Analytics Engineer CV");

    const pdfUploaded = await uploadResumeOriginalRecord(
      created.id,
      Buffer.from("%PDF-1.4\n%%EOF", "utf8"),
      {
        ...DEFAULT_PDF_STYLE_PROFILE,
        accentColor: "#1d4ed8",
      },
      { supabase }
    );
    assert.equal(pdfUploaded.id, created.id);
  } finally {
    if (prevKey === undefined) delete process.env.ENCRYPTION_MASTER_KEY;
    else process.env.ENCRYPTION_MASTER_KEY = prevKey;
  }
});

test("create and update persist Wave 3 columns normally when schema cache has them", async () => {
  const prevKey = process.env.ENCRYPTION_MASTER_KEY;
  process.env.ENCRYPTION_MASTER_KEY = randomBytes(32).toString("base64");
  try {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "wave3-normal@example.com",
      createPublicUser: true,
    });
    const supabase = store.asUser(user.id);

    const styleProfile: PdfStyleProfile = {
      accentColor: "#0f766e",
      textColor: "#111827",
      mutedColor: "#4b5563",
      fontFamily: "serif",
      layout: "two-column",
      headingStyle: "accent-bar",
    };

    const created = await createResumeProfileRecord(
      {
        name: "Full Fidelity CV",
        targetRole: "Data Scientist",
        content: "# Sofia\n\n## Summary\nML Engineer.",
        originalFilePath: `${user.id}/orig/original.pdf`,
        styleProfile,
        hasUserEdits: false,
      },
      { supabase }
    );
    assert.equal(created.originalFilePath, `${user.id}/orig/original.pdf`);
    assert.deepEqual(created.styleProfile, styleProfile);
    assert.equal(created.hasUserEdits, false);

    const updated = await updateResumeProfileRecord(
      created.id,
      { name: "Edited Fidelity CV" },
      { supabase }
    );
    assert.equal(updated.hasUserEdits, true);
  } finally {
    if (prevKey === undefined) delete process.env.ENCRYPTION_MASTER_KEY;
    else process.env.ENCRYPTION_MASTER_KEY = prevKey;
  }
});
