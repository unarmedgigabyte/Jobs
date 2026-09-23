import { NextRequest, NextResponse } from "next/server";

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ACCEPTED_TYPES = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/msword",
]);

export type ParsedResume = {
  fullName: string;
  email: string;
  phone: string;
  location: string;
  summary: string;
  skills: string[];
  workHistory: string[];
  education: string[];
};

const EMPTY_RESUME: ParsedResume = {
  fullName: "",
  email: "",
  phone: "",
  location: "",
  summary: "",
  skills: [],
  workHistory: [],
  education: [],
};

function parseText(text: string): ParsedResume {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const email = text.match(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/)?.[0] || "";
  const phone = text.match(/(?:\+?\d[\d ()-]{7,}\d)/)?.[0]?.trim() || "";
  const fullName = lines.find((line) => /^[A-Za-zÀ-ÿ' -]{3,60}$/.test(line) && !/resume|curriculum|summary|skills|experience|education/i.test(line)) || "";
  const section = (name: string, nextNames: string[]) => {
    const start = lines.findIndex((line) => new RegExp(`^${name}\\b`, "i").test(line));
    if (start < 0) return [];
    const end = lines.findIndex((line, index) => index > start && nextNames.some((next) => new RegExp(`^${next}\\b`, "i").test(line)));
    return lines.slice(start + 1, end < 0 ? lines.length : end).slice(0, 30);
  };
  const summaryLines = section("(?:professional )?summary", ["skills", "experience", "education"]);
  const skillsLines = section("skills", ["experience", "education", "summary"]);
  const workHistory = section("(?:work )?experience", ["education", "skills", "summary"]);
  const education = section("education", ["experience", "skills", "summary"]);
  return {
    ...EMPTY_RESUME,
    fullName,
    email,
    phone,
    location: lines.find((line) => /Mexico|Austin|Texas|California|Quer[eé]taro|Monterrey|remote/i.test(line)) || "",
    summary: summaryLines.join(" "),
    skills: skillsLines.join(" ").split(/[,;|•]/).map((skill) => skill.trim()).filter(Boolean).slice(0, 50),
    workHistory,
    education,
  };
}

async function parseWithHaiku(text: string): Promise<ParsedResume | null> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey || !text.trim()) return null;
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: process.env.ANTHROPIC_RESUME_MODEL || "claude-3-5-haiku-latest",
      max_tokens: 1800,
      system: "Extract resume data. Return only valid JSON matching keys fullName,email,phone,location,summary,skills,workHistory,education. Never invent values; use empty strings or arrays.",
      messages: [{ role: "user", content: text.slice(0, 100_000) }],
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) return null;
  const data = await response.json() as { content?: Array<{ text?: string }> };
  const raw = data.content?.[0]?.text || "";
  try {
    const parsed = JSON.parse(raw.replace(/^```json\\s*|\\s*```$/g, ""));
    return { ...EMPTY_RESUME, ...parsed, skills: Array.isArray(parsed.skills) ? parsed.skills : [], workHistory: Array.isArray(parsed.workHistory) ? parsed.workHistory : [], education: Array.isArray(parsed.education) ? parsed.education : [] };
  } catch {
    return null;
  }
}

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const file = formData.get("resume");
    if (!(file instanceof File)) return NextResponse.json({ error: "No resume file provided" }, { status: 400 });
    if (file.size > MAX_FILE_BYTES) return NextResponse.json({ error: "Resume file must be 10MB or smaller" }, { status: 413 });
    if (!ACCEPTED_TYPES.has(file.type) && !/\\.(pdf|docx?|PDF|DOCX?)$/.test(file.name)) return NextResponse.json({ error: "Only PDF and DOCX files are supported" }, { status: 415 });

    const bytes = new Uint8Array(await file.arrayBuffer());
    const text = new TextDecoder().decode(bytes).replace(/[\\0-\\x08\\x0B\\x0C\\x0E-\\x1F]/g, " ");
    const parsed = (await parseWithHaiku(text)) || parseText(text);
    return NextResponse.json({ ...parsed, fileName: file.name });
  } catch {
    return NextResponse.json({ ...EMPTY_RESUME, error: "Resume could not be parsed. Review fields manually." }, { status: 200 });
  }
}
