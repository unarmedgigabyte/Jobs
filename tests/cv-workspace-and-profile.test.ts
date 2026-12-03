import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {
  getCvRowMenuActions,
  buildParsedCvCreatePayload,
  syncStructuredToPaper,
  syncPaperToStructured,
  buildCvPdfExport,
} from "../src/lib/cv-workspace";
import {
  buildProfileEditHref,
  summarizeSyncedCareer,
  formatApplyScopeSummary,
  formatEmploymentTypesSummary,
} from "../src/lib/profile-view";
import {
  handleCreateResumeProfile,
  handleDeleteResumeProfile,
  handleListResumeProfiles,
  handleSyncResumeToProfile,
  handleUpdateResumeProfile,
} from "../src/lib/resume-profiles-handler";
import {
  loadCandidateProfileAndEeo,
  updateCandidateProfile,
} from "../src/lib/profile-service";
import { decryptField, isEncryptedField } from "../src/lib/encryption";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
} from "./helpers/in-memory-supabase";
import type { CloudResumeProfile } from "../src/lib/types";
import type { ParsedCvResult } from "../src/lib/cv-parser";

function makeProfile(overrides: Partial<CloudResumeProfile> = {}): CloudResumeProfile {
  return {
    id: "res-1",
    name: "Sofía Garza — Data Analyst",
    targetRole: "Senior Data Analyst",
    content: "# Sofía Garza\n## Technical Skills\n- SQL, Python\n",
    structuredContent: {
      contact: {
        fullName: "Sofía Garza",
        email: "sofia@example.com",
        phone: "+52 55 1111 2222",
        location: "Mexico City, Mexico",
      },
      summary: "Senior Data Analyst specializing in SQL and dbt.",
      skills: ["SQL", "Python", "dbt"],
      experience: [
        {
          id: "exp-1",
          title: "Senior Data Analyst",
          company: "Konfío",
          location: "Mexico City",
          startDate: "Jan 2022",
          endDate: "Present",
          current: true,
          bullets: ["Built revenue attribution pipeline in dbt and BigQuery."],
        },
      ],
      education: [
        {
          id: "edu-1",
          school: "ITESM",
          degree: "B.S.",
          field: "Data Science",
          startDate: "2016",
          endDate: "2020",
        },
      ],
      projects: [],
    },
    parsedSkills: ["SQL", "Python", "dbt"],
    isActive: true,
    isMaster: true,
    createdAt: "2026-01-10T12:00:00.000Z",
    updatedAt: "2026-02-15T18:30:00.000Z",
    ...overrides,
  };
}

test("getCvRowMenuActions disables 'Use as primary' only on the Active Resume and exposes all 5 canonical actions", () => {
  const activeProfile = makeProfile({ id: "res-1", isActive: true });
  const secondaryProfile = makeProfile({ id: "res-2", isActive: false });

  const activeActions = getCvRowMenuActions(activeProfile, "res-1");
  assert.deepEqual(
    activeActions.map((a) => ({ id: a.id, label: a.label, disabled: a.disabled })),
    [
      { id: "use_as_primary", label: "Use as primary", disabled: true },
      { id: "edit_resume_info", label: "Edit resume info", disabled: false },
      { id: "update_to_profile", label: "Update to profile", disabled: false },
      { id: "export_pdf", label: "Export PDF", disabled: false },
      { id: "delete", label: "Delete", disabled: false },
    ]
  );

  const secondaryActions = getCvRowMenuActions(secondaryProfile, "res-1");
  const primaryAction = secondaryActions.find((a) => a.id === "use_as_primary");
  assert.ok(primaryAction);
  assert.equal(primaryAction.disabled, false);
});

