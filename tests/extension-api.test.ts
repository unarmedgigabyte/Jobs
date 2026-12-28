import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
  type InMemorySupabaseStore,
} from "./helpers/in-memory-supabase";
import { encryptField } from "@/lib/encryption";
import { handleCreateExtensionToken } from "@/lib/extension-tokens-handler";
import {
  handleGetExtensionHealth,
  handlePostExtensionClipJob,
  handleGetExtensionProfile,
  handleGetExtensionEeo,
  handleGetExtensionActiveResumePdf,
  handlePostExtensionDraftAnswer,
  handlePostExtensionLearnAnswer,
} from "@/lib/extension-api-handler";

const TEST_MASTER_KEY = randomBytes(32).toString("base64");
process.env.ENCRYPTION_MASTER_KEY = TEST_MASTER_KEY;

const EXT_ORIGIN = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";

function makeExtRequest(
  url: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
    origin?: string | null;
  } = {}
): NextRequest {
  const headers: Record<string, string> = {};
  if (options.token) {
    headers.authorization = `Bearer ${options.token}`;
  }
  if (options.origin !== null) {
    headers.origin = options.origin ?? EXT_ORIGIN;
  }
  let body: string | undefined;
  if (options.body !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(options.body);
  }
  return new NextRequest(url, {
    method: options.method ?? "GET",
    headers,
    body,
  });
}

async function issueTokenForUser(
  store: InMemorySupabaseStore,
  userId: string,
  label = "Chrome Extension"
): Promise<{ token: string; tokenId: string }> {
  const res = await handleCreateExtensionToken(
    new NextRequest("http://localhost:3000/api/extension/tokens", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ label }),
    }),
    { supabase: store.asUser(userId) as never }
  );
  assert.equal(res.status, 201);
  const json = (await res.json()) as {
    token: string;
    tokenRecord: { id: string };
  };
  return { token: json.token, tokenId: json.tokenRecord.id };
}

test("Slice 2: GET /api/extension/health returns connection status, masked email, and active resume title without leaking secrets", async () => {
  const store = createInMemorySupabaseStore();
  const alice = seedAuthUser(store, {
    email: "sofia.garza@example.com",
    createPublicUser: true,
  });

  // Seed encrypted BYOK key and an Active Resume
  store.tables.users[0].byok_credentials_encrypted = encryptField(
    JSON.stringify({
      activeProvider: "anthropic",
      providers: {
        anthropic: {
          apiKey: "sk-ant-super-secret-value-9999",
          model: "claude-sonnet-4-5-20250929",
        },
      },
    })
  ) as never;

  await store.asUser(alice.id).from("resume_profiles").insert({
    user_id: alice.id,
    name: "Senior Analytics Engineer CV",
    target_role: "Analytics Engineer",
    content: "# Sofia Garza\n\n## Skills\nSQL, dbt, Python",
    is_active: true,
    is_master: true,
  });

  const { token } = await issueTokenForUser(store, alice.id, "Work Chrome");
  const serviceRole = store.asServiceRole();

  const res = await handleGetExtensionHealth(
    makeExtRequest("http://localhost:3000/api/extension/health", { token }),
    { supabase: serviceRole as never }
  );

  assert.equal(res.status, 200);
  assert.equal(res.headers.get("access-control-allow-origin"), EXT_ORIGIN);
  assert.match(res.headers.get("cache-control") ?? "", /no-store/i);

  const rawText = await res.text();
  assert.equal(rawText.includes("sk-ant-super-secret-value-9999"), false);
  assert.equal(rawText.includes("sofia.garza@example.com"), false);

  const payload = JSON.parse(rawText) as {
    connected: boolean;
    maskedEmail: string;
    activeResumeTitle: string;
    activeResume: { id: string; name: string; targetRole: string } | null;
    hasByokKey: boolean;
  };
  assert.equal(payload.connected, true);
  assert.equal(payload.maskedEmail, "s***a@example.com");
  assert.equal(payload.activeResumeTitle, "Senior Analytics Engineer CV");
  assert.equal(payload.activeResume?.targetRole, "Analytics Engineer");
  assert.equal(payload.hasByokKey, true);
});

