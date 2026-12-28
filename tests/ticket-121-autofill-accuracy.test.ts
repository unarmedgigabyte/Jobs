import test from "node:test";
import assert from "node:assert/strict";
import { createAutofillSession } from "../extension/lib/autofill-engine.js";
import { CEFR_LEVELS, BOOLEAN_YES_NO, normalizedMatch } from "../extension/lib/normalize.js";
import { selectCustomDropdownOption } from "../extension/lib/main-world-bridge.js";
import { MockDocument, MockElement, el } from "./helpers/synthetic-dom";

test("Ticket #121 Slice 1: Work Experience Job Title maps strictly from career.experience[i].title and never falls back to target_role or profile.headline", async () => {
  // 1. Workday Work Experience form with distinct profile.headline (target_role) vs actual experience titles
  const wdDoc = new MockDocument("https://fortrea.wd1.myworkdayjobs.com/en-US/Careers/job/Principal-AI-Architect/apply");

  const expBlock0 = el("div", { "data-automation-id": "workExperience-1" }, [
    el("input", {
      id: "exp0-title",
      type: "text",
      "data-automation-id": "jobTitle",
      "aria-label": "Job Title",
    }),
    el("input", {
      id: "exp0-company",
      type: "text",
      "data-automation-id": "company",
      "aria-label": "Company",
    }),
    el("input", {
      id: "exp0-location",
      type: "text",
      "data-automation-id": "location",
      "aria-label": "Location",
    }),
  ]);

  const expBlock1 = el("div", { "data-automation-id": "workExperience-2" }, [
    el("input", {
      id: "exp1-title",
      type: "text",
      "data-automation-id": "jobTitle",
      "aria-label": "Job Title",
    }),
    el("input", {
      id: "exp1-company",
      type: "text",
      "data-automation-id": "company",
      "aria-label": "Company",
    }),
  ]);

  const workExpSection = el(
    "div",
    { "data-automation-id": "workExperienceSection" },
    [expBlock0, expBlock1]
  );
  wdDoc.body.appendChild(
    el("form", { "data-automation-id": "applyFlowPage" }, [workExpSection])
  );

  const profilePayload = {
    profile: {
      fullName: "Sofia Garza",
      headline: "Principal AI Architect", // target_role of the job being applied to
      city: "Mexico City",
      region: "CDMX",
      country: "Mexico",
      syncedCareer: {
        headline: "Principal AI Architect",
        experience: [
          {
            title: "Senior Clinical Data Analyst",
            company: "Fortrea",
            location: "Monterrey, Mexico",
            startDate: "2022-03",
            endDate: "Present",
            current: true,
          },
          {
            title: "Biostatistician II",
            company: "IQVIA",
            location: "Guadalajara, Mexico",
            startDate: "2019-06",
            endDate: "2022-02",
            current: false,
          },
        ],
      },
    },
    activeResume: {
      id: "res-1",
      name: "Tailored CV",
      targetRole: "Principal AI Architect",
    },
  };

  const session = createAutofillSession({ doc: wdDoc, url: wdDoc.location.href });
  const res = await session.fillStandardFieldsAsync(profilePayload);
  assert.equal(res.ok, true);

  const title0 = wdDoc.getElementById("exp0-title")!;
  const company0 = wdDoc.getElementById("exp0-company")!;
  const location0 = wdDoc.getElementById("exp0-location")!;
  const title1 = wdDoc.getElementById("exp1-title")!;
  const company1 = wdDoc.getElementById("exp1-company")!;

  assert.equal(
    title0.value,
    "Senior Clinical Data Analyst",
    "Work Experience #1 Job Title must strictly use career.experience[0].title, never target_role/headline"
  );
  assert.equal(company0.value, "Fortrea");
  assert.equal(location0.value, "Monterrey, Mexico");
  assert.equal(
    title1.value,
    "Biostatistician II",
    "Work Experience #2 Job Title must strictly use career.experience[1].title"
  );
  assert.equal(company1.value, "IQVIA");

  // 2. When career.experience has no entry or empty title, Job Title MUST remain empty (never fall back to profile.headline / target_role)
  const emptyExpDoc = new MockDocument("https://fortrea.wd1.myworkdayjobs.com/en-US/Careers/job/apply");
  const standaloneJobTitle = el("input", {
    id: "standalone-job-title",
    type: "text",
    "data-automation-id": "jobTitle",
    "aria-label": "Job Title",
  });
  emptyExpDoc.body.appendChild(
    el("form", { "data-automation-id": "applyFlowPage" }, [standaloneJobTitle])
  );

  const emptyExpSession = createAutofillSession({
    doc: emptyExpDoc,
    url: emptyExpDoc.location.href,
  });
  await emptyExpSession.fillStandardFieldsAsync({
    profile: {
      headline: "Target Job Role Should Never Leak",
      syncedCareer: {
        headline: "Target Job Role Should Never Leak",
        experience: [],
      },
    },
  });
  assert.equal(
    standaloneJobTitle.value,
    "",
    "Job Title must stay empty when career.experience has no title rather than falling back to profile.headline"
  );

  // 3. Explicit profile Headline field (e.g. Workable) still uses profile.headline
  const workableDoc = new MockDocument("https://apply.workable.com/clip/j/123/apply/");
  const wkHeadline = el("input", {
    "data-ui": "headline",
    name: "headline",
    type: "text",
  });
  workableDoc.body.appendChild(
    el("form", { "data-ui": "application-form" }, [wkHeadline])
  );
  const wkSession = createAutofillSession({
    doc: workableDoc,
    url: workableDoc.location.href,
  });
  await wkSession.fillStandardFieldsAsync(profilePayload);
  assert.equal(wkHeadline.value, "Principal AI Architect");
});

