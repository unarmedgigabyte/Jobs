import { TailoringPromptParams, WebPlatform } from "./types";

/**
 * Formats a high-converting, ATS-optimized resume tailoring prompt
 * that can be sent directly to BYOK LLMs or copied for free into ChatGPT/Claude web apps.
 */
export function generateTailoringPrompt(params: TailoringPromptParams): string {
  const {
    resumeText,
    jobTitle,
    company,
    jobDescription,
    location,
    keySkillsMatched = [],
    keySkillsMissing = [],
    additionalNotes,
  } = params;

  const skillsMatchBlock =
    keySkillsMatched.length > 0
      ? `\n- Matched Skills: ${keySkillsMatched.join(", ")}`
      : "";
  const skillsMissingBlock =
    keySkillsMissing.length > 0
      ? `\n- Keywords to Bridge/Highlight: ${keySkillsMissing.join(", ")}`
      : "";

  return `You are an elite Executive Career Coach and ATS (Applicant Tracking System) Optimization Specialist.

Your goal is to tailor the candidate's base resume specifically for the target job opportunity while strictly preserving truthfulness and factual integrity.

### ⚠️ STRICT FACTUALITY GUARDRAILS (THE "SELECT, DON'T INVENT" RULE):
1. Never invent credentials, companies, degrees, dates, certifications, or accomplishments not present in the candidate's base resume.
2. Only reframe, re-weight, elevate, and highlight real, existing experiences to align with the target role.
3. If a target skill cannot be honestly claimed from the candidate's actual history, do not hallucinate it.

---

### TARGET ROLE DETAILS:
- **Job Title:** ${jobTitle}
- **Company:** ${company}${location ? `\n- **Location:** ${location}` : ""}${skillsMatchBlock}${skillsMissingBlock}

### TARGET JOB DESCRIPTION:
\`\`\`
${jobDescription?.trim() || "See job title and skills listed above."}
\`\`\`

---

### CANDIDATE'S BASE RESUME:
\`\`\`markdown
${resumeText?.trim() || "No base resume provided."}
\`\`\`
${additionalNotes ? `\n### CANDIDATE'S ADDITIONAL CONTEXT / EMPHASIS:\n${additionalNotes}\n` : ""}
---

### INSTRUCTIONS:
1. **Analyze Match & Keyword Strategy:** Identify key technical skills, domain phrases, leadership qualities, and ATS keywords from the job description.
2. **Apply Google XYZ Formula:** Transform bullet points using "Accomplished [X], as measured by [Y], by doing [Z]" with active power verbs.
3. **Generate Structured Changes:** Provide precise before-and-after bullet rewrites with concise rationale explaining why each modification increases interview conversion.
4. **Produce Tailored Resume:** Provide the full updated resume in clean, standard Markdown.

---

### OUTPUT FORMAT:
Please respond using the following structured sections:

## 1. Match Analysis & Strategy
- **ATS Alignment Score:** Estimated 0-100%
- **Top Strengths to Emphasize:** (3-4 bullet points)
- **Bridged Skill Gaps:** (How existing experience maps to JD requirements)

## 2. Recommended Bullet Edits (Structured JSON)
\`\`\`json
[
  {
    "section": "Professional Experience - [Company]",
    "original": "Original bullet text from base resume",
    "rewritten": "Tailored bullet text highlighting target metrics & keywords",
    "reason": "Directly addresses [Requirement X] from JD using action verb and metric"
  }
]
\`\`\`

## 3. Full Tailored Resume (Markdown)
[Provide the complete tailored resume ready to export]
`;
}

/**
 * Copies text to the clipboard with modern navigator API and fallback.
 */
export async function copyPromptToClipboard(text: string): Promise<boolean> {
  if (typeof window === "undefined") return false;

  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (err) {
    console.warn("Clipboard API failed, using fallback:", err);
  }

  // Fallback for older browsers or restricted iframe contexts
  try {
    const textArea = document.createElement("textarea");
    textArea.value = text;
    textArea.style.position = "fixed";
    textArea.style.left = "-999999px";
    textArea.style.top = "-999999px";
    document.body.appendChild(textArea);
    textArea.focus();
    textArea.select();
    const successful = document.execCommand("copy");
    document.body.removeChild(textArea);
    return successful;
  } catch (err) {
    console.error("Fallback clipboard copy failed:", err);
    return false;
  }
}

/**
 * Generates direct URLs to open web LLM interfaces.
 */
export function getWebLLMLaunchUrl(platform: WebPlatform): string {
  switch (platform) {
    case "claude":
      return "https://claude.ai/new";
    case "chatgpt":
      return "https://chatgpt.com/";
    case "gemini":
      return "https://gemini.google.com/app";
    default:
      return "https://chatgpt.com/";
  }
}

/**
 * Friendly display name for web LLM platforms.
 */
export function getWebLLMName(platform: WebPlatform): string {
  switch (platform) {
    case "claude":
      return "Claude (Anthropic)";
    case "chatgpt":
      return "ChatGPT (OpenAI)";
    case "gemini":
      return "Gemini (Google)";
    default:
      return "ChatGPT";
  }
}