test("buildParsedCvCreatePayload converts parsed PDF/DOCX structuredContent into a Resume Profile payload", () => {
  const parsed: ParsedCvResult = {
    fullName: "Carlos Méndez",
    email: "carlos@example.com",
    phone: "+52 55 2222 3333",
    location: "Monterrey, Mexico",
    summary: "Analytics Engineer focused on Snowflake and Python.",
    skills: ["SQL", "Python", "Snowflake", "C++"],
    workHistory: ["Analytics Engineer — Kavak (2021 - Present)"],
    education: ["B.S. Computer Science — UNAM (2015 - 2019)"],
    experienceEntries: [
      {
        id: "exp-1",
        title: "Analytics Engineer",
        company: "Kavak",
        location: "Monterrey",
        startDate: "2021",
        endDate: "Present",
        current: true,
        bullets: ["Owned dbt transformation layer."],
      },
    ],
    educationEntries: [
      {
        id: "edu-1",
        school: "UNAM",
        degree: "B.S.",
        field: "Computer Science",
        startDate: "2015",
        endDate: "2019",
      },
    ],
    projectEntries: [],
    certificationEntries: [],
    languageProficiencies: [],
    structuredContent: {
      contact: {
        fullName: "Carlos Méndez",
        email: "carlos@example.com",
        phone: "+52 55 2222 3333",
        location: "Monterrey, Mexico",
      },
      summary: "Analytics Engineer focused on Snowflake and Python.",
      skills: ["SQL", "Python", "Snowflake", "C++"],
      experience: [
        {
          id: "exp-1",
          title: "Analytics Engineer",
          company: "Kavak",
          location: "Monterrey",
          startDate: "2021",
          endDate: "Present",
          current: true,
          bullets: ["Owned dbt transformation layer."],
        },
      ],
      education: [
        {
          id: "edu-1",
          school: "UNAM",
          degree: "B.S.",
          field: "Computer Science",
          startDate: "2015",
          endDate: "2019",
        },
      ],
      projects: [],
    },
    rawText: "Carlos Méndez...",
  };

  const firstPayload = buildParsedCvCreatePayload(parsed, "carlos_mendez_cv.pdf", 0);
  assert.equal(firstPayload.name, "carlos_mendez_cv");
  assert.equal(firstPayload.targetRole, "Analytics Engineer");
  assert.equal(firstPayload.isActive, true);
  assert.equal(firstPayload.structuredContent.experience.length, 1);
  assert.equal(firstPayload.structuredContent.experience[0].company, "Kavak");
  assert.ok(firstPayload.content.includes("## Professional Experience"));
  assert.deepEqual(firstPayload.parsedSkills, ["SQL", "Python", "Snowflake", "C++"]);

  const secondPayload = buildParsedCvCreatePayload(parsed, "Carlos_V2.DOCX", 2);
  assert.equal(secondPayload.name, "Carlos_V2");
  assert.equal(secondPayload.isActive, false);
});

test("bidirectional structured <-> paper sync preserves edits and entry IDs", () => {
  const profile = makeProfile();
  const initialStructured = profile.structuredContent!;

  const paperMarkdown = syncStructuredToPaper(initialStructured);
  assert.ok(paperMarkdown.includes("# Sofía Garza"));
  assert.ok(paperMarkdown.includes("### Senior Data Analyst | Konfío"));
  assert.ok(paperMarkdown.includes("Built revenue attribution pipeline in dbt and BigQuery."));

  // Simulate direct click-to-edit on the paper canvas
  const editedMarkdown = paperMarkdown.replace(
    "Built revenue attribution pipeline in dbt and BigQuery.",
    "Led revenue attribution pipeline in dbt, Airflow, and BigQuery (35% faster SLA)."
  );

  const syncedBack = syncPaperToStructured(editedMarkdown, initialStructured);
  assert.equal(syncedBack.contact.fullName, "Sofía Garza");
  assert.equal(syncedBack.experience.length, 1);
  assert.equal(syncedBack.experience[0].id, "exp-1");
  assert.equal(syncedBack.experience[0].company, "Konfío");
  assert.equal(
    syncedBack.experience[0].bullets[0],
    "Led revenue attribution pipeline in dbt, Airflow, and BigQuery (35% faster SLA)."
  );
  assert.equal(syncedBack.education[0].id, "edu-1");
});

test("buildCvPdfExport generates selectable-text ATS Vector PDF from structured Resume Profile", () => {
  const profile = makeProfile();
  const { doc, fileName } = buildCvPdfExport(profile);

  assert.equal(fileName, "Sofía Garza — Data Analyst - Senior Data Analyst - Resume.pdf");
  const pdfText = doc.output("datauristring");
  assert.ok(pdfText.startsWith("data:application/pdf;"));
  const rawPdf = doc.output();
  assert.ok(rawPdf.includes("Konf"));
  assert.ok(rawPdf.includes("SQL, Python, dbt"));
});

