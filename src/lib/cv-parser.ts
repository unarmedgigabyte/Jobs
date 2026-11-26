// eslint-disable-next-line @typescript-eslint/no-require-imports
const pdf = require("pdf-parse");
import { ISO_COUNTRIES, POPULAR_LOCATIONS } from "./countries";

export interface ParsedCvResult {
  fullName: string;
  email: string;
  phone: string;
  location: string;
  city?: string;
  region?: string;
  country?: string;
  summary: string;
  skills: string[];
  workHistory: string[];
  education: string[];
  rawText: string;
}

const COMMON_SKILLS = [
  "JavaScript", "TypeScript", "React", "Next.js", "Node.js", "Python", "Java", "C++", "C#",
  "HTML", "CSS", "TailwindCSS", "SQL", "PostgreSQL", "MongoDB", "Prisma", "Docker", "Kubernetes",
  "AWS", "GCP", "Azure", "Git", "GitHub", "Linux", "REST API", "GraphQL", "CI/CD",
  "SolidWorks", "CATIA", "AutoCAD", "ANSYS", "Matlab", "Simulink", "Aerospace Engineering",
  "Mechanical Engineering", "Finite Element Analysis", "Aerodynamics", "Avionics", "CAD", "CAM",
  "Project Management", "Agile", "Scrum", "Jira", "Figma", "Quality Assurance", "Six Sigma"
];

export async function extractTextFromFile(buffer: Buffer, fileName: string): Promise<string> {
  const ext = fileName.toLowerCase().split(".").pop();
  if (ext === "pdf") {
    const data = await pdf(buffer);
    return data.text || "";
  }
  // Fallback for doc/docx or plain text
  return buffer.toString("utf-8");
}

export function parseCvTextWithHeuristics(text: string): ParsedCvResult {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  // 1. Extract Email
  const emailRegex = /([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/i;
  const emailMatch = text.match(emailRegex);
  const email = emailMatch ? emailMatch[1].toLowerCase() : "";

  // 2. Extract Phone
  const phoneRegex = /(?:\+?\d{1,3}[-.\s]?)?\(?\d{2,4}\)?[-.\s]?\d{3,4}[-.\s]?\d{3,4}/;
  const phoneMatch = text.match(phoneRegex);
  const phone = phoneMatch ? phoneMatch[0].trim() : "";

  // 3. Extract Full Name (Scan first 6 lines, ignore titles/headers)
  const nonNameKeywords = [
    "resume", "curriculum", "vitae", "cv", "page", "phone", "email",
    "address", "contact", "summary", "profile", "objective", "experience", "education"
  ];
  let fullName = "";
  for (let i = 0; i < Math.min(lines.length, 8); i++) {
    const line = lines[i].replace(/[^\w\s]/g, "").trim();
    const lower = line.toLowerCase();
    const words = line.split(/\s+/);
    if (
      words.length >= 2 &&
      words.length <= 4 &&
      !nonNameKeywords.some((kw) => lower.includes(kw)) &&
      !/\d/.test(line) &&
      !lower.includes("@")
    ) {
      fullName = line;
      break;
    }
  }

  // 4. Extract Location (Search for popular cities or countries)
  let city = "";
  let region = "";
  let country = "";
  let location = "";

  for (const loc of POPULAR_LOCATIONS) {
    if (text.toLowerCase().includes(loc.city.toLowerCase())) {
      city = loc.city;
      region = loc.region;
      country = loc.countryName;
      location = `${loc.city}, ${loc.countryName}`;
      break;
    }
  }

  if (!location) {
    for (const c of ISO_COUNTRIES) {
      if (text.toLowerCase().includes(c.name.toLowerCase())) {
        country = c.name;
        location = c.name;
        break;
      }
    }
  }

  // 5. Extract Skills
  const foundSkills = new Set<string>();
  for (const skill of COMMON_SKILLS) {
    const regex = new RegExp(`\\b${skill.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
    if (regex.test(text)) {
      foundSkills.add(skill);
    }
  }

  // 6. Section parsing (Summary, Experience, Education)
  let currentSection = "";
  const summaryLines: string[] = [];
  const experienceLines: string[] = [];
  const educationLines: string[] = [];

  for (const line of lines) {
    const lower = line.toLowerCase();
    if (lower.startsWith("summary") || lower.startsWith("profile") || lower.startsWith("about me")) {
      currentSection = "summary";
      continue;
    } else if (
      lower.startsWith("experience") ||
      lower.startsWith("work experience") ||
      lower.startsWith("employment") ||
      lower.startsWith("work history")
    ) {
      currentSection = "experience";
      continue;
    } else if (
      lower.startsWith("education") ||
      lower.startsWith("academic") ||
      lower.startsWith("university")
    ) {
      currentSection = "education";
      continue;
    } else if (
      lower.startsWith("skills") ||
      lower.startsWith("technical skills") ||
      lower.startsWith("competencies")
    ) {
      currentSection = "skills";
      continue;
    } else if (lower.startsWith("projects") || lower.startsWith("certifications")) {
      currentSection = "other";
      continue;
    }

    if (currentSection === "summary" && summaryLines.length < 5) {
      summaryLines.push(line);
    } else if (currentSection === "experience" && experienceLines.length < 15) {
      experienceLines.push(line);
    } else if (currentSection === "education" && educationLines.length < 6) {
      educationLines.push(line);
    }
  }

  return {
    fullName: fullName || "Applicant",
    email,
    phone,
    location: location || "Mexico",
    city,
    region,
    country: country || "Mexico",
    summary: summaryLines.join(" "),
    skills: Array.from(foundSkills),
    workHistory: experienceLines,
    education: educationLines,
    rawText: text,
  };
}
