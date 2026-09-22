import type { ResumeProfile, ApplicationRecord, BackupArchive } from "./types";

export const STORAGE_KEY = "flowfru_resume_profiles";
export const ACTIVE_PROFILE_KEY = "flowfru_active_profile_id";
export const APPLICATIONS_STORAGE_KEY = "flowfru_application_records";
export const SEARCH_PREFS_KEY = "flowfru_search_preferences";

export const SAMPLE_PROFILES: ResumeProfile[] = [
  {
    id: "profile-ops",
    name: "Operations CV",
    targetRole: "Operations Manager / Director of Operations",
    updatedAt: "2026-09-20T10:00:00.000Z",
    content: `# Jordan Alvarez
**Email:** jordan.alvarez@example.com | **Phone:** (555) 019-2231 | **Location:** Austin, TX | **LinkedIn:** linkedin.com/in/jordan-alvarez

---

## Professional Summary
Results-driven Operations Leader with 8+ years of experience scaling tech and manufacturing supply chain operations. Proven track record in streamlining cross-functional workflows, reducing operational expenditure by 24%, and managing multi-million-dollar vendor contracts.

---

## Core Competencies
- **Operations Strategy:** Process Optimization, Supply Chain Management, Vendor Procurement
- **Methodologies:** Agile, Six Sigma (Green Belt), Continuous Improvement (Kaizen)
- **Tools & Analytics:** Jira, Tableau, NetSuite, SQL, Python (Data Analysis), Asana

---

## Professional Experience

### Director of Operations | Apex Logistics & Tech
*Austin, TX | 2023 - Present*
- Oversaw regional logistics fulfillment covering 4 distribution centers and 120+ team members.
- Cut order fulfillment cycle times by 32% via automated warehouse routing algorithms.
- Negotiated 15 tier-one carrier contracts resulting in $1.2M annual logistics savings.
- Led weekly executive S&OP (Sales & Operations Planning) alignment meetings across Product and Finance.

### Operations Manager | NovaCore Systems
*Dallas, TX | 2020 - 2023*
- Scaled field operations team from 8 to 45 specialists during rapid series-B market expansion.
- Redesigned standard operating procedures (SOPs) across customer onboarding and hardware dispatch.
- Implemented real-time KPI tracking dashboards reducing inventory discrepancies from 4.8% to under 0.5%.

### Operations Analyst | Vertex Industrial Group
*Houston, TX | 2017 - 2020*
- Conducted root-cause analyses on manufacturing delays, identifying 3 key production bottlenecks.
- Built automated inventory reordering models in Excel and Python that minimized stockouts by 18%.

---

## Education & Certifications
- **B.S. in Industrial & Systems Engineering** — University of Texas at Austin (2017)
- **Lean Six Sigma Green Belt** — ASQ Certified (2021)
- **Project Management Professional (PMP)** — PMI (2022)
`,
  },
  {
    id: "profile-mech",
    name: "Mechanical Engineering CV",
    targetRole: "Senior Mechanical Engineer / Systems Design",
    updatedAt: "2026-09-19T14:30:00.000Z",
    content: `# Jordan Alvarez, PE
**Email:** jordan.alvarez@example.com | **Phone:** (555) 019-2231 | **Location:** Austin, TX | **Portfolio:** jordan-alvarez-eng.dev

---

## Professional Summary
Lead Mechanical Engineer with 7+ years of experience in electro-mechanical design, rapid prototyping, thermal analysis, and high-reliability product development. Specialized in DFM/DFA for consumer hardware and industrial automation systems.

---

## Technical Skills
- **CAD & Modeling:** SolidWorks (CSWE), Siemens NX, Autodesk Inventor, Onshape
- **Simulation & FEA/CFD:** ANSYS Mechanical, SolidWorks Simulation, COMSOL, Thermal Analysis
- **Manufacturing & Prototyping:** CNC Machining, Injection Molding, Sheet Metal, 3D Printing (SLA/SLS/FDM), GD&T (ASME Y14.5)
- **Testing & Lab Tools:** Instron Tensile Testing, Thermal Chambers, Accelerometers, DAQ Systems

---

## Professional Experience

### Lead Mechanical Engineer | Helios Automation Systems
*Austin, TX | 2022 - Present*
- Led mechanical architecture and detailed design for next-generation automated optical inspection equipment.
- Performed structural FEA and thermal CFD simulations, reducing thermal throttling by 40% under peak load.
- Directed 4 junior engineers and managed cross-functional collaboration with Electrical and Firmware teams.
- Successfully transitioned 3 major assemblies from prototype to high-volume production with zero line stoppages.

### Senior Mechanical Design Engineer | Vector Robotics
*San Antonio, TX | 2019 - 2022*
- Designed precision robotic end-effectors and harmonic drive gearbox enclosures with tight GD&T tolerances.
- Reduced bill-of-materials (BOM) cost by 28% through custom extrusion and injection-molded component redesign.
- Authored comprehensive test plans for vibration, ingress protection (IP67), and drop testing.

### Mechanical Engineer | Terra Dynamics
*Houston, TX | 2017 - 2019*
- Designed sheet-metal enclosures and structural chassis for ruggedized industrial power supplies.
- Created manufacturing drawings, BOMs, and assembly documentation adhering to ASME Y14.5 standards.

---

## Education & Credentials
- **M.S. in Mechanical Engineering** — Texas A&M University (2019)
- **B.S. in Mechanical Engineering** — University of Texas at Austin (2017)
- **Professional Engineer (PE)** — Texas Board of Professional Engineers (Active)
`,
  },
];

