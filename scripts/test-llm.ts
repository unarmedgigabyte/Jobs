import { generateTailoringPrompt } from "../src/lib/llm/prompt-generator";
import { extractDiffEntriesFromText } from "../src/lib/llm/client";
import { SUPPORTED_MODELS, DEFAULT_LLM_SETTINGS } from "../src/lib/llm/types";

function runTests() {
  console.log("=== Testing BYOK LLM & Prompt Copier Logic ===");

  // 1. Verify Model Definitions
  console.log("Checking model definitions...");
  if (!SUPPORTED_MODELS.anthropic || !SUPPORTED_MODELS.openai || !SUPPORTED_MODELS.gemini) {
    throw new Error("Missing provider models");
  }
  console.log("✓ Anthropic models:", SUPPORTED_MODELS.anthropic.length);
  console.log("✓ OpenAI models:", SUPPORTED_MODELS.openai.length);
  console.log("✓ Gemini models:", SUPPORTED_MODELS.gemini.length);
  console.log("✓ Default provider is manual fallback:", DEFAULT_LLM_SETTINGS.activeProvider === "manual");

  // 2. Test Prompt Generator
  console.log("\nTesting 1-Click Prompt Generator...");
  const prompt = generateTailoringPrompt({
    resumeText: "# Experience\n- Managed production line delivering 500 units/day.",
    jobTitle: "Manufacturing Engineer",
    company: "Safran",
    jobDescription: "Requires AS9100 standards and Lean manufacturing.",
    location: "Querétaro, Mexico",
    keySkillsMatched: ["Manufacturing"],
    keySkillsMissing: ["AS9100", "Lean"],
  });

  if (!prompt.includes("SELECT, DON'T INVENT")) {
    throw new Error("Missing factuality guardrails in generated prompt");
  }
  if (!prompt.includes("Safran") || !prompt.includes("Manufacturing Engineer")) {
    throw new Error("Missing job details in generated prompt");
  }
  if (!prompt.includes("AS9100") || !prompt.includes("Lean")) {
    throw new Error("Missing skills in generated prompt");
  }
  console.log("✓ Prompt generator contains strict factuality rules & complete job context.");

  // 3. Test JSON Diff Extraction
  console.log("\nTesting JSON Diff Extraction...");
  const sampleLLMResponse = `
Here is the analysis:
## 1. Match Analysis
Good alignment with manufacturing experience.

## 2. Recommended Bullet Edits (Structured JSON)
\`\`\`json
[
  {
    "section": "Professional Experience",
    "original": "Managed production line delivering 500 units/day.",
    "rewritten": "Directed aerospace manufacturing line following AS9100 standards, increasing throughput to 500 units/day while reducing scrap rate by 18%.",
    "reason": "Directly highlights AS9100 and measurable quality metrics."
  }
]
\`\`\`

## 3. Full Tailored Resume
Full markdown resume here.
`;

  const diffs = extractDiffEntriesFromText(sampleLLMResponse);
  if (diffs.length !== 1) {
    throw new Error(`Expected 1 diff entry, found ${diffs.length}`);
  }
  if (!diffs[0].rewritten.includes("AS9100")) {
    throw new Error("Extracted diff text mismatch");
  }
  console.log("✓ Extracted diff entry successfully:", diffs[0]);

  console.log("\nAll BYOK LLM & Prompt Copier checks PASSED!");
}

runTests();