test("Ticket #121 Slice 2: async Degree and Field of Study dropdowns use Workday search+Enter, progressive fallback, hierarchical leaf selection, and tier-safe synonym/fuzzy matching", async () => {
  // 1. Degree subtype preference & tier safety on Workday <button> dropdown + native <select>
  const wdDoc = new MockDocument("https://fortrea.wd1.myworkdayjobs.com/en-US/Careers/job/apply");

  // Workday Degree button dropdown (lists BA before BS — candidate has "B.S.", should pick BS!)
  const degreeWrapper = el("div", { "data-automation-id": "formField-degree" });
  const degreeBtn = el("button", {
    id: "wd-degree-btn",
    type: "button",
    "data-automation-id": "degree",
    "aria-haspopup": "listbox",
    textContent: "Select One",
  });
  let degreePopup: ReturnType<typeof el> | null = null;
  degreeBtn.addEventListener("click", () => {
    if (degreePopup) return;
    setTimeout(() => {
      degreePopup = el("div", { role: "listbox", "data-automation-id": "activeListContainer" });
      for (const label of [
        "Associate of Science (A.S.)",
        "Bachelor of Arts (B.A.)",
        "Bachelor of Science (B.S.)",
        "Master of Science (M.S.)",
      ]) {
        const opt = el("div", {
          role: "option",
          "data-automation-id": "promptOption",
          textContent: label,
        });
        opt.addEventListener("click", () => {
          degreeBtn.textContent = label;
          degreeBtn.innerText = label;
          if (degreePopup) degreePopup.hidden = true;
        });
        degreePopup.appendChild(opt);
      }
      wdDoc.body.appendChild(degreePopup);
    }, 20);
  });
  degreeWrapper.appendChild(degreeBtn);

  // Workday Field of Study searchable prompt inside formField-fieldOfStudy (NO aria-label on searchBox!)
  const fosWrapper = el("div", { "data-automation-id": "formField-fieldOfStudy" });
  const fosMulti = el("div", { "data-automation-id": "multiSelectContainer" });
  const fosSearch = el("input", {
    id: "wd-fos-search",
    type: "text",
    role: "combobox",
    "data-automation-id": "searchBox",
  });
  fosMulti.appendChild(fosSearch);
  fosWrapper.appendChild(fosMulti);

  const fosSearchQueries: string[] = [];
  let fosPopup: ReturnType<typeof el> | null = null;
  fosSearch.addEventListener("keydown", (evt) => {
    if (evt.key === "Enter") {
      const q = fosSearch.value.trim();
      fosSearchQueries.push(q);
      if (fosPopup) {
        fosPopup.hidden = true;
      }
      setTimeout(() => {
        fosPopup = el("div", { role: "listbox", "data-automation-id": "activeListContainer" });
        // Only returns options when searched with expanded "Computer Science" stem (not raw "CS (Minor in Math)")
        if (/computer\s*science/i.test(q) && !/minor/i.test(q)) {
          const opt = el("div", {
            "data-automation-id": "promptOption",
            textContent: "Computer & Information Sciences",
          });
          opt.addEventListener("click", () => {
            fosMulti.appendChild(
              el("div", {
                "data-automation-id": "selectedItem",
                textContent: "Computer & Information Sciences",
              })
            );
            fosSearch.value = "";
            if (fosPopup) fosPopup.hidden = true;
          });
          fosPopup.appendChild(opt);
        }
        wdDoc.body.appendChild(fosPopup);
      }, 25);
    }
  });

  const eduBlock = el("div", { "data-automation-id": "education-1" }, [
    degreeWrapper,
    fosWrapper,
  ]);
  wdDoc.body.appendChild(
    el("form", { "data-automation-id": "applyFlowPage" }, [
      el("div", { "data-automation-id": "educationSection" }, [eduBlock]),
    ])
  );

  const wdSession = createAutofillSession({ doc: wdDoc, url: wdDoc.location.href });
  const wdRes = await wdSession.fillStandardFieldsAsync(
    {
      profile: {
        syncedCareer: {
          education: [
            {
              school: "ITESM",
              degree: "B.S.",
              field: "CS (Minor in Math)",
            },
          ],
        },
      },
    },
    { comboboxTimeoutMs: 180 }
  );
  assert.equal(wdRes.ok, true);
  assert.equal(
    degreeBtn.textContent,
    "Bachelor of Science (B.S.)",
    "B.S. must prefer Bachelor of Science over Bachelor of Arts"
  );
  assert.ok(
    fosSearchQueries.some((q) => /computer\s*science/i.test(q)),
    `Field of Study prompt must expand abbreviation CS and press Enter (queries: ${JSON.stringify(fosSearchQueries)})`
  );
  const fosPills = fosMulti.querySelectorAll('[data-automation-id="selectedItem"]');
  assert.equal(fosPills.length, 1, "Field of Study must commit matched selectedItem pill");
  assert.equal(fosPills[0].textContent, "Computer & Information Sciences");

  // 2. Progressive fallback + hierarchical promptLeafNode selection on Workday Field of Study
  const progDoc = new MockDocument("https://fortrea.wd1.myworkdayjobs.com/en-US/Careers/job/apply");
  const progMulti = el("div", { "data-automation-id": "multiSelectContainer" });
  const progSearch = el("input", {
    type: "text",
    role: "combobox",
    "data-automation-id": "searchBox",
  });
  progMulti.appendChild(progSearch);
  const progQueries: string[] = [];
  let progPopup: ReturnType<typeof el> | null = null;

  progSearch.addEventListener("keydown", (evt) => {
    if (evt.key === "Enter") {
      const q = progSearch.value.trim();
      progQueries.push(q);
      if (progPopup) progPopup.hidden = true;
      setTimeout(() => {
        progPopup = el("div", { role: "listbox", "data-automation-id": "activeListContainer" });
        // Full "Computer Science and Engineering" returns 0 results; fallback "Computer Science" returns hierarchical category -> leaf!
        if (/^computer science$/i.test(q)) {
          const categoryNode = el("div", {
            "data-automation-id": "promptOption",
            textContent: "Computer Science",
          });
          categoryNode.addEventListener("click", () => {
            // Clicking category expands child promptLeafNode instead of immediately creating selectedItem
            setTimeout(() => {
              if (!progPopup) return;
              categoryNode.hidden = true;
              const leaf = el("div", {
                "data-automation-id": "promptLeafNode",
                textContent: "Computer Science - General",
              });
              leaf.addEventListener("click", () => {
                progMulti.appendChild(
                  el("div", {
                    "data-automation-id": "selectedItem",
                    textContent: "Computer Science - General",
                  })
                );
                progSearch.value = "";
                if (progPopup) progPopup.hidden = true;
              });
              progPopup.appendChild(leaf);
            }, 15);
          });
          progPopup.appendChild(categoryNode);
        }
        progDoc.body.appendChild(progPopup);
      }, 20);
    }
  });

  progDoc.body.appendChild(
    el("form", { "data-automation-id": "applyFlowPage" }, [
      el("div", { "data-automation-id": "formField-fieldOfStudy" }, [progMulti]),
    ])
  );

  const progSession = createAutofillSession({ doc: progDoc, url: progDoc.location.href });
  await progSession.fillStandardFieldsAsync(
    {
      profile: {
        syncedCareer: {
          education: [{ school: "UNAM", degree: "B.S.", field: "Computer Science and Engineering" }],
        },
      },
    },
    { comboboxTimeoutMs: 140 }
  );
  assert.ok(
    progQueries.length >= 2,
    `Progressive fallback must retry broader stem after 0 results (queries: ${JSON.stringify(progQueries)})`
  );
  const progPills = progMulti.querySelectorAll('[data-automation-id="selectedItem"]');
  assert.equal(progPills.length, 1, "Hierarchical prompt must click promptLeafNode to commit pill");
  assert.equal(progPills[0].textContent, "Computer Science - General");

  // 3. Degree tier safety: Bachelor's must NEVER cross-match Associate's or Master's when no Bachelor option exists
  const tierDoc = new MockDocument("https://boards.greenhouse.io/fortrea/jobs/1");
  const tierSelect = el("select", { id: "degree-tier", "aria-label": "Degree" }, [
    el("option", { value: "", textContent: "Select..." }),
    el("option", { value: "assoc", textContent: "Associate of Science" }),
    el("option", { value: "ms", textContent: "Master of Science" }),
  ]);
  const licSelect = el("select", { id: "degree-lic", "aria-label": "Highest Degree" }, [
    el("option", { value: "", textContent: "Select..." }),
    el("option", { value: "undergrad", textContent: "4-Year Undergraduate / Bachelor's Degree" }),
    el("option", { value: "grad", textContent: "Master's / MBA" }),
  ]);
  tierDoc.body.appendChild(el("form", { id: "application_form" }, [tierSelect, licSelect]));

  const tierSession = createAutofillSession({ doc: tierDoc, url: tierDoc.location.href });
  await tierSession.fillStandardFieldsAsync({
    profile: {
      syncedCareer: {
        education: [{ school: "UNAM", degree: "Licenciatura", field: "Data Science" }],
      },
    },
  });
  assert.equal(
    tierSelect.value,
    "",
    "Bachelor's/Licenciatura must NEVER cross tiers to Associate of Science or Master of Science"
  );
  assert.equal(
    licSelect.value,
    "undergrad",
    "Licenciatura must match company-specific '4-Year Undergraduate / Bachelor's Degree' option"
  );
});