/**
 * Get all resume profiles from LocalStorage, seeding with SAMPLE_PROFILES on first run.
 */
export function getResumeProfiles(): ResumeProfile[] {
  if (typeof window === "undefined") {
    return SAMPLE_PROFILES;
  }

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(SAMPLE_PROFILES));
      return SAMPLE_PROFILES;
    }
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed;
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(SAMPLE_PROFILES));
    return SAMPLE_PROFILES;
  } catch {
    return SAMPLE_PROFILES;
  }
}

/**
 * Save all profiles to LocalStorage.
 */
export function saveResumeProfiles(profiles: ResumeProfile[]): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(profiles));
  } catch (err) {
    console.error("Failed to save resume profiles to localStorage:", err);
  }
}

/**
 * Get a single resume profile by id.
 */
export function getResumeProfile(id: string): ResumeProfile | undefined {
  const profiles = getResumeProfiles();
  return profiles.find((p) => p.id === id);
}

/**
 * Save or update a single resume profile.
 */
export function saveResumeProfile(profile: ResumeProfile): ResumeProfile {
  const profiles = getResumeProfiles();
  const updatedProfile = {
    ...profile,
    updatedAt: new Date().toISOString(),
  };

  const index = profiles.findIndex((p) => p.id === profile.id);
  let nextProfiles: ResumeProfile[];

  if (index >= 0) {
    nextProfiles = [...profiles];
    nextProfiles[index] = updatedProfile;
  } else {
    nextProfiles = [updatedProfile, ...profiles];
  }

  saveResumeProfiles(nextProfiles);
  return updatedProfile;
}

/**
 * Create a new resume profile.
 */
