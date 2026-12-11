import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { handleSaveByok } from "../src/lib/llm/byok-handler";
import { handleRunTailoringHarness } from "../src/lib/llm/tailoring-harness/route-handler";
import { LlmClientError } from "../src/lib/llm/client";
import {
  buildStructuredTailoringPrompt,
  commitUseTailoredCv,
  evaluateTailoredResumeScore,
  parseAndMergeStructuredTailoring,
  planUseTailoredCv,
  runTailoringHarnessClient,
  TAILORABLE_SECTIONS,
  type TailorableSectionKey,
  type TailoringChatMessage,
} from "../src/lib/llm/tailoring-drawer-session";
import {
  buildCvPdfExport,
  syncPaperToStructured,
  syncStructuredToPaper,
} from "../src/lib/cv-workspace";
import { handleCreateResumeProfile } from "../src/lib/resume-profiles-handler";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
} from "./helpers/in-memory-supabase";
import type {
  JobPosting,
  ResumeProfile,
  StructuredResumeContent,
} from "../src/lib/types";

function makeBaseStructured(): StructuredResumeContent {
  return {
    contact: {
      fullName: "Sofía Hernández",
      email: "sofia@flowfru.mx",
      phone: "+52 55 1234 5678",
      location: "Mexico City, Mexico",
      linkedin: "linkedin.com/in/sofiahernandez",
    },
    summary:
      "Data Analyst with 4 years of experience delivering SQL and Power BI reporting for Mexico fintech teams.",
    skills: ["SQL", "Python", "Power BI", "Excel"],
    experience: [
      {
        id: "exp-1",
        title: "Data Analyst",
        company: "Konfío",
        location: "Mexico City, Mexico",
        startDate: "Jan 2022",
        endDate: "Present",
        current: true,
        bullets: [
          "Built weekly credit risk dashboards in SQL and Power BI for leadership.",
          "Automated ETL scripts in Python to reconcile payment batches.",
        ],
      },
      {
        id: "exp-2",
        title: "Junior BI Analyst",
        company: "Clip",
        location: "Mexico City, Mexico",
        startDate: "Jan 2020",
        endDate: "Dec 2021",
        current: false,
        bullets: [
          "Maintained merchant cohort spreadsheets and SQL queries for growth teams.",
        ],
      },
    ],
    education: [
      {
        id: "edu-1",
        school: "ITAM",
        degree: "B.S.",
        field: "Applied Mathematics",
        startDate: "2016",
        endDate: "2020",
      },
    ],
    projects: [
      {
        id: "proj-1",
        name: "CDMX Transit Analytics",
        role: "Creator",
        startDate: "2023",
        endDate: "2023",
        url: "github.com/sofia/cdmx-transit",
        bullets: [
          "Analyzed 2M public transit trips using Python and SQL.",
        ],
      },
    ],
  };
}

function makeBaseProfile(structured: StructuredResumeContent): ResumeProfile {
  return {
    id: "res-base-1",
    name: "Data Analyst Base",
    targetRole: "Data Analyst",
    content: "",
    structuredContent: structured,
    parsedSkills: structured.skills,
    updatedAt: "2026-11-26T00:00:00.000Z",
    isActive: true,
  };
}

function makeTargetJob(): JobPosting {
  return {
    id: "job-kavak-1",
    title: "Senior Analytics Engineer",
    company: "Kavak",
    location: "Mexico City, Mexico",
    remote: false,
    workplaceType: "hybrid",
    employmentType: "Full-time",
    countryCode: "MX",
    sector: "data",
    source: "greenhouse",
    postedAt: "2026-11-25T10:00:00.000Z",
    url: "https://boards.greenhouse.io/kavak/jobs/98765",
    matchScore: 0,
    keySkillsMatched: [],
    keySkillsMissing: [],
    requiredSkills: ["SQL", "Python", "Power BI", "dbt", "Snowflake", "Airflow"],
    description:
      "Own analytics engineering data models for Mexico automotive fintech. Strong SQL, Python, dbt, Snowflake, and Airflow workflows required.",
  };
}

