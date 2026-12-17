import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import fs from "node:fs";
import path from "node:path";
import { MonthYearPicker } from "../src/components/forms/MonthYearPicker";
import { OnboardingShell } from "../src/components/onboarding/OnboardingShell";
import { TailoringSessionDrawer } from "../src/components/cv/TailoringSessionDrawer";
import { TailoringSessionWorkspace } from "../src/components/cv/TailoringSessionWorkspace";
import {
  areAllMissingKeywordsSelected,
  toggleAllMissingKeywords,
} from "../src/lib/llm/tailoring-engine";
import type { CloudResumeProfile, JobPosting, StructuredResumeContent } from "../src/lib/types";

(globalThis as unknown as { React: typeof React }).React = React;

test("Slice 1: MonthYearPicker renders identical min-h-6 header alignment for Start Date and End Date with Present or Expected pills", () => {
  const startHtml = renderToStaticMarkup(
    React.createElement(MonthYearPicker, {
      label: "Start date",
      value: "Jan 2024",
      onChange: () => {},
      compact: true,
    })
  );
  const endPresentHtml = renderToStaticMarkup(
    React.createElement(MonthYearPicker, {
      label: "End date",
      value: "Present",
      statusMode: "present",
      onChange: () => {},
      compact: true,
    })
  );
  const endExpectedHtml = renderToStaticMarkup(
    React.createElement(MonthYearPicker, {
      label: "End date",
      value: "Expected May 2027",
      statusMode: "expected",
      onChange: () => {},
      compact: false,
    })
  );

  for (const html of [startHtml, endPresentHtml, endExpectedHtml]) {
    assert.match(html, /class="mb-1 flex min-h-6 items-center justify-between gap-2"/);
  }
  assert.match(endPresentHtml, />Present</);
  assert.match(endExpectedHtml, />Expected</);
});