test("Ticket #121 Slice 3: Certifications autofill end-to-end including section-scoped Add / Add Another and split Workday dates", async () => {
  const wdDoc = new MockDocument("https://fortrea.wd1.myworkdayjobs.com/en-US/Careers/job/apply");
  const certSection = el("div", { "data-automation-id": "certificationSection" });
  const certBlocksContainer = el("div", { class: "cert-rows" });
  let certBlockCount = 0;

  const createCertBlock = (idx: number) =>
    el("div", { "data-automation-id": `certification-${idx}` }, [
      el("input", {
        id: `cert-${idx}-name`,
        type: "text",
        "data-automation-id": "certificationName",
        "aria-label": "Certification",
      }),
      el("input", {
        id: `cert-${idx}-issuer`,
        type: "text",
        "data-automation-id": "issuingOrganization",
        "aria-label": "Issuing Organization",
      }),
      el("input", {
        id: `cert-${idx}-id`,
        type: "text",
        "data-automation-id": "certificationNumber",
        "aria-label": "Certification Number",
      }),
      el("div", { "data-automation-id": "formField-issueDate" }, [
        el("input", {
          id: `cert-${idx}-issue-month`,
          type: "text",
          "data-automation-id": "dateSectionMonth-input",
          "aria-label": "Issue Date Month",
        }),
        el("input", {
          id: `cert-${idx}-issue-year`,
          type: "text",
          "data-automation-id": "dateSectionYear-input",
          "aria-label": "Issue Date Year",
        }),
      ]),
      el("div", { "data-automation-id": "formField-expirationDate" }, [
        el("input", {
          id: `cert-${idx}-exp-month`,
          type: "text",
          "data-automation-id": "dateSectionMonth-input",
          "aria-label": "Expiration Date Month",
        }),
        el("input", {
          id: `cert-${idx}-exp-year`,
          type: "text",
          "data-automation-id": "dateSectionYear-input",
          "aria-label": "Expiration Date Year",
        }),
      ]),
    ]);

  const addCertBtn = el("button", {
    type: "button",
    "data-automation-id": "add-button",
    textContent: "Add",
  });
  addCertBtn.addEventListener("click", () => {
    setTimeout(() => {
      certBlockCount += 1;
      certBlocksContainer.appendChild(createCertBlock(certBlockCount));
      addCertBtn.textContent = "Add Another";
      addCertBtn.innerText = "Add Another";
    }, 15);
  });

  certSection.appendChild(certBlocksContainer);
  certSection.appendChild(addCertBtn);

  // An unrelated Add button outside certificationSection must NOT be clicked
  const otherAddBtn = el("button", {
    type: "button",
    "data-automation-id": "add-button",
    textContent: "Add Another",
  });
  wdDoc.body.appendChild(
    el("form", { "data-automation-id": "applyFlowPage" }, [
      el("div", { "data-automation-id": "websiteSection" }, [otherAddBtn]),
      certSection,
    ])
  );

  const certProfile = {
    profile: {
      fullName: "Sofia Garza",
      syncedCareer: {
        certifications: [
          {
            id: "cert-1",
            name: "AWS Certified Data Engineer - Associate",
            issuer: "Amazon Web Services",
            issueDate: "2024-05",
            expirationDate: "2027-05",
            credentialId: "AWS-DE-9981",
          },
          {
            id: "cert-2",
            name: "dbt Analytics Engineering Certification",
            issuer: "dbt Labs",
            issueDate: "Jan 2023",
            credentialId: "DBT-2023-44",
          },
        ],
      },
    },
  };

  const session = createAutofillSession({ doc: wdDoc, url: wdDoc.location.href });
  const res = await session.fillStandardFieldsAsync(certProfile, {
    sectionExpandTimeoutMs: 250,
  });
  assert.equal(res.ok, true);
  assert.equal(addCertBtn.clickCount, 2, "Must click Add then Add Another for 2 certifications");
  assert.equal(otherAddBtn.clickCount, 0, "Must never click Add buttons outside the target section");

  assert.equal(wdDoc.getElementById("cert-1-name")?.value, "AWS Certified Data Engineer - Associate");
  assert.equal(wdDoc.getElementById("cert-1-issuer")?.value, "Amazon Web Services");
  assert.equal(wdDoc.getElementById("cert-1-id")?.value, "AWS-DE-9981");
  assert.equal(wdDoc.getElementById("cert-1-issue-month")?.value, "05");
  assert.equal(wdDoc.getElementById("cert-1-issue-year")?.value, "2024");
  assert.equal(wdDoc.getElementById("cert-1-exp-month")?.value, "05");
  assert.equal(wdDoc.getElementById("cert-1-exp-year")?.value, "2027");

  assert.equal(wdDoc.getElementById("cert-2-name")?.value, "dbt Analytics Engineering Certification");
  assert.equal(wdDoc.getElementById("cert-2-issuer")?.value, "dbt Labs");
  assert.equal(wdDoc.getElementById("cert-2-id")?.value, "DBT-2023-44");
  assert.equal(wdDoc.getElementById("cert-2-issue-month")?.value, "01");
  assert.equal(wdDoc.getElementById("cert-2-issue-year")?.value, "2023");

  // Idempotent second run must NOT add a 3rd block
  await session.fillStandardFieldsAsync(certProfile, { sectionExpandTimeoutMs: 150 });
  assert.equal(addCertBtn.clickCount, 2, "Re-running autofill must not duplicate certification rows");
});