test("Slice 1: buildStructuredTailoringPrompt injects ONLY ticked keywords and marks unticked sections read-only; parseAndMergeStructuredTailoring keeps unticked sections, contact, and education strictly verbatim", () => {
  const baseStructured = makeBaseStructured();
  const baseProfile = makeBaseProfile(baseStructured);
  const job = makeTargetJob();

  // Only allow rewriting Summary and Skills; keep Work Experience & Projects frozen
  const selectedSections: TailorableSectionKey[] = ["summary", "skills"];

  assert.deepEqual([...TAILORABLE_SECTIONS], [
    "summary",
    "skills",
    "experience",
    "projects",
  ]);

  const prompt = buildStructuredTailoringPrompt({
    baseProfile,
    baseStructured,
    job,
    selectedKeywords: ["dbt"], // Snowflake and Airflow intentionally unchecked
    selectedSections,
  });

  // Candidate-verified keyword included; unchecked keywords NOT injected in verified list
  assert.match(prompt, /dbt/);
  assert.equal(
    prompt.includes("Candidate-Verified Keywords:\n- Snowflake"),
    false
  );
  assert.match(prompt, /STRICT TRUTHFULNESS/i);
  assert.match(prompt, /EDITABLE SECTIONS.*summary.*skills/i);
  assert.match(prompt, /FROZEN.*experience.*projects/i);

  // Even if the LLM attempts to modify unticked sections, contact, or education,
  // deterministic section-constrained merge MUST discard those mutations.
  const rogueLlmOutput = `\`\`\`json
{
  "assistantReply": "Updated summary and skills to highlight dbt alignment.",
  "summary": "Analytics Engineer with 4 years delivering SQL, Python, dbt, and Power BI models for Mexico fintech teams.",
  "skills": ["SQL", "Python", "Power BI", "dbt", "Excel"],
  "contact": {
    "fullName": "Hacked Name",
    "email": "evil@example.com",
    "phone": "000",
    "location": "Nowhere"
  },
  "education": [
    {
      "id": "edu-fake",
      "school": "Fake University",
      "degree": "PhD",
      "field": "AI",
      "startDate": "2010",
      "endDate": "2015"
    }
  ],
  "experience": [
    {
      "id": "exp-1",
      "title": "Fabricated VP of Data",
      "company": "Konfío",
      "location": "Mexico City, Mexico",
      "startDate": "Jan 2022",
      "endDate": "Present",
      "current": true,
      "bullets": ["Should NOT overwrite unticked experience section."]
    }
  ],
  "projects": [
    {
      "id": "proj-1",
      "name": "Mutated Project",
      "bullets": ["Should NOT overwrite unticked projects section."]
    }
  ]
}
\`\`\``;

  const merged = parseAndMergeStructuredTailoring(
    rogueLlmOutput,
    baseStructured,
    selectedSections
  );

  // Allowed sections ARE updated
  assert.match(merged.structuredContent.summary, /dbt/);
  assert.ok(merged.structuredContent.skills.includes("dbt"));
  assert.deepEqual(merged.modifiedSections, ["summary", "skills"]);
  assert.match(merged.assistantReply, /Updated summary and skills/);

  // Unticked sections + contact + education remain 100% verbatim
  assert.deepEqual(merged.structuredContent.contact, baseStructured.contact);
  assert.deepEqual(merged.structuredContent.education, baseStructured.education);
  assert.deepEqual(merged.structuredContent.experience, baseStructured.experience);
  assert.deepEqual(merged.structuredContent.projects, baseStructured.projects);

  // Markdown output reflects the merged structured resume
  assert.ok(merged.content.includes("Sofía Hernández"));
  assert.ok(merged.content.includes("dbt"));
  assert.equal(merged.content.includes("Fabricated VP of Data"), false);
  assert.equal(merged.content.includes("Mutated Project"), false);
});