test("Slice 2: POST /api/extension/clip-job normalizes, deduplicates via canonicalizeSourceUrl, and never overwrites system rows", async () => {
  const store = createInMemorySupabaseStore();
  const alice = seedAuthUser(store, {
    email: "alice@example.com",
    createPublicUser: true,
  });
  const { token } = await issueTokenForUser(store, alice.id);
  const serviceRole = store.asServiceRole();

  // 1. Seed a system-ingested Job Posting (submitted_by_user_id = null)
  const seedJob = await serviceRole.from("job_postings").insert({
    id: "sys-job-001",
    title: "Staff Data Engineer (System Canonical)",
    company: "Kavak",
    location: "Mexico City, MX",
    country_code: "MX",
    workplace_type: "hybrid",
    source: "greenhouse:kavak",
    source_url: "https://boards.greenhouse.io/kavak/jobs/12345",
    raw_text: "Original system-ingested description.",
    required_skills: ["Python", "SQL", "BigQuery"],
    hub: "CDMX",
    sector: "data-analytics",
    status: "active",
    freshness_verdict: "fresh",
    submitted_by_user_id: null,
  });
  assert.equal(seedJob.error, null);

  // Clip same URL with tracking query params -> must deduplicate & preserve system row
  const dupRes = await handlePostExtensionClipJob(
    makeExtRequest("http://localhost:3000/api/extension/clip-job", {
      method: "POST",
      token,
      body: {
        title: "Edited Title From Browser",
        company: "Kavak",
        url: "https://boards.greenhouse.io/kavak/jobs/12345?utm_source=linkedin&gh_src=abc",
        description: "Attempted overwrite description.",
        location: "CDMX",
        source: "linkedin",
      },
    }),
    { supabase: serviceRole as never }
  );

  assert.equal(dupRes.status, 200);
  const dupBody = (await dupRes.json()) as {
    status: string;
    jobId: string;
    dashboardUrl: string;
  };
  assert.equal(dupBody.status, "duplicate");
  assert.equal(dupBody.jobId, "sys-job-001");
  assert.equal(
    dupBody.dashboardUrl,
    "http://localhost:3000/dashboard?jobId=sys-job-001"
  );

  // Confirm system row was NOT overwritten
  const sysRow = store.tables.job_postings.find((j) => j.id === "sys-job-001");
  assert.equal(sysRow?.title, "Staff Data Engineer (System Canonical)");
  assert.equal(sysRow?.submitted_by_user_id, null);

  // 2. Clip a brand-new job -> creates normalized row owned by Alice
  const createRes = await handlePostExtensionClipJob(
    makeExtRequest("http://localhost:3000/api/extension/clip-job", {
      method: "POST",
      token,
      body: {
        title: "Senior Analytics Engineer",
        company: "Nu Mexico",
        url: "https://www.linkedin.com/jobs/view/987654321/?utm_medium=social",
        description: "Build dbt models, SQL pipelines, and Python ETL in Mexico City.",
        location: "Mexico City, Mexico (Hybrid)",
        postedAt: "2026-12-01T12:00:00Z",
        source: "linkedin",
      },
    }),
    { supabase: serviceRole as never }
  );

  assert.equal(createRes.status, 201);
  const createdBody = (await createRes.json()) as {
    status: string;
    jobId: string;
    dashboardUrl: string;
  };
  assert.equal(createdBody.status, "created");
  assert.ok(createdBody.jobId);
  assert.equal(
    createdBody.dashboardUrl,
    `http://localhost:3000/dashboard?jobId=${encodeURIComponent(createdBody.jobId)}`
  );

  const savedRow = store.tables.job_postings.find(
    (j) => j.id === createdBody.jobId
  );
  assert.ok(savedRow);
  assert.equal(savedRow?.submitted_by_user_id, alice.id);
  assert.equal(
    savedRow?.source_url,
    "https://www.linkedin.com/jobs/view/987654321"
  );
  assert.equal(savedRow?.source, "extension:linkedin");

  // 3. Re-clipping the same job returns duplicate without creating a second row
  const reclipRes = await handlePostExtensionClipJob(
    makeExtRequest("http://localhost:3000/api/extension/clip-job", {
      method: "POST",
      token,
      body: {
        title: "Senior Analytics Engineer",
        company: "Nu Mexico",
        url: "https://www.linkedin.com/jobs/view/987654321/?trk=public_jobs_topcard",
        description: "Build dbt models, SQL pipelines, and Python ETL in Mexico City.",
        location: "Mexico City, Mexico (Hybrid)",
        source: "linkedin",
      },
    }),
    { supabase: serviceRole as never }
  );
  assert.equal(reclipRes.status, 200);
  const reclipBody = (await reclipRes.json()) as {
    status: string;
    jobId: string;
  };
  assert.equal(reclipBody.status, "duplicate");
  assert.equal(reclipBody.jobId, createdBody.jobId);
  assert.equal(store.tables.job_postings.length, 2);
});