test("Slice 2: OnboardingShell keeps uniform max-w-3xl shell width and identical 4-column equal-size centered step tabs across all steps", () => {
  const step1Wide = renderToStaticMarkup(
    React.createElement(OnboardingShell, {
      step: 1,
      title: "Resume",
      wide: true,
      children: React.createElement("form", null, "step1"),
    })
  );
  const step2Default = renderToStaticMarkup(
    React.createElement(OnboardingShell, {
      step: 2,
      title: "Contact",
      children: React.createElement("form", null, "step2"),
    })
  );
  const step3Default = renderToStaticMarkup(
    React.createElement(OnboardingShell, {
      step: 3,
      title: "Career",
      children: React.createElement("form", null, "step3"),
    })
  );
  const step4Default = renderToStaticMarkup(
    React.createElement(OnboardingShell, {
      step: 4,
      title: "EEO",
      children: React.createElement("form", null, "step4"),
    })
  );

  for (const html of [step1Wide, step2Default, step3Default, step4Default]) {
    assert.match(html, /class="mx-auto max-w-3xl"/);
    assert.match(html, /<ol class="grid grid-cols-4 items-stretch/);
    // All 4 step pills must use identical w-full h-full justify-center text-center text-xs sizing
    const pillMatches = html.match(/flex h-full min-h-10 w-full items-center justify-center gap-1\.5 rounded-full border px-2\.5 py-1\.5 text-center text-xs font-medium/g) ?? [];
    assert.equal(pillMatches.length, 4);
  }
});

function makeTailoringFixtures(): {
  profile: CloudResumeProfile;
  job: JobPosting;
} {
  const structured: StructuredResumeContent = {
    contact: {
      fullName: "Sofía Hernández",
      email: "sofia@example.com",
      phone: "+52 55 1234 5678",
      location: "CDMX, Mexico",
    },
    summary: "Data analyst with SQL and dbt experience.",
    skills: ["SQL", "dbt"],
    experience: [
      {
        id: "exp-1",
        title: "Senior Data Analyst",
        company: "Nubank",
        location: "CDMX",
        startDate: "Jan 2022",
        endDate: "Present",
        current: true,
        bullets: ["Built SQL pipelines"],
      },
    ],
    education: [],
    projects: [],
    certifications: [],
    languages: [],
  };

  const profile: CloudResumeProfile = {
    id: "prof-83-1",
    name: "Sofía Base",
    targetRole: "Senior Data Analyst",
    content: "# Sofía Hernández\n- Built SQL pipelines",
    structuredContent: structured,
    parsedSkills: structured.skills,
    isActive: true,
    isMaster: true,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };

  const job: JobPosting = {
    id: "job-83-1",
    title: "Lead Analytics Engineer",
    company: "Nubank",
    location: "CDMX, Mexico",
    remote: false,
    source: "company-watchlist",
    postedAt: "2026-12-01T00:00:00.000Z",
    matchScore: 70,
    keySkillsMatched: ["SQL", "dbt"],
    keySkillsMissing: ["Airflow", "Snowflake", "Looker"],
    requiredSkills: ["SQL", "dbt", "Airflow", "Snowflake", "Looker"],
    description: "Build dbt models, SQL pipelines, Airflow DAGs, Snowflake tables, and Looker dashboards.",
    url: "https://nubank.com.br/jobs/1",
    countryCode: "MX",
    workplaceType: "hybrid",
    sector: "data",
  };

  return { profile, job };
}

test("Slice 3: Make 1 Page toggle knob uses valid Tailwind v3 translate-x-[18px] in Workspace, Drawer keeps onePageTarget silently on, and handleSendTweak tracks onePageTarget", () => {
  const { profile, job } = makeTailoringFixtures();

  const drawerHtml = renderToStaticMarkup(
    React.createElement(TailoringSessionDrawer, {
      isOpen: true,
      job,
      profiles: [profile],
      activeProfile: profile,
      onClose: () => {},
    })
  );
  const wsHtml = renderToStaticMarkup(
    React.createElement(TailoringSessionWorkspace, {
      job,
      profiles: [profile],
      activeProfile: profile,
    })
  );

  assert.doesNotMatch(drawerHtml, /Make 1 Page/i);
  assert.doesNotMatch(wsHtml, /translate-x-4\.5/);
  assert.match(wsHtml, /translate-x-\[18px\]/);

  // Verify handleSendTweak in TailoringSessionDrawer includes onePageTarget in its useCallback deps
  const drawerSource = fs.readFileSync(
    path.resolve("src/components/cv/TailoringSessionDrawer.tsx"),
    "utf8"
  );
  const tweakCallbackMatch = drawerSource.match(
    /const handleSendTweak = useCallback\([\s\S]*?\n\s*\[([\s\S]*?)\]\s*\);/
  );
  assert.ok(tweakCallbackMatch, "handleSendTweak useCallback should be present");
  assert.match(tweakCallbackMatch[1], /\bonePageTarget\b/);
});

test("Slice 4: Keyword Checklist renders plain Select All button in Drawer and Workspace (toggling to Clear All) with no extra reminder banner", () => {
  const { profile, job } = makeTailoringFixtures();

  const drawerHtml = renderToStaticMarkup(
    React.createElement(TailoringSessionDrawer, {
      isOpen: true,
      job,
      profiles: [profile],
      activeProfile: profile,
      onClose: () => {},
    })
  );
  const wsHtml = renderToStaticMarkup(
    React.createElement(TailoringSessionWorkspace, {
      job,
      profiles: [profile],
      activeProfile: profile,
    })
  );

  for (const html of [drawerHtml, wsHtml]) {
    assert.match(html, />Select All<\/button>/);
    // Must not introduce any extra reminder banner
    assert.doesNotMatch(html, /reminder|double-check|only select keywords you|truthfulness reminder/i);
  }

  // State transition behavior: Select All -> Clear All -> Select All
  const missing = ["Airflow", "Snowflake", "Looker"];
  assert.equal(areAllMissingKeywordsSelected(missing, []), false);
  assert.equal(areAllMissingKeywordsSelected(missing, ["Airflow"]), false);

  const selectedAll = toggleAllMissingKeywords(missing, []);
  assert.deepEqual(selectedAll, missing);
  assert.equal(areAllMissingKeywordsSelected(missing, selectedAll), true);

  const clearedAll = toggleAllMissingKeywords(missing, selectedAll);
  assert.deepEqual(clearedAll, []);
  assert.equal(areAllMissingKeywordsSelected(missing, clearedAll), false);
});