test("Slice 2: evaluateTailoredResumeScore computes before/after Match Score improvement and updates live on manual paper & structured edits", () => {
  const baseStructured = makeBaseStructured();
  const baseProfile = makeBaseProfile(baseStructured);
  const job = makeTargetJob();
  const baseMarkdown = syncStructuredToPaper(baseStructured);

  const before = evaluateTailoredResumeScore(
    baseStructured,
    baseMarkdown,
    baseProfile,
    job
  );

  // Before tailoring: dbt, Snowflake, Airflow are missing
  assert.ok(before.score >= 0 && before.score <= 100);
  assert.ok(before.checklist.missingKeywords.includes("dbt"));
  assert.ok(before.checklist.missingKeywords.includes("Snowflake"));
  assert.ok(before.checklist.missingKeywords.includes("Airflow"));

  // After structured edit adding candidate-verified skills & tailored summary/bullets
  const tailoredStructured: StructuredResumeContent = {
    ...baseStructured,
    summary:
      "Senior Analytics Engineer with 4+ years building SQL, Python, dbt, Snowflake, and Airflow models for Mexico fintech teams.",
    skills: ["SQL", "Python", "Power BI", "dbt", "Snowflake", "Airflow"],
    experience: [
      {
        ...baseStructured.experience[0],
        bullets: [
          "Architected modular dbt and Snowflake data models powering credit risk Power BI dashboards.",
          "Orchestrated Python and Airflow ETL pipelines reducing reconciliation latency by 45%.",
        ],
      },
      baseStructured.experience[1],
    ],
  };
  const tailoredMarkdown = syncStructuredToPaper(tailoredStructured);

  const afterAi = evaluateTailoredResumeScore(
    tailoredStructured,
    tailoredMarkdown,
    { ...baseProfile, targetRole: job.title },
    job
  );

  assert.ok(
    afterAi.score > before.score,
    `Expected tailored Match Score (${afterAi.score}) to exceed before score (${before.score})`
  );
  assert.equal(afterAi.checklist.missingKeywords.includes("dbt"), false);
  assert.equal(afterAi.checklist.missingKeywords.includes("Snowflake"), false);
  assert.equal(afterAi.checklist.missingKeywords.includes("Airflow"), false);

  // Manual click-to-edit on Paper Preview removing Airflow updates score & remaining missing keywords live
  const manuallyEditedMarkdown = tailoredMarkdown.replace(/\bAirflow\b/g, "cron");
  const manuallyEditedStructured = syncPaperToStructured(
    manuallyEditedMarkdown,
    tailoredStructured
  );
  const afterManualEdit = evaluateTailoredResumeScore(
    manuallyEditedStructured,
    manuallyEditedMarkdown,
    { ...baseProfile, targetRole: job.title },
    job
  );

  assert.ok(
    afterManualEdit.checklist.missingKeywords.includes("Airflow"),
    "Removing Airflow on the live paper canvas must immediately restore Airflow to remaining missing keywords"
  );
  assert.ok(
    afterManualEdit.score < afterAi.score,
    "Removing a required skill on the live paper canvas must immediately lower the Match Score"
  );
});

function withMasterKey<T>(
  key: string | undefined,
  fn: () => Promise<T>
): Promise<T> {
  const previous = process.env.ENCRYPTION_MASTER_KEY;
  if (key === undefined) {
    delete process.env.ENCRYPTION_MASTER_KEY;
  } else {
    process.env.ENCRYPTION_MASTER_KEY = key;
  }
  return fn().finally(() => {
    if (previous === undefined) {
      delete process.env.ENCRYPTION_MASTER_KEY;
    } else {
      process.env.ENCRYPTION_MASTER_KEY = previous;
    }
  });
}