test("profile-view helpers format edit link, Apply Scope summary, Employment Types, and Synced Career stats", () => {
  assert.equal(buildProfileEditHref("res-abc-123"), "/cv-customizer?profileId=res-abc-123");
  assert.equal(buildProfileEditHref(null), "/cv-customizer");
  assert.equal(buildProfileEditHref(""), "/cv-customizer");

  assert.deepEqual(formatApplyScopeSummary("worldwide", ["MX"]), {
    label: "Worldwide (all countries)",
    flagCodes: ["Worldwide"],
    isWorldwide: true,
  });
  assert.deepEqual(formatApplyScopeSummary("specific", ["MX"]), {
    label: "Mexico",
    flagCodes: ["MX"],
    isWorldwide: false,
  });
  assert.deepEqual(formatApplyScopeSummary("specific", ["MX", "US", "ES"]), {
    label: "Mexico, United States +1 more",
    flagCodes: ["MX", "US", "ES"],
    isWorldwide: false,
  });

  assert.equal(formatEmploymentTypesSummary([]), "Select employment types");
  assert.equal(formatEmploymentTypesSummary(["Full-time"]), "Full-time");
  assert.equal(
    formatEmploymentTypesSummary(["Full-time", "Contract"]),
    "Full-time, Contract"
  );
  assert.equal(
    formatEmploymentTypesSummary(["Full-time", "Part-time", "Contract"]),
    "Full-time, Part-time +1 more"
  );

  const emptySummary = summarizeSyncedCareer(null);
  assert.equal(emptySummary.hasContent, false);
  assert.equal(emptySummary.experienceCount, 0);

  const populatedSummary = summarizeSyncedCareer({
    headline: "Senior Data Analyst",
    summary: "Analytics leader.",
    skills: ["SQL", "dbt"],
    experience: [
      {
        id: "exp-1",
        title: "Senior Data Analyst",
        company: "Konfío",
        location: "CDMX",
        startDate: "2022",
        endDate: "Present",
        current: true,
        bullets: ["Built models"],
      },
    ],
    education: [
      {
        id: "edu-1",
        school: "ITESM",
        degree: "B.S.",
        field: "Data Science",
        startDate: "2016",
        endDate: "2020",
      },
    ],
    projects: [
      {
        id: "proj-1",
        name: "Churn Radar",
        bullets: ["Reduced churn by 12%"],
      },
    ],
  });
  assert.equal(populatedSummary.hasContent, true);
  assert.equal(populatedSummary.skillsCount, 2);
  assert.equal(populatedSummary.experienceCount, 1);
  assert.equal(populatedSummary.educationCount, 1);
  assert.equal(populatedSummary.projectsCount, 1);
});

function withMasterKey<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = process.env.ENCRYPTION_MASTER_KEY;
  process.env.ENCRYPTION_MASTER_KEY = key;
  return fn().finally(() => {
    if (prev === undefined) {
      delete process.env.ENCRYPTION_MASTER_KEY;
    } else {
      process.env.ENCRYPTION_MASTER_KEY = prev;
    }
  });
}

function makeFormData(entries: Record<string, string | string[]>): FormData {
  const form = new FormData();
  for (const [k, v] of Object.entries(entries)) {
    if (Array.isArray(v)) {
      for (const item of v) form.append(k, item);
    } else {
      form.set(k, v);
    }
  }
  return form;
}