test("Slice 3: GET /api/extension/profile returns autofill fields including 4-dimension Language Proficiency & Citizenship and NEVER leaks EEO or BYOK", async () => {
  const store = createInMemorySupabaseStore();
  const alice = seedAuthUser(store, {
    email: "sofia.garza@example.com",
    createPublicUser: true,
  });

  store.tables.users[0].byok_credentials_encrypted = encryptField(
    JSON.stringify({
      activeProvider: "openai",
      providers: {
        openai: { apiKey: "sk-proj-secret-byok-never-leak", model: "gpt-4.1" },
      },
    })
  ) as never;

  const resumeRes = await store
    .asUser(alice.id)
    .from("resume_profiles")
    .insert({
      user_id: alice.id,
      name: "Analytics Lead CV",
      target_role: "Lead Analytics Engineer",
      content: "# Sofia Garza\n\n## Summary\nLead analytics engineer.",
      structured_content: {
        contact: {
          fullName: "Sofia Garza",
          email: "sofia.garza@example.com",
          phone: "+52 55 1234 5678",
          location: "Mexico City, MX",
          linkedin: "https://linkedin.com/in/sofiagarza",
          website: "https://sofiagarza.dev",
        },
        summary: "Lead analytics engineer specializing in SQL, dbt, and BigQuery.",
        skills: ["SQL", "dbt", "BigQuery", "Python"],
        experience: [
          {
            id: "exp-1",
            title: "Senior Analytics Engineer",
            company: "Kavak",
            location: "Mexico City, MX",
            startDate: "2022-01",
            endDate: "Present",
            current: true,
            bullets: ["Reduced warehouse query cost by 42% across 180 dbt models."],
          },
        ],
        education: [
          {
            id: "edu-1",
            school: "ITESM",
            degree: "B.S.",
            field: "Computer Science",
            startDate: "2015",
            endDate: "2019",
          },
        ],
        projects: [],
        certifications: [
          {
            id: "cert-1",
            name: "Google Cloud Professional Data Engineer",
            issuer: "Google Cloud",
            issueDate: "2024",
          },
        ],
      },
      is_active: true,
      is_master: true,
    })
    .select("*")
    .single();
  assert.equal(resumeRes.error, null);

  const profileInsert = await store.asUser(alice.id).from("profiles").insert({
    user_id: alice.id,
    full_name: "Sofia Garza",
    phone_encrypted: encryptField("+52 55 1234 5678") as never,
    address_encrypted: encryptField("Av. Reforma 222, CDMX") as never,
    city: "Mexico City",
    region: "CDMX",
    country: "Mexico",
    headline: "Lead Analytics Engineer",
    linkedin: "https://linkedin.com/in/sofiagarza",
    primary_citizenship: "MX",
    secondary_citizenship: "ES",
    apply_scope: "specific",
    apply_countries: ["MX", "US"],
    employment_types: ["Full-time"],
    languages_json: [
      {
        id: "lang-en",
        language: "English",
        general: "C1",
        reading: "C2",
        speaking: "C1",
        writing: "C1",
      },
      {
        id: "lang-es",
        language: "Spanish",
        general: "Native",
        reading: "Native",
        speaking: "Native",
        writing: "Native",
      },
    ],
    synced_resume_id: resumeRes.data?.id ?? null,
  });
  assert.equal(profileInsert.error, null);

  // Seed sensitive EEO responses — MUST NEVER appear in /api/extension/profile
  const eeoInsert = await store.asUser(alice.id).from("eeo_responses").insert({
    user_id: alice.id,
    gender_encrypted: encryptField("Female") as never,
    race_ethnicity_encrypted: encryptField("Hispanic or Latino") as never,
    veteran_status_encrypted: encryptField("I am not a veteran") as never,
    disability_status_encrypted: encryptField("No, I do not have a disability") as never,
  });
  assert.equal(eeoInsert.error, null);

  const { token } = await issueTokenForUser(store, alice.id);
  const serviceRole = store.asServiceRole();

  const profileRes = await handleGetExtensionProfile(
    makeExtRequest("http://localhost:3000/api/extension/profile", { token }),
    { supabase: serviceRole as never }
  );

  assert.equal(profileRes.status, 200);
  assert.match(profileRes.headers.get("cache-control") ?? "", /no-store/i);
  assert.equal(profileRes.headers.get("access-control-allow-origin"), EXT_ORIGIN);

  const rawProfileText = await profileRes.text();
  // Hard ADR-0007 privacy assertions
  for (const forbidden of [
    "eeo",
    "gender",
    "raceEthnicity",
    "race_ethnicity",
    "veteranStatus",
    "veteran_status",
    "disabilityStatus",
    "disability_status",
    "Hispanic or Latino",
    "I am not a veteran",
    "sk-proj-secret-byok-never-leak",
    "byok",
  ]) {
    assert.equal(
      rawProfileText.toLowerCase().includes(forbidden.toLowerCase()),
      false,
      `/api/extension/profile must never leak "${forbidden}"`
    );
  }

  const profileBody = JSON.parse(rawProfileText) as {
    profile: {
      fullName: string;
      email: string;
      phone: string;
      address: string;
      primaryCitizenship: string;
      secondaryCitizenship: string;
      languageProficiencies: Array<{
        language: string;
        general: string;
        reading: string;
        speaking: string;
        writing: string;
      }>;
      syncedCareer: {
        skills: string[];
        experience: Array<{ company: string }>;
        education: Array<{ school: string }>;
      } | null;
      screeningDefaults: {
        age18Plus: boolean;
        meetsBasicQualifications: boolean;
        acceptPrivacyNotice: boolean;
        workedHereBefore: boolean;
        relativesAtCompany: boolean;
        governmentOfficial: boolean;
        previousEmployerRestriction: boolean;
        activeInfonavitFonacotLoan: boolean;
        workedAtCompanies: string[];
        relativesAtCompanies: string[];
      };
    };
    activeResume: { id: string; name: string } | null;
  };

  assert.equal(profileBody.profile.fullName, "Sofia Garza");
  assert.equal(profileBody.profile.email, "sofia.garza@example.com");
  assert.equal(profileBody.profile.phone, "+52 55 1234 5678");
  assert.equal(profileBody.profile.address, "Av. Reforma 222, CDMX");
  assert.equal(profileBody.profile.primaryCitizenship, "MX");
  assert.equal(profileBody.profile.secondaryCitizenship, "ES");
  assert.equal(profileBody.profile.languageProficiencies.length, 2);
  assert.deepEqual(
    {
      language: profileBody.profile.languageProficiencies[0].language,
      general: profileBody.profile.languageProficiencies[0].general,
      reading: profileBody.profile.languageProficiencies[0].reading,
      speaking: profileBody.profile.languageProficiencies[0].speaking,
      writing: profileBody.profile.languageProficiencies[0].writing,
    },
    {
      language: "English",
      general: "C1",
      reading: "C2",
      speaking: "C1",
      writing: "C1",
    }
  );
  assert.equal(profileBody.profile.syncedCareer?.experience[0]?.company, "Kavak");
  assert.equal(profileBody.profile.syncedCareer?.education[0]?.school, "ITESM");
  assert.deepEqual(profileBody.profile.screeningDefaults, {
    age18Plus: true,
    meetsBasicQualifications: true,
    acceptPrivacyNotice: true,
    workedHereBefore: false,
    relativesAtCompany: false,
    governmentOfficial: false,
    previousEmployerRestriction: false,
    activeInfonavitFonacotLoan: false,
    workedAtCompanies: [],
    relativesAtCompanies: [],
  });
  assert.equal(profileBody.activeResume?.name, "Analytics Lead CV");

  // Isolated GET /api/extension/eeo returns decrypted EEO with strict no-store headers
  const eeoRes = await handleGetExtensionEeo(
    makeExtRequest("http://localhost:3000/api/extension/eeo", { token }),
    { supabase: serviceRole as never }
  );
  assert.equal(eeoRes.status, 200);
  assert.match(eeoRes.headers.get("cache-control") ?? "", /no-store/i);
  assert.equal(eeoRes.headers.get("pragma"), "no-cache");
  assert.equal(eeoRes.headers.get("access-control-allow-origin"), EXT_ORIGIN);

  const eeoBody = (await eeoRes.json()) as {
    eeo: {
      gender: string;
      raceEthnicity: string;
      veteranStatus: string;
      disabilityStatus: string;
    };
  };
  assert.deepEqual(eeoBody.eeo, {
    gender: "Female",
    raceEthnicity: "Hispanic or Latino",
    veteranStatus: "I am not a veteran",
    disabilityStatus: "No, I do not have a disability",
  });
});