test("Slice 3: unified Tailoring Harness client enforces BYOK auth (401/422), sends zero client apiKey, and applies section-constrained iterative AI Tweak Chat updates", async () => {
  const masterKey = randomBytes(32).toString("base64");
  const anthropicSecret = "sk-ant-api03-drawer-test-secret-4242";

  await withMasterKey(masterKey, async () => {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "sofia.drawer@flowfru.mx",
      createPublicUser: true,
    });

    const baseStructured = makeBaseStructured();
    const baseProfile = makeBaseProfile(baseStructured);
    const job = makeTargetJob();

    // 1. Unauthenticated call -> 401 LlmClientError
    const anonClientFetch: typeof fetch = async (input, init) => {
      assert.equal(String(input), "/api/tailoring/run");
      return handleRunTailoringHarness(
        new NextRequest("http://localhost:3000/api/tailoring/run", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: String(init?.body ?? "{}"),
        }),
        { supabase: store.asAnon() }
      );
    };

    await assert.rejects(
      () =>
        runTailoringHarnessClient(
          {
            mode: "quick",
            baseProfile,
            baseStructured,
            job,
            selectedKeywords: ["dbt"],
            selectedSections: ["summary", "skills"],
          },
          anonClientFetch
        ),
      (err: unknown) => err instanceof LlmClientError && err.status === 401
    );

    // 2. Authenticated user WITHOUT BYOK Key -> 422 LlmClientError (upstream never called)
    const userSupabase = store.asUser(user.id);
    let upstreamCalledWithoutKey = false;
    const noKeyClientFetch: typeof fetch = async (_input, init) =>
      handleRunTailoringHarness(
        new NextRequest("http://localhost:3000/api/tailoring/run", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: String(init?.body ?? "{}"),
        }),
        {
          supabase: userSupabase,
          fetchImpl: async () => {
            upstreamCalledWithoutKey = true;
            return new Response("{}");
          },
        }
      );

    await assert.rejects(
      () =>
        runTailoringHarnessClient(
          {
            mode: "quick",
            baseProfile,
            baseStructured,
            job,
            selectedKeywords: ["dbt"],
            selectedSections: ["summary", "skills"],
          },
          noKeyClientFetch
        ),
      (err: unknown) =>
        err instanceof LlmClientError &&
        err.status === 422 &&
        /AI Connection|BYOK/i.test(err.message)
    );
    assert.equal(upstreamCalledWithoutKey, false);

    // 3. Configure encrypted Anthropic BYOK Key in Supabase
    const saveByokRes = await handleSaveByok(
      new NextRequest("http://localhost:3000/api/byok", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "anthropic",
          model: "claude-sonnet-4-5-20250929",
          apiKey: anthropicSecret,
        }),
      }),
      { supabase: userSupabase }
    );
    assert.equal(saveByokRes.status, 200);

    // 4. Stage 1 Generate Resume (allows summary, skills, experience; keeps projects frozen)
    const selectedSections: TailorableSectionKey[] = [
      "summary",
      "skills",
      "experience",
    ];
    let turnCount = 0;

    const byokClientFetch: typeof fetch = async (input, init) => {
      assert.equal(String(input), "/api/tailoring/run");
      const rawBody = String(init?.body ?? "{}");
      const parsedBody = JSON.parse(rawBody) as Record<string, unknown>;
      assert.equal(
        "apiKey" in parsedBody,
        false,
        "Client must NEVER send plaintext apiKey to /api/tailoring/run"
      );

      return handleRunTailoringHarness(
        new NextRequest("http://localhost:3000/api/tailoring/run", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: rawBody,
        }),
        {
          supabase: userSupabase,
          fetchImpl: async (upstreamUrl, upstreamInit) => {
            assert.equal(
              String(upstreamUrl),
              "https://api.anthropic.com/v1/messages"
            );
            assert.equal(
              new Headers(upstreamInit?.headers).get("x-api-key"),
              anthropicSecret
            );
            turnCount += 1;

            if (turnCount === 1) {
              // Initial Generate Resume turn
              return new Response(
                JSON.stringify({
                  content: [
                    {
                      text: `\`\`\`json
{
  "assistantReply": "Tailored your summary, skills, and Konfío bullets to highlight dbt and Snowflake analytics modeling.",
  "summary": "Analytics Engineer with 4+ years building SQL, Python, dbt, Snowflake, and Power BI models for Mexico fintech teams.",
  "skills": ["SQL", "Python", "Power BI", "dbt", "Snowflake", "Excel"],
  "experience": [
    {
      "id": "exp-1",
      "title": "Data Analyst",
      "company": "Konfío",
      "location": "Mexico City, Mexico",
      "startDate": "Jan 2022",
      "endDate": "Present",
      "current": true,
      "bullets": [
        "Built modular dbt and Snowflake models powering weekly credit risk Power BI dashboards for leadership.",
        "Automated Python and SQL ETL scripts reconciling payment batches across Mexico fintech portfolios."
      ]
    },
    {
      "id": "exp-2",
      "title": "Junior BI Analyst",
      "company": "Clip",
      "location": "Mexico City, Mexico",
      "startDate": "Jan 2020",
      "endDate": "Dec 2021",
      "current": false,
      "bullets": [
        "Maintained merchant cohort SQL models and KPI reporting for growth teams."
      ]
    }
  ],
  "projects": [
    {
      "id": "proj-1",
      "name": "Should Be Ignored Because Projects Is Frozen",
      "bullets": ["Do not apply"]
    }
  ]
}
\`\`\``,
                    },
                  ],
                  usage: { input_tokens: 400, output_tokens: 220 },
                }),
                { status: 200, headers: { "Content-Type": "application/json" } }
              );
            }

            // Turn 2: AI Tweak Chat follow-up
            const upstreamReq = JSON.parse(String(upstreamInit?.body ?? "{}")) as {
              messages: Array<{ content: string }>;
            };
            const combinedPrompt = upstreamReq.messages
              .map((m) => m.content)
              .join("\n");
            assert.match(combinedPrompt, /Make the Konfío bullets punchier/i);

            return new Response(
              JSON.stringify({
                content: [
                  {
                    text: `\`\`\`json
{
  "assistantReply": "Tightened your Konfío experience bullets for punchier executive impact.",
  "experience": [
    {
      "id": "exp-1",
      "title": "Data Analyst",
      "company": "Konfío",
      "location": "Mexico City, Mexico",
      "startDate": "Jan 2022",
      "endDate": "Present",
      "current": true,
      "bullets": [
        "Delivered weekly executive credit-risk visibility by architecting modular dbt, Snowflake, and Power BI models.",
        "Streamlined payment batch reconciliation by automating Python and SQL ETL pipelines."
      ]
    },
    {
      "id": "exp-2",
      "title": "Junior BI Analyst",
      "company": "Clip",
      "location": "Mexico City, Mexico",
      "startDate": "Jan 2020",
      "endDate": "Dec 2021",
      "current": false,
      "bullets": [
        "Maintained merchant cohort SQL models and KPI reporting for growth teams."
      ]
    }
  ]
}
\`\`\``,
                  },
                ],
                usage: { input_tokens: 420, output_tokens: 180 },
              }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            );
          },
        }
      );
    };

    const beforeScore = evaluateTailoredResumeScore(
      baseStructured,
      syncStructuredToPaper(baseStructured),
      baseProfile,
      job
    );

    const generated = await runTailoringHarnessClient(
      {
        mode: "quick",
        baseProfile,
        baseStructured,
        job,
        selectedKeywords: ["dbt", "Snowflake"],
        selectedSections,
      },
      byokClientFetch
    );

    assert.equal(turnCount, 1);
    assert.deepEqual(generated.structuredContent.projects, baseStructured.projects);
    assert.ok(generated.structuredContent.skills.includes("dbt"));
    assert.ok(generated.structuredContent.skills.includes("Snowflake"));
    assert.equal(generated.modifiedSections.includes("projects"), false);

    const afterGenScore = evaluateTailoredResumeScore(
      generated.structuredContent,
      generated.content,
      baseProfile,
      job
    );
    assert.ok(
      afterGenScore.score > beforeScore.score,
      `Expected Stage 1 score (${afterGenScore.score}) > baseline (${beforeScore.score})`
    );

    // 5. Stage 2 AI Tweak Chat follow-up turn through unified Tailoring Harness
    const history: TailoringChatMessage[] = [
      {
        id: "msg-1",
        role: "assistant",
        content: generated.assistantReply,
        createdAt: "2026-11-26T00:00:00.000Z",
        updatedSections: generated.modifiedSections,
        scoreAfter: afterGenScore.score,
      },
    ];

    const tweaked = await runTailoringHarnessClient(
      {
        mode: "quick",
        baseProfile: {
          ...baseProfile,
          content: generated.content,
          parsedSkills: generated.structuredContent.skills,
        },
        baseStructured: generated.structuredContent,
        job,
        selectedKeywords: ["dbt", "Snowflake"],
        selectedSections,
        tweakHistory: history,
        tweakInstruction: "Make the Konfío bullets punchier for executive readers.",
      },
      byokClientFetch
    );

    assert.equal(turnCount, 2);
    assert.match(tweaked.assistantReply, /Tightened your Konfío/i);
    assert.match(
      tweaked.structuredContent.experience[0].bullets[0],
      /Delivered weekly executive credit-risk visibility/
    );
    // Summary & skills untouched on tweak turn remain preserved from Stage 1
    assert.equal(
      tweaked.structuredContent.summary,
      generated.structuredContent.summary
    );
    assert.deepEqual(
      tweaked.structuredContent.skills,
      generated.structuredContent.skills
    );
    // Projects remains strictly frozen verbatim from base
    assert.deepEqual(
      tweaked.structuredContent.projects,
      baseStructured.projects
    );
  });
});