test("CV table workflow: set primary, career-only profile sync, PDF export, delete auto-promotion, and empty state", async () => {
  const key = randomBytes(32).toString("base64");
  await withMasterKey(key, async () => {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "valeria.cruz@example.com",
      createPublicUser: true,
    });
    const supabase = store.asUser(user.id);

    // Seed Candidate Profile with encrypted PII, dual citizenship, Apply Scope, and isolated EEO
    await updateCandidateProfile(
      makeFormData({
        fullName: "Valeria Cruz",
        address: "Av. Reforma 500, CDMX",
        city: "Mexico City",
        region: "CDMX",
        country: "Mexico",
        phone: "+52 55 9876 5432",
        headline: "Data Analyst",
        linkedin: "https://linkedin.com/in/valeriacruz",
        primaryCitizenship: "MX",
        secondaryCitizenship: "ES",
        applyScope: "specific",
        applyCountries: "MX,ES",
        hideRestrictedCitizenshipJobs: "on",
        employmentTypes: ["Full-time", "Contract"],
        gender: "Female",
        raceEthnicity: "Hispanic or Latino",
        veteranStatus: "I am not a veteran",
        disabilityStatus: "No, I do not have a disability",
      }),
      { supabase }
    );

    // Create 2 structured Resume Profiles
    const create1 = await handleCreateResumeProfile(
      new Request("http://localhost:3000/api/resumes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Data Analyst Master",
          targetRole: "Data Analyst",
          structuredContent: makeProfile().structuredContent,
        }),
      }),
      { supabase }
    );
    assert.equal(create1.status, 201);
    const cv1 = ((await create1.json()) as { profile: CloudResumeProfile }).profile;
    assert.equal(cv1.isActive, true);

    const create2 = await handleCreateResumeProfile(
      new Request("http://localhost:3000/api/resumes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Analytics Engineer CDMX",
          targetRole: "Staff Analytics Engineer",
          structuredContent: {
            contact: {
              fullName: "Valeria Cruz",
              email: "valeria@example.com",
              phone: "+52 55 0000 0000",
              location: "Mexico City, Mexico",
            },
            summary: "Staff Analytics Engineer driving dbt and Snowflake reliability.",
            skills: ["dbt", "Snowflake", "Python", "Airflow"],
            experience: [
              {
                id: "exp-ae-1",
                title: "Staff Analytics Engineer",
                company: "Clara",
                location: "Mexico City",
                startDate: "2023",
                endDate: "Present",
                current: true,
                bullets: ["Architected multi-country credit data warehouse."],
              },
            ],
            education: [
              {
                id: "edu-ae-1",
                school: "UNAM",
                degree: "B.S.",
                field: "Applied Mathematics",
                startDate: "2015",
                endDate: "2019",
              },
            ],
            projects: [
              {
                id: "proj-ae-1",
                name: "OpenMetrics MX",
                role: "Author",
                startDate: "2024",
                endDate: "2025",
                bullets: ["Published open-source dbt macros for LATAM finance."],
              },
            ],
          },
        }),
      }),
      { supabase }
    );
    assert.equal(create2.status, 201);
    const cv2 = ((await create2.json()) as { profile: CloudResumeProfile }).profile;
    assert.equal(cv2.isActive, false);

    // 1. Use as primary on CV 2
    const activateRes = await handleUpdateResumeProfile(
      new Request(`http://localhost:3000/api/resumes/${cv2.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: true }),
      }),
      cv2.id,
      { supabase }
    );
    assert.equal(activateRes.status, 200);
    const activated = (await activateRes.json()) as {
      activeProfileId: string | null;
      profiles: CloudResumeProfile[];
    };
    assert.equal(activated.activeProfileId, cv2.id);

    // Menu reflects new Active Resume
    assert.equal(
      getCvRowMenuActions(cv2, activated.activeProfileId)[0].disabled,
      true
    );
    assert.equal(
      getCvRowMenuActions(cv1, activated.activeProfileId)[0].disabled,
      false
    );

    // 2. Update to profile (career-only sync)
    const syncRes = await handleSyncResumeToProfile(
      new Request(`http://localhost:3000/api/resumes/${cv2.id}/sync-profile`, {
        method: "POST",
      }),
      cv2.id,
      { supabase }
    );
    assert.equal(syncRes.status, 200);

    // Verify synced autofill preview is loaded on Profile while encrypted PII, Citizenship, Apply Scope, EEO are untouched
    const profileView = await loadCandidateProfileAndEeo({ supabase });
    assert.ok(profileView);
    assert.equal(profileView.profile.syncedResumeId, cv2.id);
    assert.equal(profileView.profile.headline, "Staff Analytics Engineer");
    assert.equal(profileView.profile.syncedCareer?.experience[0].company, "Clara");
    assert.equal(profileView.profile.syncedCareer?.projects[0].name, "OpenMetrics MX");
    assert.deepEqual(profileView.profile.syncedCareer?.skills, [
      "dbt",
      "Snowflake",
      "Python",
      "Airflow",
    ]);
    // Untouched PII, Citizenship, Apply Scope, Employment Types, and EEO
    assert.equal(profileView.profile.phone, "+52 55 9876 5432");
    assert.equal(profileView.profile.address, "Av. Reforma 500, CDMX");
    assert.equal(profileView.profile.primaryCitizenship, "MX");
    assert.equal(profileView.profile.secondaryCitizenship, "ES");
    assert.deepEqual(profileView.profile.applyCountries, ["MX", "ES"]);
    assert.deepEqual(profileView.profile.employmentTypes, ["Full-time", "Contract"]);
    assert.equal(profileView.eeo.gender, "Female");
    assert.ok(isEncryptedField(store.tables.profiles[0].phone_encrypted));
    assert.equal(decryptField(store.tables.profiles[0].phone_encrypted), "+52 55 9876 5432");

    // 3. Export PDF from CV 2
    const activeCv = activated.profiles.find((p) => p.id === cv2.id)!;
    const exported = buildCvPdfExport(activeCv);
    assert.equal(
      exported.fileName,
      "Analytics Engineer CDMX - Staff Analytics Engineer - Resume.pdf"
    );
    assert.ok(exported.doc.output().includes("Clara"));

    // 4. Delete Active Resume (cv2) -> auto-promotes cv1
    const delActiveRes = await handleDeleteResumeProfile(
      new Request(`http://localhost:3000/api/resumes/${cv2.id}`, {
        method: "DELETE",
      }),
      cv2.id,
      { supabase }
    );
    assert.equal(delActiveRes.status, 200);
    const afterFirstDelete = (await delActiveRes.json()) as {
      profiles: CloudResumeProfile[];
      activeProfileId: string | null;
    };
    assert.equal(afterFirstDelete.profiles.length, 1);
    assert.equal(afterFirstDelete.activeProfileId, cv1.id);
    assert.equal(afterFirstDelete.profiles[0].isActive, true);

    // 5. Delete last Resume Profile (cv1) -> clean empty state
    const delLastRes = await handleDeleteResumeProfile(
      new Request(`http://localhost:3000/api/resumes/${cv1.id}`, {
        method: "DELETE",
      }),
      cv1.id,
      { supabase }
    );
    assert.equal(delLastRes.status, 200);
    const afterLastDelete = (await delLastRes.json()) as {
      profiles: CloudResumeProfile[];
      activeProfileId: string | null;
    };
    assert.deepEqual(afterLastDelete.profiles, []);
    assert.equal(afterLastDelete.activeProfileId, null);

    // Reload list confirms clean empty state
    const listRes = await handleListResumeProfiles(
      new Request("http://localhost:3000/api/resumes"),
      { supabase }
    );
    const listed = (await listRes.json()) as {
      profiles: CloudResumeProfile[];
      activeProfileId: string | null;
    };
    assert.deepEqual(listed.profiles, []);
    assert.equal(listed.activeProfileId, null);
  });
});