test("Ticket #121 Slice 4: complete Languages autofill (language selector, fluent checkbox, Comprehension/Overall/Reading/Speaking/Writing, CEFR->4-tier mapping, and Add Another)", async () => {
  // 1. Direct CEFR (A1-C2, Native) -> 4-tier (Beginner / Intermediate / Advanced / Fluent) mapping
  const fourTier = ["Beginner", "Intermediate", "Advanced", "Fluent"];
  assert.equal(fourTier[normalizedMatch(fourTier, "A1", [CEFR_LEVELS])], "Beginner");
  assert.equal(fourTier[normalizedMatch(fourTier, "A2", [CEFR_LEVELS])], "Beginner");
  assert.equal(fourTier[normalizedMatch(fourTier, "B1", [CEFR_LEVELS])], "Intermediate");
  assert.equal(fourTier[normalizedMatch(fourTier, "B2", [CEFR_LEVELS])], "Intermediate");
  assert.equal(fourTier[normalizedMatch(fourTier, "C1", [CEFR_LEVELS])], "Advanced");
  assert.equal(fourTier[normalizedMatch(fourTier, "C2", [CEFR_LEVELS])], "Fluent");
  assert.equal(fourTier[normalizedMatch(fourTier, "Native", [CEFR_LEVELS])], "Fluent");

  // 3-tier picklist fallback (Basic / Intermediate / Fluent)
  const threeTier = ["Basic", "Intermediate", "Fluent"];
  assert.equal(threeTier[normalizedMatch(threeTier, "A2", [CEFR_LEVELS])], "Basic");
  assert.equal(threeTier[normalizedMatch(threeTier, "B2", [CEFR_LEVELS])], "Intermediate");
  assert.equal(threeTier[normalizedMatch(threeTier, "C1", [CEFR_LEVELS])], "Fluent");
  assert.equal(threeTier[normalizedMatch(threeTier, "Native", [CEFR_LEVELS])], "Fluent");

  // Exact CEFR picklist still selects exact CEFR level
  const exactCefr = [
    "Beginner (A1)",
    "Elementary (A2)",
    "Intermediate (B1)",
    "Upper Intermediate (B2)",
    "Advanced (C1)",
    "Proficient (C2)",
    "Native or Bilingual",
  ];
  assert.equal(exactCefr[normalizedMatch(exactCefr, "A2", [CEFR_LEVELS])], "Elementary (A2)");
  assert.equal(exactCefr[normalizedMatch(exactCefr, "B2", [CEFR_LEVELS])], "Upper Intermediate (B2)");
  assert.equal(exactCefr[normalizedMatch(exactCefr, "C2", [CEFR_LEVELS])], "Proficient (C2)");
  assert.equal(exactCefr[normalizedMatch(exactCefr, "Native", [CEFR_LEVELS])], "Native or Bilingual");

  // 2. End-to-end Workday languageSection with 3 languages & Add Another
  const wdDoc = new MockDocument("https://fortrea.wd1.myworkdayjobs.com/en-US/Careers/job/apply");
  const langSection = el("div", { "data-automation-id": "languageSection" });
  const langRows = el("div", { class: "lang-rows" });

  const makeProfSelect = (id: string, label: string) =>
    el("select", { id, "aria-label": label }, [
      el("option", { value: "", textContent: "Select One" }),
      el("option", { value: "beginner", textContent: "Beginner" }),
      el("option", { value: "intermediate", textContent: "Intermediate" }),
      el("option", { value: "advanced", textContent: "Advanced" }),
      el("option", { value: "fluent", textContent: "Fluent" }),
    ]);

  let rowNum = 0;
  const createLanguageRow = () => {
    rowNum += 1;
    const idx = rowNum;
    const langBtn = el("button", {
      id: `lang-${idx}-name`,
      type: "button",
      "data-automation-id": "language",
      "aria-haspopup": "listbox",
      "aria-label": "Language",
      textContent: "Select One",
    });
    let activePopup: ReturnType<typeof el> | null = null;
    langBtn.addEventListener("click", () => {
      activePopup = el("div", { role: "listbox", "data-automation-id": "activeListContainer" });
      for (const name of ["English", "Spanish", "French", "German", "Portuguese"]) {
        const opt = el("div", {
          role: "option",
          "data-automation-id": "promptOption",
          textContent: name,
        });
        opt.addEventListener("click", () => {
          langBtn.textContent = name;
          langBtn.innerText = name;
          if (activePopup) activePopup.hidden = true;
        });
        activePopup.appendChild(opt);
      }
      wdDoc.body.appendChild(activePopup);
    });

    const fluentCb = el("input", {
      id: `lang-${idx}-fluent`,
      type: "checkbox",
      "data-automation-id": "native",
      "aria-label": "I am fluent in this language",
    });

    return el("div", { "data-automation-id": `language-${idx}` }, [
      langBtn,
      fluentCb,
      makeProfSelect(`lang-${idx}-comprehension`, "Comprehension"),
      makeProfSelect(`lang-${idx}-overall`, "Overall"),
      makeProfSelect(`lang-${idx}-reading`, "Reading"),
      makeProfSelect(`lang-${idx}-speaking`, "Speaking"),
      makeProfSelect(`lang-${idx}-writing`, "Writing"),
    ]);
  };

  // Start with Row 1 already mounted
  langRows.appendChild(createLanguageRow());

  const addLangBtn = el("button", {
    type: "button",
    "data-automation-id": "add-button",
    textContent: "Add Another",
  });
  addLangBtn.addEventListener("click", () => {
    setTimeout(() => {
      langRows.appendChild(createLanguageRow());
    }, 15);
  });

  langSection.appendChild(langRows);
  langSection.appendChild(addLangBtn);
  wdDoc.body.appendChild(
    el("form", { "data-automation-id": "applyFlowPage" }, [langSection])
  );

  const langProfile = {
    profile: {
      fullName: "Sofia Garza",
      languageProficiencies: [
        {
          id: "l1",
          language: "Spanish",
          general: "Native",
          reading: "Native",
          speaking: "Native",
          writing: "Native",
        },
        {
          id: "l2",
          language: "English",
          general: "C1",
          reading: "C2",
          speaking: "C1",
          writing: "B2",
        },
        {
          id: "l3",
          language: "French",
          general: "A2",
          reading: "B1",
          speaking: "A2",
          writing: "A1",
        },
      ],
    },
  };

  const session = createAutofillSession({ doc: wdDoc, url: wdDoc.location.href });
  const res = await session.fillStandardFieldsAsync(langProfile, {
    sectionExpandTimeoutMs: 250,
  });
  assert.equal(res.ok, true);
  assert.equal(addLangBtn.clickCount, 2, "Must click Add Another twice for 2nd and 3rd languages");

  // Row 1: Spanish (Native -> Fluent, fluent checkbox checked)
  assert.equal(wdDoc.getElementById("lang-1-name")?.textContent, "Spanish");
  assert.equal(wdDoc.getElementById("lang-1-fluent")?.checked, true);
  assert.equal(wdDoc.getElementById("lang-1-comprehension")?.value, "fluent");
  assert.equal(wdDoc.getElementById("lang-1-overall")?.value, "fluent");
  assert.equal(wdDoc.getElementById("lang-1-reading")?.value, "fluent");
  assert.equal(wdDoc.getElementById("lang-1-speaking")?.value, "fluent");
  assert.equal(wdDoc.getElementById("lang-1-writing")?.value, "fluent");

  // Row 2: English (C1/C2/C1/B2 -> Advanced/Fluent/Advanced/Intermediate, fluent checkbox checked)
  assert.equal(wdDoc.getElementById("lang-2-name")?.textContent, "English");
  assert.equal(wdDoc.getElementById("lang-2-fluent")?.checked, true);
  assert.equal(wdDoc.getElementById("lang-2-comprehension")?.value, "advanced");
  assert.equal(wdDoc.getElementById("lang-2-overall")?.value, "advanced");
  assert.equal(wdDoc.getElementById("lang-2-reading")?.value, "fluent");
  assert.equal(wdDoc.getElementById("lang-2-speaking")?.value, "advanced");
  assert.equal(wdDoc.getElementById("lang-2-writing")?.value, "intermediate");

  // Row 3: French (A2/B1/A2/A1 -> Beginner/Intermediate/Beginner/Beginner, fluent checkbox UNCHECKED)
  assert.equal(wdDoc.getElementById("lang-3-name")?.textContent, "French");
  assert.equal(wdDoc.getElementById("lang-3-fluent")?.checked, false);
  assert.equal(wdDoc.getElementById("lang-3-comprehension")?.value, "beginner");
  assert.equal(wdDoc.getElementById("lang-3-overall")?.value, "beginner");
  assert.equal(wdDoc.getElementById("lang-3-reading")?.value, "intermediate");
  assert.equal(wdDoc.getElementById("lang-3-speaking")?.value, "beginner");
  assert.equal(wdDoc.getElementById("lang-3-writing")?.value, "beginner");

  // Idempotent second run must not add a 4th language row
  await session.fillStandardFieldsAsync(langProfile, { sectionExpandTimeoutMs: 150 });
  assert.equal(addLangBtn.clickCount, 2);
});