test("Slice 4: planUseTailoredCv & commitUseTailoredCv handle <5 save, 5/5 override defaulting to base CV, Active Resume activation, career-only Candidate Profile sync, and ATS Vector PDF export", async () => {
  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, {
    email: "autofill.sync@flowfru.mx",
    createPublicUser: true,
  });
  const supabase = store.asUser(user.id);

  const encryptedPhoneSentinel = {
    v: 1,
    alg: "aes-256-gcm",
    iv: "iv-phone",
    tag: "tag-phone",
    ct: "ct-phone-secret",
  };
  const encryptedAddressSentinel = {
    v: 1,
    alg: "aes-256-gcm",
    iv: "iv-addr",
    tag: "tag-addr",
    ct: "ct-addr-secret",
  };

  // Seed Candidate Profile PII, Citizenship, Apply Scope, and isolated EEO Response
  store.tables.profiles.push({
    id: "profile-row-1",
    user_id: user.id,
    full_name: "Sofía Hernández",
    headline: "Old Headline",
    linkedin: "linkedin.com/in/sofiahernandez",
    city: "Mexico City",
    region: "CDMX",
    country: "Mexico",
    phone_encrypted: encryptedPhoneSentinel,
    address_encrypted: encryptedAddressSentinel,
    primary_citizenship: "MX",
    secondary_citizenship: "ES",
    apply_scope: "specific",
    apply_countries: ["MX", "ES"],
    hide_restricted_citizenship_jobs: true,
    employment_types: ["Full-time"],
    synced_resume_id: null,
    synced_career_json: null,
    languages_json: [],
    created_at: "2026-11-20T00:00:00.000Z",
    updated_at: "2026-11-20T00:00:00.000Z",
  });
  store.tables.eeo_responses.push({
    id: "eeo-row-1",
    user_id: user.id,
    gender_encrypted: { v: 1, alg: "aes-256-gcm", iv: "a", tag: "b", ct: "eeo-gender" },
    race_ethnicity_encrypted: null,
    veteran_status_encrypted: null,
    disability_status_encrypted: null,
    created_at: "2026-11-20T00:00:00.000Z",
    updated_at: "2026-11-20T00:00:00.000Z",
  });

  const baseStructured = makeBaseStructured();
  const job = makeTargetJob();

  // Seed 1 initial Resume Profile (under 5/5 cap)
  const createSeed = await handleCreateResumeProfile(
    new NextRequest("http://localhost:3000/api/resumes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Data Analyst Base",
        targetRole: "Data Analyst",
        structuredContent: baseStructured,
        isActive: true,
      }),
    }),
    { supabase }
  );
  assert.equal(createSeed.status, 201);
  const seedPayload = await createSeed.json();
  const baseProfile = seedPayload.profile;

  const resumesFetch: typeof fetch = async (input, init) => {
    assert.equal(String(input), "/api/resumes");
    return handleCreateResumeProfile(
      new NextRequest("http://localhost:3000/api/resumes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: String(init?.body ?? "{}"),
      }),
      { supabase }
    );
  };

  // Under 5/5 -> no override picker required
  const underCapPlan = planUseTailoredCv({
    profiles: seedPayload.profiles,
    baseProfile,
    job,
  });
  assert.equal(underCapPlan.needsOverridePicker, false);
  assert.match(underCapPlan.defaultCvTitle, /Kavak/);

  const tailoredStructured: StructuredResumeContent = {
    ...baseStructured,
    summary:
      "Senior Analytics Engineer focused on SQL, Python, dbt, and Snowflake models for Kavak.",
    skills: ["SQL", "Python", "Power BI", "dbt", "Snowflake"],
  };
  const tailoredMarkdown = syncStructuredToPaper(tailoredStructured);

  const savedUnderCap = await commitUseTailoredCv(
    {
      name: underCapPlan.defaultCvTitle,
      targetRole: job.title,
      structuredContent: tailoredStructured,
      content: tailoredMarkdown,
    },
    resumesFetch
  );

  assert.equal(savedUnderCap.profiles.length, 2);
  assert.equal(savedUnderCap.activeProfileId, savedUnderCap.profile.id);
  assert.equal(savedUnderCap.profileSynced, true);

  // Verify Candidate Profile synced career fields ONLY — PII, Citizenship, Apply Scope, EEO untouched
  const profileAfterFirstSync = store.tables.profiles.find(
    (p) => p.user_id === user.id
  );
  assert.equal(profileAfterFirstSync?.synced_resume_id, savedUnderCap.profile.id);
  assert.equal(profileAfterFirstSync?.headline, "Senior Analytics Engineer");
  assert.deepEqual(profileAfterFirstSync?.phone_encrypted, encryptedPhoneSentinel);
  assert.deepEqual(profileAfterFirstSync?.address_encrypted, encryptedAddressSentinel);
  assert.equal(profileAfterFirstSync?.primary_citizenship, "MX");
  assert.equal(profileAfterFirstSync?.secondary_citizenship, "ES");
  assert.deepEqual(profileAfterFirstSync?.apply_countries, ["MX", "ES"]);
  assert.equal(
    (store.tables.eeo_responses[0].gender_encrypted as { ct?: string })?.ct,
    "eeo-gender"
  );

  // Fill up to 5/5 Resume Profiles
  let latestProfiles = savedUnderCap.profiles;
  for (let i = 3; i <= 5; i++) {
    const res = await handleCreateResumeProfile(
      new NextRequest("http://localhost:3000/api/resumes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: `Extra Variant ${i}`,
          targetRole: "BI Analyst",
          structuredContent: baseStructured,
        }),
      }),
      { supabase }
    );
    assert.equal(res.status, 201);
    const body = await res.json();
    latestProfiles = body.profiles;
  }
  assert.equal(latestProfiles.length, 5);

  // At 5/5 -> override picker MUST be required and default to baseProfile.id
  const atCapPlan = planUseTailoredCv({
    profiles: latestProfiles,
    baseProfile,
    job,
  });
  assert.equal(atCapPlan.needsOverridePicker, true);
  assert.equal(atCapPlan.defaultOverrideProfileId, baseProfile.id);

  // User confirms overriding the baseProfile slot atomically
  const overridden = await commitUseTailoredCv(
    {
      name: "Sofía — Kavak Final",
      targetRole: job.title,
      structuredContent: {
        ...tailoredStructured,
        skills: ["SQL", "Python", "Power BI", "dbt", "Snowflake", "Airflow"],
      },
      content: syncStructuredToPaper({
        ...tailoredStructured,
        skills: ["SQL", "Python", "Power BI", "dbt", "Snowflake", "Airflow"],
      }),
      overrideProfileId: atCapPlan.defaultOverrideProfileId!,
    },
    resumesFetch
  );

  assert.equal(overridden.profiles.length, 5);
  assert.equal(overridden.overriddenProfileId, baseProfile.id);
  assert.equal(overridden.profile.id, baseProfile.id);
  assert.equal(overridden.activeProfileId, baseProfile.id);
  assert.equal(overridden.profileSynced, true);
  assert.ok(overridden.syncedCareer?.skills.includes("Airflow"));

  // PII / Citizenship / Apply Scope / EEO still completely untouched after override sync
  const profileAfterOverride = store.tables.profiles.find(
    (p) => p.user_id === user.id
  );
  assert.equal(profileAfterOverride?.synced_resume_id, baseProfile.id);
  assert.deepEqual(profileAfterOverride?.phone_encrypted, encryptedPhoneSentinel);
  assert.deepEqual(profileAfterOverride?.address_encrypted, encryptedAddressSentinel);
  assert.equal(profileAfterOverride?.primary_citizenship, "MX");
  assert.equal(profileAfterOverride?.secondary_citizenship, "ES");

  // ATS Vector PDF export produces valid selectable-text PDF from tailored structured CV
  const { doc, fileName } = buildCvPdfExport(
    {
      name: "Sofía — Kavak Final",
      targetRole: job.title,
      content: overridden.profile.content,
      structuredContent: overridden.profile.structuredContent,
      parsedSkills: overridden.profile.parsedSkills,
    },
    {
      company: job.company,
      jobTitle: job.title,
      templateFormat: "name-company-role",
    }
  );
  const pdfOutput = doc.output("arraybuffer");
  assert.ok(pdfOutput.byteLength > 1000, "Generated ATS Vector PDF must be non-empty");
  assert.match(fileName, /Kavak.*\.pdf$/i);
});