export function createResumeProfile({
  name,
  targetRole,
  content,
}: {
  name: string;
  targetRole: string;
  content?: string;
}): ResumeProfile {
  const defaultContent = `# ${name}
**Email:** your.email@example.com | **Phone:** (555) 000-0000 | **Location:** City, State

---

## Professional Summary
Brief 2-3 sentence overview highlighting your target role (${targetRole}) and top achievements.

---

## Core Skills
- **Skill 1:** Details
- **Skill 2:** Details
- **Skill 3:** Details

---

## Professional Experience

### Job Title | Company Name
*Location | 2022 - Present*
- Key achievement with measurable impact.
- Key responsibility aligned with ${targetRole}.

---

## Education
- **Degree** — Institution (Year)
`;

  const newProfile: ResumeProfile = {
    id: `profile-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: name.trim() || "Untitled Resume",
    targetRole: targetRole.trim() || "General Role",
    content: content ?? defaultContent,
    updatedAt: new Date().toISOString(),
  };

  const profiles = getResumeProfiles();
  saveResumeProfiles([newProfile, ...profiles]);
  setActiveProfileId(newProfile.id);
  return newProfile;
}

/**
 * Duplicate an existing resume profile.
 */
export function duplicateResumeProfile(id: string): ResumeProfile | undefined {
  const existing = getResumeProfile(id);
  if (!existing) return undefined;

  return createResumeProfile({
    name: `${existing.name} (Copy)`,
    targetRole: existing.targetRole,
    content: existing.content,
  });
}

/**
 * Delete a resume profile by id.
 */
export function deleteResumeProfile(id: string): void {
  const profiles = getResumeProfiles();
  const filtered = profiles.filter((p) => p.id !== id);
  // Ensure at least one profile remains
  const finalProfiles = filtered.length > 0 ? filtered : SAMPLE_PROFILES;
  saveResumeProfiles(finalProfiles);

  const activeId = getActiveProfileId();
  if (activeId === id) {
    setActiveProfileId(finalProfiles[0].id);
  }
}

/**
 * Get active profile ID.
 */
export function getActiveProfileId(): string {
  if (typeof window === "undefined") {
    return SAMPLE_PROFILES[0].id;
  }
  const stored = localStorage.getItem(ACTIVE_PROFILE_KEY);
  if (stored) return stored;
  const profiles = getResumeProfiles();
  const fallback = profiles[0]?.id || SAMPLE_PROFILES[0].id;
  localStorage.setItem(ACTIVE_PROFILE_KEY, fallback);
  return fallback;
}

/**
 * Set active profile ID.
 */
export function setActiveProfileId(id: string): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(ACTIVE_PROFILE_KEY, id);
  } catch (err) {
    console.error("Failed to set active profile id:", err);
  }
}

/**
 * Helper to download content as a markdown file.
 */
export function exportProfileAsMarkdown(profile: ResumeProfile): void {
  if (typeof window === "undefined") return;

  const blob = new Blob([profile.content], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const sanitizedName = profile.name.toLowerCase().replace(/[^a-z0-9_-]/g, "_");
  a.href = url;
  a.download = `${sanitizedName || "resume"}.md`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ---------------------------------------------------------------------------
// 1-CLICK BACKUP & RESTORE ARCHIVE
// ---------------------------------------------------------------------------

export function exportBackupArchive(): string {
  const profiles = getResumeProfiles();
  const applications = getApplications();
  let searchPreferences;

  if (typeof window !== "undefined") {
    try {
      const rawPrefs = localStorage.getItem(SEARCH_PREFS_KEY);
      if (rawPrefs) searchPreferences = JSON.parse(rawPrefs);
    } catch {
      // ignore
    }
  }

  const archive: BackupArchive = {
    version: "1.0.0",
    exportedAt: new Date().toISOString(),
    profiles,
    applications,
    searchPreferences,
  };

  return JSON.stringify(archive, null, 2);
}

export function downloadBackupArchive(): void {
  if (typeof window === "undefined") return;
  const json = exportBackupArchive();
  const blob = new Blob([json], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const dateSlug = new Date().toISOString().split("T")[0];
  a.href = url;
  a.download = `flowfru_backup_${dateSlug}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function importBackupArchive(jsonString: string): {
  success: boolean;
  profileCount: number;
  applicationCount: number;
  error?: string;
} {
  try {
    const data = JSON.parse(jsonString);
    if (!data || typeof data !== "object") {
      return { success: false, profileCount: 0, applicationCount: 0, error: "Invalid JSON format." };
    }

    if (!Array.isArray(data.profiles) || data.profiles.length === 0) {
      return { success: false, profileCount: 0, applicationCount: 0, error: "Archive does not contain valid profiles." };
    }

    // Restore profiles
    saveResumeProfiles(data.profiles);
    setActiveProfileId(data.profiles[0].id);

    // Restore applications if present
    let appCount = 0;
    if (Array.isArray(data.applications)) {
      saveApplications(data.applications);
      appCount = data.applications.length;
    }

    // Restore search preferences if present
    if (data.searchPreferences && typeof window !== "undefined") {
      try {
        localStorage.setItem(SEARCH_PREFS_KEY, JSON.stringify(data.searchPreferences));
      } catch {
        // ignore
      }
    }

    return {
      success: true,
      profileCount: data.profiles.length,
      applicationCount: appCount,
    };
  } catch (err: any) {
    return {
      success: false,
      profileCount: 0,
      applicationCount: 0,
      error: err?.message || "Failed to parse backup archive.",
    };
  }
}

// ---------------------------------------------------------------------------
// APPLICATION PIPELINE CRM STORAGE
// ---------------------------------------------------------------------------

export function getApplications(): ApplicationRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(APPLICATIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveApplications(apps: ApplicationRecord[]): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(APPLICATIONS_STORAGE_KEY, JSON.stringify(apps));
  } catch (err) {
    console.error("Failed to save applications to localStorage:", err);
  }
}

export function saveApplication(app: ApplicationRecord): ApplicationRecord {
  const all = getApplications();
  const idx = all.findIndex((a) => a.id === app.id);
  let next: ApplicationRecord[];

  // Auto-flag follow-up if applied > 7 days ago and still in 'applied' stage
  const appliedDate = new Date(app.appliedDate).getTime();
  const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const needsFollowUp = app.stage === "applied" && appliedDate < sevenDaysAgo;

  const updated = {
    ...app,
    needsFollowUp,
  };

  if (idx >= 0) {
    next = [...all];
    next[idx] = updated;
  } else {
    next = [updated, ...all];
  }

  saveApplications(next);
  return updated;
}

export function deleteApplication(id: string): void {
  const all = getApplications();
  saveApplications(all.filter((a) => a.id !== id));
}