test("GET /api/extension/profile returns normalized screeningDefaults with fallback for legacy profiles and customized overrides", async () => {
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, {
    email: "legacy.screening@example.com",
    createPublicUser: true,
  });
  store.tables.profiles.push({
    id: "prof-legacy-ext",
    user_id: user.id,
    full_name: "Legacy Candidate",
    headline: null,
    linkedin: null,
    city: null,
    region: null,
    country: null,
    primary_citizenship: "MX",
    secondary_citizenship: null,
    apply_scope: "specific",
    apply_countries: ["MX"],
    hide_restricted_citizenship_jobs: false,
    employment_types: [],
    phone_encrypted: null,
    address_encrypted: null,
    synced_resume_id: null,
    synced_career_json: null,
    languages_json: [],
    screening_defaults_json: {
      workedHereBefore: false,
      activeInfonavitFonacotLoan: true,
      workedAtCompanies: ["Konfío", "Kavak"],
      relativesAtCompanies: ["Mercado Libre"],
    },
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
  });

  const { token } = await issueTokenForUser(store, user.id);
  const res = await handleGetExtensionProfile(
    makeExtRequest("http://localhost:3000/api/extension/profile", { token }),
    { supabase: store.asServiceRole() as never }
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    profile: { screeningDefaults: Record<string, unknown> };
  };
  assert.deepEqual(body.profile.screeningDefaults, {
    age18Plus: true,
    meetsBasicQualifications: true,
    acceptPrivacyNotice: true,
    workedHereBefore: false,
    relativesAtCompany: false,
    governmentOfficial: false,
    previousEmployerRestriction: false,
    activeInfonavitFonacotLoan: true,
    workedAtCompanies: ["Konfío", "Kavak"],
    relativesAtCompanies: ["Mercado Libre"],
  });
});

