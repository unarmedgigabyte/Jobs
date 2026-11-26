import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDiffHighlightSet,
  isResumeLineHighlighted,
  normalizeResumeLineForDiffMatch,
} from "../src/lib/cv-diff-highlight";
import { getFreshnessBadgeMeta } from "../src/lib/freshness-badge";
import { parseSkillsInput } from "../src/lib/onboarding";

test("PaperResumeCanvas diff highlight matcher normalizes leading bullet markers (-, *, •)", () => {
  assert.equal(
    normalizeResumeLineForDiffMatch("- Built SQL and Power BI dashboards"),
    "Built SQL and Power BI dashboards"
  );
  assert.equal(
    normalizeResumeLineForDiffMatch("  *  Built SQL and Power BI dashboards  "),
    "Built SQL and Power BI dashboards"
  );
  assert.equal(
    normalizeResumeLineForDiffMatch("• Built SQL and Power BI dashboards"),
    "Built SQL and Power BI dashboards"
  );

  const highlightSet = buildDiffHighlightSet([
    {
      original: "Built dashboards in Excel",
      rewritten: "Built automated SQL and Power BI dashboards reducing reporting time by 40%",
    },
    {
      original: "- Maintained ETL jobs",
      rewritten: "- Engineered dbt and Airflow ETL pipelines for Mexico analytics team",
    },
  ]);

  // Canvas markdown bullet ("- ...") matches diff written without leading marker
  assert.equal(
    isResumeLineHighlighted(
      "- Built automated SQL and Power BI dashboards reducing reporting time by 40%",
      highlightSet
    ),
    true
  );
  // Asterisk and unicode bullet markers also match
  assert.equal(
    isResumeLineHighlighted(
      "* Built automated SQL and Power BI dashboards reducing reporting time by 40%",
      highlightSet
    ),
    true
  );
  assert.equal(
    isResumeLineHighlighted(
      "• Engineered dbt and Airflow ETL pipelines for Mexico analytics team",
      highlightSet
    ),
    true
  );
  // Original bullet matches regardless of bullet prefix
  assert.equal(
    isResumeLineHighlighted("- Built dashboards in Excel", highlightSet),
    true
  );
  // Unchanged bullets and blank lines do not match
  assert.equal(
    isResumeLineHighlighted("- Collaborated with product stakeholders", highlightSet),
    false
  );
  assert.equal(isResumeLineHighlighted("   ", highlightSet), false);
});

test("getFreshnessBadgeMeta returns canonical Freshness Verdict labels and styles", () => {
  assert.equal(getFreshnessBadgeMeta("fresh")?.label, "Fresh");
  assert.equal(getFreshnessBadgeMeta("stale")?.label, "Stale");
  assert.equal(getFreshnessBadgeMeta("restamped")?.label, "Re-stamped");
  assert.equal(getFreshnessBadgeMeta("ghost")?.label, "Ghost");
  assert.equal(getFreshnessBadgeMeta(undefined), null);
  assert.equal(getFreshnessBadgeMeta(null), null);
});

test("parseSkillsInput parses comma-separated skills while preserving multi-word and punctuation skills", () => {
  assert.deepEqual(
    parseSkillsInput("SQL, Power BI, Python, C++, C#, .NET, Node.js, "),
    ["SQL", "Power BI", "Python", "C++", "C#", ".NET", "Node.js"]
  );
  assert.deepEqual(parseSkillsInput("   "), []);
});