test("Ticket #121 Slice 5: repeatable Add Another safely expands Work Experience, Education, Certifications, and Languages independently on the same ATS page without clobbering existing blocks", async () => {
  const wdDoc = new MockDocument("https://fortrea.wd1.myworkdayjobs.com/en-US/Careers/job/apply");

  // 1. Work Experience section (starts with 1 partially pre-filled block)
  const expRows = el("div", { class: "exp-rows" });
  let expCount = 0;
  const makeExpBlock = (prefilledCompany = "") => {
    expCount += 1;
    const i = expCount;
    return el("div", { "data-automation-id": `workExperience-${i}` }, [
      el("input", { id: `we-${i}-title`, type: "text", "data-automation-id": "jobTitle", "aria-label": "Job Title" }),
      el("input", { id: `we-${i}-company`, type: "text", "data-automation-id": "company", "aria-label": "Company", value: prefilledCompany }),
      el("input", { id: `we-${i}-current`, type: "checkbox", "data-automation-id": "currentlyWorkHere", "aria-label": "I currently work here" }),
      el("div", { "data-automation-id": "formField-startDate" }, [
        el("input", { id: `we-${i}-sm`, type: "text", "data-automation-id": "dateSectionMonth-input" }),
        el("input", { id: `we-${i}-sy`, type: "text", "data-automation-id": "dateSectionYear-input" }),
      ]),
      el("div", { "data-automation-id": "formField-endDate" }, [
        el("input", { id: `we-${i}-em`, type: "text", "data-automation-id": "dateSectionMonth-input" }),
        el("input", { id: `we-${i}-ey`, type: "text", "data-automation-id": "dateSectionYear-input" }),
      ]),
    ]);
  };
  expRows.appendChild(makeExpBlock("Fortrea (Parsed)"));
  const addExpBtn = el("button", { type: "button", "data-automation-id": "add-button", textContent: "Add Another" });
  addExpBtn.addEventListener("click", () => {
    setTimeout(() => expRows.appendChild(makeExpBlock()), 10);
  });
  const expSection = el("div", { "data-automation-id": "workExperienceSection" }, [expRows, addExpBtn]);

  // 2. Education section (starts with 1 empty block)
  const eduRows = el("div", { class: "edu-rows" });
  let eduCount = 0;
  const makeEduBlock = () => {
    eduCount += 1;
    const i = eduCount;
    return el("div", { "data-automation-id": `education-${i}` }, [
      el("input", { id: `ed-${i}-school`, type: "text", "data-automation-id": "school", "aria-label": "School or University" }),
      el("select", { id: `ed-${i}-degree`, "data-automation-id": "degree", "aria-label": "Degree" }, [
        el("option", { value: "", textContent: "Select One" }),
        el("option", { value: "bs", textContent: "Bachelor of Science" }),
        el("option", { value: "ms", textContent: "Master of Science" }),
      ]),
      el("input", { id: `ed-${i}-fos`, type: "text", "data-automation-id": "fieldOfStudy", "aria-label": "Field of Study" }),
    ]);
  };
  eduRows.appendChild(makeEduBlock());
  const addEduBtn = el("button", { type: "button", "data-automation-id": "add-button", textContent: "Add Another" });
  addEduBtn.addEventListener("click", () => {
    setTimeout(() => eduRows.appendChild(makeEduBlock()), 10);
  });
  const eduSection = el("div", { "data-automation-id": "educationSection" }, [eduRows, addEduBtn]);

  // 3. Certifications section (starts with 0 blocks)
  const certRows = el("div", { class: "cert-rows" });
  let certCount = 0;
  const makeCertBlock = () => {
    certCount += 1;
    const i = certCount;
    return el("div", { "data-automation-id": `certification-${i}` }, [
      el("input", { id: `ct-${i}-name`, type: "text", "data-automation-id": "certificationName", "aria-label": "Certification" }),
      el("input", { id: `ct-${i}-issuer`, type: "text", "data-automation-id": "issuingOrganization", "aria-label": "Issuing Organization" }),
    ]);
  };
  const addCertBtn = el("button", { type: "button", "data-automation-id": "add-button", textContent: "Add" });
  addCertBtn.addEventListener("click", () => {
    setTimeout(() => {
      certRows.appendChild(makeCertBlock());
      addCertBtn.textContent = "Add Another";
    }, 10);
  });
  const certSection = el("div", { "data-automation-id": "certificationSection" }, [certRows, addCertBtn]);

  // 4. Languages section (starts with 0 blocks)
  const langRows = el("div", { class: "lang-rows" });
  let langCount = 0;
  const makeLangBlock = () => {
    langCount += 1;
    const i = langCount;
    return el("div", { "data-automation-id": `language-${i}` }, [
      el("select", { id: `lg-${i}-name`, "data-automation-id": "language", "aria-label": "Language" }, [
        el("option", { value: "", textContent: "Select One" }),
        el("option", { value: "en", textContent: "English" }),
        el("option", { value: "es", textContent: "Spanish" }),
      ]),
      el("select", { id: `lg-${i}-overall`, "aria-label": "Overall" }, [
        el("option", { value: "", textContent: "Select One" }),
        el("option", { value: "beginner", textContent: "Beginner" }),
        el("option", { value: "intermediate", textContent: "Intermediate" }),
        el("option", { value: "advanced", textContent: "Advanced" }),
        el("option", { value: "fluent", textContent: "Fluent" }),
      ]),
    ]);
  };
  const addLangBtn = el("button", { type: "button", "data-automation-id": "add-button", textContent: "Add" });
  addLangBtn.addEventListener("click", () => {
    setTimeout(() => {
      langRows.appendChild(makeLangBlock());
      addLangBtn.textContent = "Add Another";
    }, 10);
  });
  const langSection = el("div", { "data-automation-id": "languageSection" }, [langRows, addLangBtn]);

  wdDoc.body.appendChild(
    el("form", { "data-automation-id": "applyFlowPage" }, [
      expSection,
      eduSection,
      certSection,
      langSection,
    ])
  );

  const fullProfile = {
    profile: {
      fullName: "Sofia Garza",
      headline: "Staff Data Scientist (Target Role)",
      languageProficiencies: [
        { language: "Spanish", general: "Native", reading: "Native", speaking: "Native", writing: "Native" },
        { language: "English", general: "C1", reading: "C2", speaking: "C1", writing: "B2" },
      ],
      syncedCareer: {
        headline: "Staff Data Scientist (Target Role)",
        experience: [
          { title: "Senior Data Analyst", company: "Fortrea", startDate: "2022-04", endDate: "Present", current: true },
          { title: "Data Analyst", company: "IQVIA", startDate: "2019-08", endDate: "2022-03", current: false },
        ],
        education: [
          { school: "UNAM", degree: "M.S.", field: "Biostatistics" },
          { school: "ITESM", degree: "B.S.", field: "Computer Science" },
        ],
        certifications: [
          { name: "GCP Professional Data Engineer", issuer: "Google Cloud" },
          { name: "SAS Certified Clinical Trials Programmer", issuer: "SAS" },
        ],
      },
    },
  };

  const session = createAutofillSession({ doc: wdDoc, url: wdDoc.location.href });
  const res = await session.fillStandardFieldsAsync(fullProfile, {
    onlyEmpty: true,
    sectionExpandTimeoutMs: 250,
  });
  assert.equal(res.ok, true);

  // Each section clicked ONLY its own Add button the exact number of times needed
  assert.equal(addExpBtn.clickCount, 1);
  assert.equal(addEduBtn.clickCount, 1);
  assert.equal(addCertBtn.clickCount, 2);
  assert.equal(addLangBtn.clickCount, 2);

  // Work Experience: Block 1 kept pre-filled company (onlyEmpty: true), filled empty title/dates/current; Block 2 got exp[1]
  assert.equal(wdDoc.getElementById("we-1-company")?.value, "Fortrea (Parsed)");
  assert.equal(wdDoc.getElementById("we-1-title")?.value, "Senior Data Analyst");
  assert.equal(wdDoc.getElementById("we-1-current")?.checked, true);
  assert.equal(wdDoc.getElementById("we-1-sm")?.value, "04");
  assert.equal(wdDoc.getElementById("we-1-sy")?.value, "2022");
  assert.equal(wdDoc.getElementById("we-1-em")?.value, "");
  assert.equal(wdDoc.getElementById("we-2-title")?.value, "Data Analyst");
  assert.equal(wdDoc.getElementById("we-2-company")?.value, "IQVIA");
  assert.equal(wdDoc.getElementById("we-2-current")?.checked, false);
  assert.equal(wdDoc.getElementById("we-2-sm")?.value, "08");
  assert.equal(wdDoc.getElementById("we-2-sy")?.value, "2019");
  assert.equal(wdDoc.getElementById("we-2-em")?.value, "03");
  assert.equal(wdDoc.getElementById("we-2-ey")?.value, "2022");

  // Education: 2 entries
  assert.equal(wdDoc.getElementById("ed-1-school")?.value, "UNAM");
  assert.equal(wdDoc.getElementById("ed-1-degree")?.value, "ms");
  assert.equal(wdDoc.getElementById("ed-1-fos")?.value, "Biostatistics");
  assert.equal(wdDoc.getElementById("ed-2-school")?.value, "ITESM");
  assert.equal(wdDoc.getElementById("ed-2-degree")?.value, "bs");
  assert.equal(wdDoc.getElementById("ed-2-fos")?.value, "Computer Science");

  // Certifications: 2 entries
  assert.equal(wdDoc.getElementById("ct-1-name")?.value, "GCP Professional Data Engineer");
  assert.equal(wdDoc.getElementById("ct-1-issuer")?.value, "Google Cloud");
  assert.equal(wdDoc.getElementById("ct-2-name")?.value, "SAS Certified Clinical Trials Programmer");
  assert.equal(wdDoc.getElementById("ct-2-issuer")?.value, "SAS");

  // Languages: 2 entries
  assert.equal(wdDoc.getElementById("lg-1-name")?.value, "es");
  assert.equal(wdDoc.getElementById("lg-1-overall")?.value, "fluent");
  assert.equal(wdDoc.getElementById("lg-2-name")?.value, "en");
  assert.equal(wdDoc.getElementById("lg-2-overall")?.value, "advanced");
});