test("Slice 4: GET /api/extension/active-resume.pdf streams valid ATS Vector PDF bytes + filename matching Active Resume, or 404 if none", async () => {
  const store = createInMemorySupabaseStore();
  const alice = seedAuthUser(store, {
    email: "sofia.garza@example.com",
    createPublicUser: true,
  });
  const { token } = await issueTokenForUser(store, alice.id);
  const serviceRole = store.asServiceRole();

  // No resume yet -> 404
  const missingRes = await handleGetExtensionActiveResumePdf(
    makeExtRequest("http://localhost:3000/api/extension/active-resume.pdf", {
      token,
    }),
    { supabase: serviceRole as never }
  );
  assert.equal(missingRes.status, 404);
  assert.equal(missingRes.headers.get("access-control-allow-origin"), EXT_ORIGIN);

  // Seed Candidate Profile + Active Resume
  await store.asUser(alice.id).from("profiles").insert({
    user_id: alice.id,
    full_name: "Sofia Garza",
    languages_json: [
      {
        id: "l1",
        language: "English",
        general: "C1",
        reading: "C2",
        speaking: "C1",
        writing: "C1",
      },
    ],
  });

  const activeInsert = await store
    .asUser(alice.id)
    .from("resume_profiles")
    .insert({
      user_id: alice.id,
      name: "Analytics Engineer Master",
      target_role: "Senior Analytics Engineer",
      content: "# Sofia Garza\n\n## Skills\nSQL, dbt, Python",
      structured_content: {
        contact: {
          fullName: "Sofia Garza",
          email: "sofia.garza@example.com",
          phone: "+52 55 1234 5678",
          location: "Mexico City, MX",
        },
        summary: "Analytics engineer building high-reliability dbt models.",
        skills: ["SQL", "dbt", "Python", "BigQuery"],
        experience: [
          {
            id: "exp-1",
            title: "Senior Analytics Engineer",
            company: "Kavak",
            location: "CDMX",
            startDate: "2022-01",
            endDate: "Present",
            current: true,
            bullets: ["Cut BigQuery spend by 42% via incremental dbt models."],
          },
        ],
        education: [],
        projects: [],
        certifications: [],
      },
      is_active: true,
      is_master: true,
    })
    .select("*")
    .single();
  assert.equal(activeInsert.error, null);

  const pdfRes = await handleGetExtensionActiveResumePdf(
    makeExtRequest("http://localhost:3000/api/extension/active-resume.pdf", {
      token,
    }),
    { supabase: serviceRole as never }
  );

  assert.equal(pdfRes.status, 200);
  assert.equal(pdfRes.headers.get("content-type"), "application/pdf");
  assert.match(pdfRes.headers.get("cache-control") ?? "", /no-store/i);
  assert.equal(pdfRes.headers.get("access-control-allow-origin"), EXT_ORIGIN);
  assert.match(
    pdfRes.headers.get("access-control-expose-headers") ?? "",
    /Content-Disposition/i
  );
  assert.equal(pdfRes.headers.get("x-resume-id"), activeInsert.data?.id);
  assert.match(
    pdfRes.headers.get("content-disposition") ?? "",
    /Sofia Garza - Senior Analytics Engineer - Resume\.pdf/
  );

  const bytes = new Uint8Array(await pdfRes.arrayBuffer());
  assert.ok(bytes.byteLength > 500, "PDF output should contain valid document bytes");
  const magic = Buffer.from(bytes.slice(0, 5)).toString("ascii");
  assert.equal(magic, "%PDF-");
});

