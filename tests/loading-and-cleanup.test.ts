import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { resolveSubmitButtonState, SubmitButton } from "../src/components/ui/SubmitButton";
import DashboardLoading from "../src/app/(dashboard)/dashboard/loading";
import CvCustomizerLoading from "../src/app/(dashboard)/cv-customizer/loading";
import ProfileLoading from "../src/app/(dashboard)/profile/loading";
import OnboardingLoading from "../src/app/onboarding/loading";

// tsx compiles Next.js "jsx": "preserve" files with classic React.createElement
(globalThis as { React?: typeof React }).React = React;

test("Slice 4: resolveSubmitButtonState disables submissions and displays spinner state while pending", () => {
  const idle = resolveSubmitButtonState({
    pending: false,
    disabled: false,
    pendingText: "Signing in…",
  });
  assert.equal(idle.isDisabled, false);
  assert.equal(idle.showSpinner, false);
  assert.equal(idle.ariaBusy, undefined);
  assert.equal(idle.usePendingText, false);

  const pending = resolveSubmitButtonState({
    pending: true,
    disabled: false,
    pendingText: "Signing in…",
  });
  assert.equal(pending.isDisabled, true);
  assert.equal(pending.showSpinner, true);
  assert.equal(pending.ariaBusy, true);
  assert.equal(pending.usePendingText, true);

  const externallyDisabled = resolveSubmitButtonState({
    pending: false,
    disabled: true,
    pendingText: "Saving…",
  });
  assert.equal(externallyDisabled.isDisabled, true);
  assert.equal(externallyDisabled.showSpinner, false);
  assert.equal(externallyDisabled.usePendingText, false);

  const pendingWithoutCustomText = resolveSubmitButtonState({
    pending: true,
    disabled: false,
  });
  assert.equal(pendingWithoutCustomText.isDisabled, true);
  assert.equal(pendingWithoutCustomText.showSpinner, true);
  assert.equal(pendingWithoutCustomText.usePendingText, false);
});

test("Slice 4: SubmitButton renders accessible submit button markup in idle and forced-pending states", () => {
  const idleHtml = renderToStaticMarkup(
    React.createElement(SubmitButton, {
      pendingText: "Saving changes…",
      className: "btn-primary",
      children: "Save changes",
    })
  );
  assert.ok(idleHtml.includes('type="submit"'));
  assert.ok(idleHtml.includes("Save changes"));
  assert.ok(!idleHtml.includes("animate-spin"));
  assert.ok(!idleHtml.includes('disabled=""'));

  const disabledHtml = renderToStaticMarkup(
    React.createElement(SubmitButton, {
      disabled: true,
      pendingText: "Saving…",
      children: "Parsing resume…",
    })
  );
  assert.ok(disabledHtml.includes('disabled=""'));
  assert.ok(disabledHtml.includes("Parsing resume…"));
});

test("Slice 4: route-level loading skeletons render accessible shimmer layouts for Dashboard, CV, Profile, and Onboarding", () => {
  const routes: Array<{ name: string; Component: () => React.ReactElement }> = [
    { name: "Dashboard", Component: DashboardLoading },
    { name: "CV", Component: CvCustomizerLoading },
    { name: "Profile", Component: ProfileLoading },
    { name: "Onboarding", Component: OnboardingLoading },
  ];

  for (const { name, Component } of routes) {
    const html = renderToStaticMarkup(React.createElement(Component));
    assert.ok(
      html.includes('role="status"'),
      `${name} loading skeleton must include role="status"`
    );
    assert.ok(
      html.includes('aria-busy="true"'),
      `${name} loading skeleton must include aria-busy="true"`
    );
    assert.ok(
      html.includes("animate-pulse"),
      `${name} loading skeleton must render pulse shimmer placeholders`
    );
  }
});

test("Slice 4: deprecated legacy NestJS backend directory and local data/jobs.json snapshot are absent with no stale config references", () => {
  const root = process.cwd();
  assert.equal(existsSync(join(root, "backend")), false, "backend/ directory must not exist");
  assert.equal(
    existsSync(join(root, "data", "jobs.json")),
    false,
    "data/jobs.json must not exist"
  );

  const tsconfig = readFileSync(join(root, "tsconfig.json"), "utf8");
  assert.ok(!tsconfig.includes('"backend"'), 'tsconfig.json must not reference "backend"');

  const gitignore = readFileSync(join(root, ".gitignore"), "utf8");
  assert.ok(!gitignore.includes("backend/"), ".gitignore must not reference legacy backend/");
  assert.ok(!gitignore.includes("data/jobs.json"), ".gitignore must not reference legacy data/jobs.json");
});