test("Ticket #121 Slice 6: screening dropdowns (short 'No'/'Yes' -> verbose options & Workday <button> dropdowns) and React/ARIA privacy/agreement checkboxes across Workday, SmartRecruiters, and iCIMS", async () => {
  // 1. Direct short-value screening matching ("No" must NOT falsely match "Yes, ... no ...")
  const verboseOptions = [
    "Select One",
    "Yes, I have worked here before (or have no exact dates)",
    "No, I have not previously worked for this company",
  ];
  assert.equal(
    normalizedMatch(verboseOptions, "No", [BOOLEAN_YES_NO]),
    2,
    "'No' must match 'No, I have not...' even when the 'Yes' option contains the word 'no'"
  );
  assert.equal(
    normalizedMatch(verboseOptions, "Yes", [BOOLEAN_YES_NO]),
    1,
    "'Yes' must match 'Yes, I have worked here before...'"
  );

  // 2. Workday <button> dropdown (WITHOUT aria-haspopup, using aria-expanded) + main-world-bridge short "No"
  const wdDoc = new MockDocument("https://fortrea.wd1.myworkdayjobs.com/en-US/Careers/job/apply");

  const workedBtn = el("button", {
    id: "wd-worked-btn",
    type: "button",
    "data-automation-id": "selectWidget",
    "aria-expanded": "false",
    "aria-label": "Have you previously been employed by Fortrea?",
    textContent: "Select One",
  });
  let workedPopup: ReturnType<typeof el> | null = null;
  workedBtn.addEventListener("click", () => {
    workedBtn.setAttribute("aria-expanded", "true");
    setTimeout(() => {
      workedPopup = el("div", { role: "listbox", "data-automation-id": "activeListContainer" });
      for (const label of [
        "Yes, I am a former employee (no agency)",
        "No, I have not been employed by Fortrea",
      ]) {
        const opt = el("div", {
          role: "option",
          "data-automation-id": "promptOption",
          textContent: label,
        });
        opt.addEventListener("click", () => {
          workedBtn.textContent = label;
          workedBtn.innerText = label;
          if (workedPopup) workedPopup.hidden = true;
        });
        workedPopup.appendChild(opt);
      }
      wdDoc.body.appendChild(workedPopup);
    }, 15);
  });

  // React-controlled native checkbox whose click alone is prevented, requiring native checked setter + _valueTracker reset to prev ("false")
  class MockReactCheckbox extends MockElement {
    reactChecked = false;
    nativeCheckedSetterUsed = false;
    constructor(attrs: Record<string, unknown>) {
      super("input", { type: "checkbox", ...attrs });
      let shadowChecked = false;
      Object.defineProperty(this, "checked", {
        configurable: true,
        enumerable: true,
        get() {
          return shadowChecked;
        },
        set(next: boolean) {
          shadowChecked = Boolean(next);
        },
      });
    }
    override click(): void {
      this.clickCount += 1;
      // Simulates React controlled checkbox ignoring direct click without state sync
      this.dispatchEvent({ type: "click", bubbles: true, cancelable: true });
    }
  }
  Object.defineProperty(MockReactCheckbox.prototype, "checked", {
    configurable: true,
    enumerable: true,
    get() {
      return this.reactChecked;
    },
    set(next: boolean) {
      this.nativeCheckedSetterUsed = true;
      this.reactChecked = Boolean(next);
      const own = Object.getOwnPropertyDescriptor(this, "checked");
      if (own && typeof own.set === "function") own.set.call(this, this.reactChecked);
    },
  });

  const reactPrivacyCb = new MockReactCheckbox({
    id: "wd-privacy-react",
    "data-automation-id": "agreementCheckbox",
    "aria-label": "I agree to the Terms and Conditions and Privacy Policy",
  });
  const cbTrackerLog: string[] = [];
  (reactPrivacyCb as any)._valueTracker = {
    getValue: () => "false",
    setValue: (v: string) => cbTrackerLog.push(v),
  };

  // Custom ARIA [role="checkbox"] (Workday Terms / Certification acknowledgement)
  const ariaCertifyCb = el("div", {
    id: "wd-aria-certify",
    role: "checkbox",
    "aria-checked": "false",
    tabindex: "0",
    "aria-label": "I certify that all information provided in this application is true and accurate",
  });
  ariaCertifyCb.addEventListener("click", () => {
    const next = ariaCertifyCb.getAttribute("aria-checked") !== "true";
    ariaCertifyCb.setAttribute("aria-checked", String(next));
  });

  // Marketing / SMS opt-in checkbox (MUST NOT be auto-checked!)
  const marketingCb = el("input", {
    id: "wd-marketing-optin",
    type: "checkbox",
    "aria-label": "I agree to receive promotional marketing emails and SMS job alerts",
  });

  wdDoc.body.appendChild(
    el("form", { "data-automation-id": "applyFlowPage" }, [
      el("div", { "data-automation-id": "formField-workedBefore" }, [workedBtn]),
      reactPrivacyCb,
      ariaCertifyCb,
      marketingCb,
    ])
  );

  const wdSession = createAutofillSession({ doc: wdDoc, url: wdDoc.location.href });
  const wdRes = await wdSession.fillStandardFieldsAsync(
    {
      profile: {
        fullName: "Sofia Garza",
        screeningDefaults: {
          acceptPrivacyNotice: true,
          workedHereBefore: false,
        },
      },
    },
    { comboboxTimeoutMs: 180 }
  );

  assert.equal(wdRes.ok, true);
  assert.equal(
    workedBtn.textContent,
    "No, I have not been employed by Fortrea",
    "Workday <button> screening dropdown must match 'No' -> 'No, I have not...'"
  );
  assert.equal(reactPrivacyCb.checked, true, "React-controlled privacy checkbox must be ticked");
  assert.equal(reactPrivacyCb.nativeCheckedSetterUsed, true, "Must use prototype native checked setter fallback");
  assert.deepEqual(cbTrackerLog, ["false"], "_valueTracker must be reset to previous checked state ('false')");
  assert.equal(
    ariaCertifyCb.getAttribute("aria-checked"),
    "true",
    "ARIA [role='checkbox'] acknowledgement must be ticked via real click"
  );
  assert.equal(ariaCertifyCb.clickCount, 1);
  assert.equal(marketingCb.checked, false, "Marketing/SMS opt-in checkbox must NEVER be auto-checked");

  // 1-click Undo restores ARIA [role="checkbox"] back to unchecked
  wdSession.undoLastFill();
  assert.equal(ariaCertifyCb.getAttribute("aria-checked"), "false");

  // 3. main-world-bridge selectCustomDropdownOption handles short "No" against verbose option
  const bridgeDoc = new MockDocument("https://fortrea.wd1.myworkdayjobs.com/en-US/Careers/job/apply");
  const bridgeBtn = el("button", { type: "button", "aria-haspopup": "listbox", textContent: "Select One" });
  const bridgeList = el("div", { role: "listbox", hidden: true });
  const bridgeYes = el("div", { role: "option", textContent: "Yes, I have worked here (no dates)" });
  const bridgeNo = el("div", { role: "option", textContent: "No, I have not worked here before" });
  bridgeBtn.addEventListener("click", () => {
    bridgeList.hidden = false;
  });
  bridgeNo.addEventListener("click", () => {
    bridgeBtn.textContent = bridgeNo.textContent;
    bridgeList.hidden = true;
  });
  bridgeList.appendChild(bridgeYes);
  bridgeList.appendChild(bridgeNo);
  bridgeDoc.body.appendChild(el("form", {}, [bridgeBtn, bridgeList]));

  const bridgePick = selectCustomDropdownOption(bridgeBtn, "No", { doc: bridgeDoc });
  assert.equal(bridgePick.ok, true);
  assert.equal(bridgeBtn.textContent, "No, I have not worked here before");

  // 4. SmartRecruiters Shadow DOM consent [role="checkbox"] + iCIMS same-origin iframe agreement checkbox
  const srDoc = new MockDocument("https://jobs.smartrecruiters.com/Visa/743999/apply");
  const srConsentHost = el("oc-consent", { id: "sr-consent" });
  const srShadow = srConsentHost.attachShadow();
  const srCheckbox = el("div", {
    id: "sr-cb",
    role: "checkbox",
    "aria-checked": "false",
    "aria-label": "I acknowledge the Candidate Privacy Notice",
  });
  // Responds to Space key if click didn't toggle
  srCheckbox.addEventListener("keydown", (evt) => {
    if (evt.key === " ") {
      srCheckbox.setAttribute("aria-checked", "true");
    }
  });
  srShadow.appendChild(srCheckbox);
  srDoc.body.appendChild(el("form", {}, [srConsentHost]));

  const srSession = createAutofillSession({ doc: srDoc, url: srDoc.location.href });
  const srRes = await srSession.fillStandardFieldsAsync({
    profile: { screeningDefaults: { acceptPrivacyNotice: true } },
  });
  assert.equal(srRes.ok, true);
  assert.equal(srCheckbox.getAttribute("aria-checked"), "true", "SmartRecruiters Shadow DOM ARIA checkbox must toggle via Space fallback");

  // iCIMS nested same-origin iframe with visually-hidden native checkbox controlled by <label for="...">
  const icimsDoc = new MockDocument("https://careers-acme.icims.com/jobs/1234/apply");
  const icimsFrame = el("iframe", { id: "icims_content_iframe" });
  const icimsInner = new MockDocument("https://careers-acme.icims.com/jobs/1234/candidate");
  const icimsAgree = el("input", {
    id: "icims-agree",
    type: "checkbox",
  });
  icimsAgree.style.display = "none";
  icimsAgree.click = function () {
    // Visually hidden input ignores direct click; must be toggled via <label> click
    this.clickCount += 1;
  };
  const icimsLabel = el("label", {
    for: "icims-agree",
    textContent: "I acknowledge and accept the Applicant Agreement",
  });
  icimsLabel.addEventListener("click", () => {
    icimsAgree.checked = !icimsAgree.checked;
  });
  icimsInner.body.appendChild(
    el("form", { class: "iCIMS_MainWrapper" }, [icimsAgree, icimsLabel])
  );
  icimsFrame.contentDocument = icimsInner;
  icimsDoc.body.appendChild(icimsFrame);

  const icimsSession = createAutofillSession({ doc: icimsDoc, url: icimsDoc.location.href });
  const icimsRes = await icimsSession.fillStandardFieldsAsync({
    profile: { screeningDefaults: { acceptPrivacyNotice: true } },
  });
  assert.equal(icimsRes.ok, true);
  assert.equal(icimsLabel.clickCount, 1, "Visually hidden checkbox must fall back to clicking its associated <label>");
  assert.equal(icimsAgree.checked, true, "iCIMS iframe agreement checkbox must be ticked");
});