test("Profile form save preserves synced autofill preview, supports worldwide Apply Scope, and clears removed Secondary Citizenship", async () => {
  const key = randomBytes(32).toString("base64");
  await withMasterKey(key, async () => {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "mateo.silva@example.com",
      createPublicUser: true,
    });
    const supabase = store.asUser(user.id);

    // Create CV and sync it to Profile
    const createRes = await handleCreateResumeProfile(
      new Request("http://localhost:3000/api/resumes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Mateo CV",
          targetRole: "Data Engineer",
          structuredContent: makeProfile().structuredContent,
        }),
      }),
      { supabase }
    );
    const cv = ((await createRes.json()) as { profile: CloudResumeProfile }).profile;
    await handleSyncResumeToProfile(
      new Request(`http://localhost:3000/api/resumes/${cv.id}/sync-profile`, {
        method: "POST",
      }),
      cv.id,
      { supabase }
    );

    // Save Profile form with Worldwide Apply Scope, Employment Types dropdown, and removed secondaryCitizenship
    await updateCandidateProfile(
      makeFormData({
        fullName: "Mateo Silva",
        address: "Condesa 123, CDMX",
        city: "Mexico City",
        region: "Ciudad de México",
        country: "Mexico",
        phone: "+52 55 1010 2020",
        headline: "Senior Data Engineer",
        linkedin: "https://linkedin.com/in/mateosilva",
        primaryCitizenship: "MX",
        secondaryCitizenship: "",
        applyScope: "worldwide",
        applyCountries: "MX",
        employmentTypes: ["Full-time", "Internship"],
        gender: "",
        raceEthnicity: "",
        veteranStatus: "",
        disabilityStatus: "",
      }),
      { supabase }
    );

    const loaded = await loadCandidateProfileAndEeo({ supabase });
    assert.ok(loaded);
    assert.equal(loaded.profile.fullName, "Mateo Silva");
    assert.equal(loaded.profile.applyScope, "worldwide");
    assert.equal(loaded.profile.secondaryCitizenship, "");
    assert.deepEqual(loaded.profile.employmentTypes, ["Full-time", "Internship"]);
    assert.equal(loaded.profile.syncedResumeId, cv.id);
    assert.equal(loaded.profile.syncedCareer?.experience[0].company, "Konfío");
    assert.equal(buildProfileEditHref(loaded.profile.syncedResumeId), `/cv-customizer?profileId=${cv.id}`);
  });
});