test("Slice 5: POST /api/extension/draft-answer grounds in verified Career Memory (reusable_answer first), supports prompt-box refinement, keeps BYOK server-side, and never mutates Resume Profiles", async () => {
  const store = createInMemorySupabaseStore();
  const alice = seedAuthUser(store, {
    email: "sofia.garza@example.com",
    createPublicUser: true,
  });
  const { token } = await issueTokenForUser(store, alice.id);
  const serviceRole = store.asServiceRole();

  // 1. Without configured BYOK Key -> 422 even if caller tries passing plaintext apiKey
  const noByokRes = await handlePostExtensionDraftAnswer(
    makeExtRequest("http://localhost:3000/api/extension/draft-answer", {
      method: "POST",
      token,
      body: {
        question: "What is the best data pipeline you built?",
        apiKey: "sk-attacker-injected-key",
      },
    }),
    { supabase: serviceRole as never }
  );
  assert.equal(noByokRes.status, 422);

  // 2. Configure encrypted server-side BYOK Key, Active Resume, and Career Memories (verified + draft)
  const serverByokSecret = "sk-ant-server-only-secret-xyz123";
  store.tables.users[0].byok_credentials_encrypted = encryptField(
    JSON.stringify({
      activeProvider: "anthropic",
      providers: {
        anthropic: {
          apiKey: serverByokSecret,
          model: "claude-sonnet-4-5-20250929",
        },
      },
    })
  ) as never;

  const resumeSeed = await store
    .asUser(alice.id)
    .from("resume_profiles")
    .insert({
      user_id: alice.id,
      name: "Immutable Active CV",
      target_role: "Analytics Engineer",
      content: "# Sofia Garza\n\n## Skills\nSQL, dbt, BigQuery",
      is_active: true,
      is_master: true,
    })
    .select("*")
    .single();
  assert.equal(resumeSeed.error, null);
  const resumeSnapshotBefore = structuredClone(store.tables.resume_profiles);

  // Verified reusable_answer
  const memReusable = await store
    .asUser(alice.id)
    .from("career_memories")
    .insert({
      user_id: alice.id,
      kind: "reusable_answer",
      question_prompt: "What is the most impactful data system you built?",
      answer:
        "At Kavak I redesigned our BigQuery dbt pipeline using incremental partitioning, cutting warehouse spend by 42%.",
      skills: ["BigQuery", "dbt", "SQL"],
      provenance: "manual",
      status: "verified",
    })
    .select("*")
    .single();
  assert.equal(memReusable.error, null);

  // Verified experience_story
  const memStory = await store
    .asUser(alice.id)
    .from("career_memories")
    .insert({
      user_id: alice.id,
      kind: "experience_story",
      title: "Kavak Incremental Warehouse Redesign",
      linked_company: "Kavak",
      linked_role: "Senior Analytics Engineer",
      context: "Legacy full-refresh SQL jobs cost $18k/month in BigQuery.",
      actions_and_decisions:
        "Migrated 180 models to partitioned incremental dbt tables with automated freshness tests.",
      verified_metrics: [
        { label: "Warehouse cost reduction", value: "42%" },
      ],
      skills: ["BigQuery", "dbt", "SQL"],
      provenance: "career_interview",
      status: "verified",
    })
    .select("*")
    .single();
  assert.equal(memStory.error, null);

  // Unverified DRAFT memory — MUST NEVER be included in grounding prompt!
  const memDraft = await store
    .asUser(alice.id)
    .from("career_memories")
    .insert({
      user_id: alice.id,
      kind: "experience_story",
      title: "UNVERIFIED DRAFT RUMOR",
      context: "Unverified draft context secret-draft-marker-999",
      actions_and_decisions: "Speculative draft action",
      skills: ["BigQuery", "dbt", "SQL"],
      provenance: "career_interview",
      status: "draft",
    })
    .select("*")
    .single();
  assert.equal(memDraft.error, null);

  const capturedCalls: Array<{
    url: string;
    headers: Record<string, string>;
    body: Record<string, unknown>;
  }> = [];

  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    const headers = Object.fromEntries(
      new Headers(init?.headers).entries()
    );
    const parsedBody = JSON.parse(String(init?.body ?? "{}")) as Record<
      string,
      unknown
    >;
    capturedCalls.push({ url, headers, body: parsedBody });

    return new Response(
      JSON.stringify({
        content: [
          {
            text: "At Kavak I redesigned our BigQuery dbt pipeline with incremental partitioning, cutting warehouse spend by 42%.",
          },
        ],
        usage: { input_tokens: 180, output_tokens: 32 },
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
  };

  // First draft + iterative refinement instruction
  const draftRes = await handlePostExtensionDraftAnswer(
    makeExtRequest("http://localhost:3000/api/extension/draft-answer", {
      method: "POST",
      token,
      body: {
        question: "What is the most impactful data pipeline you built and why?",
        jobTitle: "Senior Analytics Engineer",
        company: "Nu Mexico",
        jobDescription: "Looking for SQL, dbt, and BigQuery warehouse optimization expertise.",
        previousDraft: "I worked on SQL pipelines at Kavak.",
        refinementInstruction: "Shorten to 2 sentences and highlight BigQuery 42% savings.",
      },
    }),
    { supabase: serviceRole as never, fetchImpl: mockFetch }
  );

  assert.equal(draftRes.status, 200);
  assert.match(draftRes.headers.get("cache-control") ?? "", /no-store/i);

  const rawDraftText = await draftRes.text();
  assert.equal(
    rawDraftText.includes(serverByokSecret),
    false,
    "plaintext BYOK Key must never appear in response"
  );

  const draftBody = JSON.parse(rawDraftText) as {
    draft: string;
    provider: string;
    model: string;
    groundedMemories: Array<{ id: string; kind: string; label: string }>;
  };

  assert.match(draftBody.draft, /42%/);
  assert.equal(draftBody.provider, "anthropic");
  assert.equal(draftBody.groundedMemories.length, 2);
  // Both legacy and new memories are unified as Experience Stories
  assert.equal(draftBody.groundedMemories[0].kind, "experience_story");
  assert.equal(draftBody.groundedMemories[1].kind, "experience_story");
  const groundedIds = new Set(draftBody.groundedMemories.map((m) => m.id));
  assert.ok(groundedIds.has(memReusable.data!.id));
  assert.ok(groundedIds.has(memStory.data!.id));

  // Inspect outbound LLM request: used server-side BYOK key, included refinement + verified memories, excluded draft memory
  assert.equal(capturedCalls.length, 1);
  assert.equal(capturedCalls[0].headers["x-api-key"], serverByokSecret);
  const serializedPrompt = JSON.stringify(capturedCalls[0].body);
  assert.equal(
    serializedPrompt.includes("secret-draft-marker-999"),
    false,
    "draft Career Memory must never be passed to the LLM"
  );
  assert.equal(
    serializedPrompt.includes("Shorten to 2 sentences and highlight BigQuery 42% savings."),
    true,
    "refinement instruction must be included for iterative prompt-box edits"
  );
  assert.equal(
    serializedPrompt.includes("I worked on SQL pipelines at Kavak."),
    true,
    "previousDraft must be included for iterative edits"
  );

  // Resume Profiles untouched
  assert.deepEqual(store.tables.resume_profiles, resumeSnapshotBefore);
});

test("Slice 5: POST /api/extension/learn-answer persists candidate-finalized answer to career_memories as verified autofill_learned reusable_answer", async () => {
  const store = createInMemorySupabaseStore();
  const alice = seedAuthUser(store, {
    email: "sofia.garza@example.com",
    createPublicUser: true,
  });
  const { token } = await issueTokenForUser(store, alice.id);
  const serviceRole = store.asServiceRole();

  const badRes = await handlePostExtensionLearnAnswer(
    makeExtRequest("http://localhost:3000/api/extension/learn-answer", {
      method: "POST",
      token,
      body: { questionPrompt: "Why Nu?", answer: "   " },
    }),
    { supabase: serviceRole as never }
  );
  assert.equal(badRes.status, 400);

  const okRes = await handlePostExtensionLearnAnswer(
    makeExtRequest("http://localhost:3000/api/extension/learn-answer", {
      method: "POST",
      token,
      body: {
        questionPrompt: "Why do you want to join Nu Mexico?",
        answer:
          "I want to apply my BigQuery and dbt experience to scale transparent financial products across Latin America.",
        skills: ["BigQuery", "dbt", "SQL"],
      },
    }),
    { supabase: serviceRole as never }
  );

  assert.equal(okRes.status, 201);
  assert.match(okRes.headers.get("cache-control") ?? "", /no-store/i);
  assert.equal(okRes.headers.get("access-control-allow-origin"), EXT_ORIGIN);

  const learned = (await okRes.json()) as {
    memory: {
      id: string;
      kind: string;
      title: string;
      provenance: string;
      status: string;
      questionPrompt: string | null;
      answer: string | null;
      skills: string[];
    };
  };

  assert.equal(learned.memory.kind, "experience_story");
  assert.equal(learned.memory.provenance, "autofill_learned");
  assert.equal(learned.memory.status, "verified");
  assert.equal(learned.memory.title, "Why do you want to join Nu Mexico?");
  assert.deepEqual(learned.memory.skills, ["BigQuery", "dbt", "SQL"]);
  assert.equal(store.tables.career_memories.length, 1);
  assert.equal(store.tables.career_memories[0].id, learned.memory.id);
  assert.equal(store.tables.career_memories[0].user_id, alice.id);
  assert.equal(store.tables.career_memories[0].provenance, "autofill_learned");
  assert.equal(store.tables.career_memories[0].status, "verified");
});

test("Ticket #85: GET /api/extension/health reports hasVerifiedCareerMemory accurately", async () => {
  const store = createInMemorySupabaseStore();
  const alice = seedAuthUser(store, {
    email: "alice.memory@example.com",
    createPublicUser: true,
  });
  const { token } = await issueTokenForUser(store, alice.id, "Side Panel");
  const serviceRole = store.asServiceRole();

  const resBefore = await handleGetExtensionHealth(
    makeExtRequest("http://localhost:3000/api/extension/health", { token }),
    { supabase: serviceRole as never }
  );
  assert.equal(resBefore.status, 200);
  const bodyBefore = (await resBefore.json()) as { hasVerifiedCareerMemory: boolean };
  assert.equal(bodyBefore.hasVerifiedCareerMemory, false);

  const { error: memErr } = await store.asUser(alice.id).from("career_memories").insert({
    user_id: alice.id,
    kind: "reusable_answer",
    provenance: "career_interview",
    status: "verified",
    question_prompt: "Tell me about a project",
    answer: "Built a lakehouse reducing query latency by 45%.",
    verified_metrics: [],
    skills: ["SQL"],
  });
  assert.equal(memErr, null);

  const resAfter = await handleGetExtensionHealth(
    makeExtRequest("http://localhost:3000/api/extension/health", { token }),
    { supabase: serviceRole as never }
  );
  assert.equal(resAfter.status, 200);
  const bodyAfter = (await resAfter.json()) as { hasVerifiedCareerMemory: boolean };
  assert.equal(bodyAfter.hasVerifiedCareerMemory, true);
});

test("Ticket #85: POST /api/extension/clip-job derives company from ATS/careers URL fallback when omitted", async () => {
  const store = createInMemorySupabaseStore();
  const alice = seedAuthUser(store, {
    email: "alice.clip@example.com",
    createPublicUser: true,
  });
  const { token } = await issueTokenForUser(store, alice.id, "Side Panel");
  const serviceRole = store.asServiceRole();

  const ghRes = await handlePostExtensionClipJob(
    makeExtRequest("http://localhost:3000/api/extension/clip-job", {
      method: "POST",
      token,
      body: {
        title: "Senior Data Engineer",
        company: "",
        url: "https://boards.greenhouse.io/nubank/jobs/999",
        description: "Build scalable data pipelines across Latin America.",
      },
    }),
    { supabase: serviceRole as never }
  );
  assert.equal(ghRes.status, 201);
  const ghJson = (await ghRes.json()) as { job: { company: string } };
  assert.equal(ghJson.job.company, "Nubank");

  const wdRes = await handlePostExtensionClipJob(
    makeExtRequest("http://localhost:3000/api/extension/clip-job", {
      method: "POST",
      token,
      body: {
        title: "Analytics Engineer",
        company: "",
        url: "https://acme-corp.wd5.myworkdayjobs.com/en-US/Careers/job/Analytics-Engineer",
        description: "Own dbt models and warehouse governance.",
      },
    }),
    { supabase: serviceRole as never }
  );
  assert.equal(wdRes.status, 201);
  const wdJson = (await wdRes.json()) as { job: { company: string } };
  assert.equal(wdJson.job.company, "Acme Corp");

  const badRes = await handlePostExtensionClipJob(
    makeExtRequest("http://localhost:3000/api/extension/clip-job", {
      method: "POST",
      token,
      body: {
        title: "Data Engineer",
        company: "",
        url: "http://127.0.0.1:8080/jobs/1",
        description: "Local test.",
      },
    }),
    { supabase: serviceRole as never }
  );
  assert.equal(badRes.status, 400);
});