test("Slice 5: guardrails reject empty section selection and invalid JSON without fabricating, and preserve factual employer/dates when LLM omits metadata", async () => {
  const baseStructured = makeBaseStructured();
  const baseProfile = makeBaseProfile(baseStructured);
  const job = makeTargetJob();

  // 1. Empty selectedSections rejects before any network call
  let fetchCalled = false;
  await assert.rejects(
    () =>
      runTailoringHarnessClient(
        {
          mode: "quick",
          baseProfile,
          baseStructured,
          job,
          selectedKeywords: [],
          selectedSections: [],
        },
        async () => {
          fetchCalled = true;
          return new Response("{}");
        }
      ),
    /Select at least one section/i
  );
  assert.equal(fetchCalled, false);

  // 2. Non-JSON response throws explicitly (no silent synthetic fallback)
  assert.throws(
    () =>
      parseAndMergeStructuredTailoring(
        "Here are some tips to improve your CV!",
        baseStructured,
        ["summary"]
      ),
    /valid structured JSON/i
  );

  // 3. Partial experience entry from LLM preserves base company, dates, and ID
  const partialExpJson = `\`\`\`json
{
  "assistantReply": "Rewrote your Konfío bullets for stronger ATS clarity.",
  "experience": [
    {
      "id": "exp-1",
      "title": "Data Analyst",
      "bullets": [
        "Engineered weekly SQL and Power BI credit risk dashboards for executive leadership."
      ]
    },
    {
      "id": "exp-2",
      "title": "Junior BI Analyst",
      "bullets": [
        "Maintained merchant cohort SQL queries for growth teams."
      ]
    }
  ]
}
\`\`\``;

  const merged = parseAndMergeStructuredTailoring(
    partialExpJson,
    baseStructured,
    ["experience"]
  );
  assert.equal(merged.structuredContent.experience[0].id, "exp-1");
  assert.equal(merged.structuredContent.experience[0].company, "Konfío");
  assert.equal(merged.structuredContent.experience[0].startDate, "Jan 2022");
  assert.equal(merged.structuredContent.experience[0].endDate, "Present");
  assert.equal(merged.structuredContent.experience[0].current, true);
  assert.match(
    merged.structuredContent.experience[0].bullets[0],
    /Engineered weekly SQL/
  );
  assert.deepEqual(merged.structuredContent.summary, baseStructured.summary);
  assert.deepEqual(merged.structuredContent.skills, baseStructured.skills);
});

