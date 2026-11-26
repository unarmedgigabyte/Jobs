import assert from "node:assert";
import {
  extractKeywordsFromJob,
  analyzeKeywords,
  computeLocalTailoringAnalysis,
  generateTailoringEnginePrompt,
  parseTailoringResponse,
  applyDiffsToResumeContent,
  TailoredBulletDiff,
} from "../src/lib/llm/tailoring-engine";
import type { JobPosting, ResumeProfile } from "../src/lib/types";

console.log("Running Tailoring Engine Self-Check...");

const sampleJob: Partial<JobPosting> = {
  id: "safran-test",
  title: "Manufacturing Engineer - Aerospace",
  company: "Safran",
  location: "Querétaro, Mexico",
  keySkillsMatched: ["AS9100", "Manufacturing"],
  keySkillsMissing: ["Six Sigma", "Continuous Improvement"],
  description:
    "Seeking Manufacturing Engineer experienced in process optimization, quality control, and AS9100 standards.",
};

const profile: ResumeProfile = {
  id: "fixture-ops",
  name: "Operations Fixture CV",
  targetRole: "Operations Manager",
  updatedAt: "2026-09-20T10:00:00.000Z",
  content: `# Sofía Garza
**Email:** sofia.garza@example.com | **Location:** Querétaro, MX

## Core Competencies
- Process Optimization, Supply Chain Management, SQL, Python

## Professional Experience
### Operations Manager | Industrial Tech MX
*Querétaro, MX | 2022 - Present*
- Cut order fulfillment cycle times by 32% via automated warehouse routing algorithms.
- Implemented real-time KPI tracking dashboards reducing inventory discrepancies from 4.8% to under 0.5%.
`,
};

// 1. Keyword extraction
const extracted = extractKeywordsFromJob(sampleJob);
assert(extracted.includes("AS9100"), "Should include AS9100");
assert(extracted.includes("Manufacturing"), "Should include Manufacturing");
console.log("1. Keyword extraction passed");

// 2. Keyword analysis
const keywordAnalysis = analyzeKeywords(profile.content, extracted);
assert(keywordAnalysis.score > 0, "Score should be positive");
assert(Array.isArray(keywordAnalysis.present), "present should be an array");
assert(Array.isArray(keywordAnalysis.missing), "missing should be an array");
console.log("2. Keyword analysis passed");

// 3. Local Tailoring Analysis
const localAnalysis = computeLocalTailoringAnalysis(profile, sampleJob);
assert(localAnalysis.matchScore >= 0 && localAnalysis.matchScore <= 100, "Score in range");
assert(localAnalysis.bulletModifications.length > 0, "Has candidate bullet modifications");
assert(localAnalysis.bulletModifications[0].reason.includes("Google XYZ"), "Includes XYZ formula");
console.log("3. Local Tailoring Analysis passed");

// 4. Prompt Generation
const prompt = generateTailoringEnginePrompt({ profile, job: sampleJob });
assert(prompt.includes("Google XYZ Impact Formula"), "Prompt includes XYZ formula");
assert(prompt.includes("bulletModifications"), "Prompt includes json schema");
console.log("4. Prompt Generation passed");

// 5. Parsing LLM output
const mockLLMJson = `
\`\`\`json
{
  "matchScore": 88,
  "presentKeywords": ["AS9100", "Process Optimization"],
  "missingKeywords": ["Six Sigma"],
  "strengths": ["Strong operations background"],
  "bulletModifications": [
    {
      "section": "Director of Operations | Apex Logistics & Tech",
      "original": "Cut order fulfillment cycle times by 32% via automated warehouse routing algorithms.",
      "rewritten": "Cut order fulfillment cycle times by 32% (saving $400K) by deploying automated routing algorithms and continuous improvement methods.",
      "reason": "Accomplished 32% cycle reduction as measured by $400K savings by implementing routing algorithms."
    }
  ]
}
\`\`\`
`;

const parsed = parseTailoringResponse(mockLLMJson, profile, sampleJob);
assert.strictEqual(parsed.matchScore, 88);
assert.strictEqual(parsed.bulletModifications.length, 1);
assert.strictEqual(
  parsed.bulletModifications[0].original,
  "Cut order fulfillment cycle times by 32% via automated warehouse routing algorithms."
);
console.log("5. LLM parsing passed");

// 6. Applying diffs to markdown content
const testDiffs: TailoredBulletDiff[] = [
  {
    id: "diff-1",
    section: "Experience",
    original: "Cut order fulfillment cycle times by 32% via automated warehouse routing algorithms.",
    rewritten: "Cut order fulfillment cycle times by 32% (saving $400K) by deploying automated routing algorithms.",
    reason: "XYZ impact",
    accepted: true,
  },
];

const mergedContent = applyDiffsToResumeContent(profile.content, testDiffs);
assert(mergedContent.includes("saving $400K"), "Merged content should contain rewritten bullet");
assert(
  !mergedContent.includes("Cut order fulfillment cycle times by 32% via automated warehouse routing algorithms."),
  "Merged content should not contain old bullet"
);
console.log("6. Markdown diff replacement passed");

console.log("All Tailoring Engine checks passed successfully!");