test("Dashboard loader preserves Candidate Profile candidateLanguages for TailoringSessionDrawer preview and ATS Vector PDF export", async () => {
  const { loadDashboardData } = await import("../src/lib/dashboard-loader");
  const { projectLanguagesForResume } = await import("../src/lib/structured-resume");
  const { PDFParse } = await import("pdf-parse");

  const store = createInMemorySupabaseStore();
  const user = seedAuthUser(store, {
    email: "drawer-lang@example.com",
    createPublicUser: true,
  });

  store.tables.profiles.push({
    id: "prof-drawer-lang-1",
    user_id: user.id,
    full_name: "Sofía Hernández",
    headline: "Senior Data Analyst",
    city: "Mexico City",
    region: "CDMX",
    country: "Mexico",
    linkedin: null,
    phone_encrypted: null,
    address_encrypted: null,
    primary_citizenship: "MX",
    secondary_citizenship: null,
    apply_scope: "specific",
    apply_countries: ["MX"],
    hide_restricted_citizenship_jobs: false,
    employment_types: [],
    languages_json: [
      {
        id: "lang-es",
        language: "Spanish",
        general: "Native",
        reading: "Native",
        speaking: "Native",
        writing: "Native",
      },
      {
        id: "lang-en",
        language: "English",
        general: "C1",
        reading: "C2",
        speaking: "B2",
        writing: "C1",
      },
    ],
    synced_resume_id: null,
    synced_career_json: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });

  const dashboard = await loadDashboardData(store.asUser(user.id) as never);
  assert.equal(dashboard.candidateLanguages.length, 2);
  assert.equal(dashboard.candidateLanguages[0].language, "Spanish");
  assert.equal(dashboard.candidateLanguages[1].language, "English");
  assert.equal(dashboard.candidateLanguages[1].reading, "C2");

  // Projected languages expose concise Language (General) for PaperResumeCanvas
  const projected = projectLanguagesForResume(dashboard.candidateLanguages);
  assert.deepEqual(projected, [
    { language: "Spanish", general: "Native" },
    { language: "English", general: "C1" },
  ]);

  // TailoringSessionDrawer PDF export includes projected Language (General) without leaking per-skill overrides
  const baseStructured = makeBaseStructured();
  const { doc } = buildCvPdfExport(
    {
      name: "Sofía — Kavak",
      targetRole: "Senior Analytics Engineer",
      content: syncStructuredToPaper(baseStructured),
      structuredContent: baseStructured,
      parsedSkills: baseStructured.skills,
    },
    {
      candidateName: baseStructured.contact.fullName,
      company: "Kavak",
      jobTitle: "Senior Analytics Engineer",
      candidateLanguages: dashboard.candidateLanguages,
    }
  );
  const pdfBytes = Buffer.from(doc.output("arraybuffer"));
  const parsedPdf = new PDFParse({ data: pdfBytes });
  const textResult = await parsedPdf.getText();
  await parsedPdf.destroy();

  assert.ok(textResult.text.includes("Spanish (Native)"));
  assert.ok(textResult.text.includes("English (C1)"));
  assert.equal(textResult.text.includes("C2"), false);

  // Guest preview returns empty candidateLanguages
  const guestData = await loadDashboardData(store.asAnon() as never);
  assert.deepEqual(guestData.candidateLanguages, []);
});
