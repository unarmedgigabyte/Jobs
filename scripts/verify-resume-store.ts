import assert from "node:assert";
import type { ResumeProfile, ApplicationRecord } from "../src/lib/types";
import {
  SAMPLE_PROFILES,
  getResumeProfiles,
  getResumeProfile,
  saveResumeProfile,
  createResumeProfile,
  duplicateResumeProfile,
  deleteResumeProfile,
  getActiveProfileId,
  setActiveProfileId,
  getApplications,
  saveApplication,
  deleteApplication,
  exportBackupArchive,
  importBackupArchive,
  STORAGE_KEY,
  ACTIVE_PROFILE_KEY,
} from "../src/lib/resume-storage";

// 1. Verify TypeScript types and sample profiles
console.log("Checking sample profiles...");
assert(Array.isArray(SAMPLE_PROFILES), "SAMPLE_PROFILES should be an array");
assert(SAMPLE_PROFILES.length >= 2, "Must include at least 2 sample profiles");

const opsProfile = SAMPLE_PROFILES.find((p) => p.name === "Operations CV");
assert(opsProfile, "Operations CV profile must exist");
assert(opsProfile.targetRole.toLowerCase().includes("operations"), "Operations CV targetRole mismatch");
assert(opsProfile.content.includes("# Jordan Alvarez"), "Operations CV content mismatch");

const mechProfile = SAMPLE_PROFILES.find((p) => p.name === "Mechanical Engineering CV");
assert(mechProfile, "Mechanical Engineering CV profile must exist");
assert(mechProfile.targetRole.toLowerCase().includes("mechanical"), "Mechanical Engineering CV targetRole mismatch");
assert(mechProfile.content.includes("# Jordan Alvarez, PE"), "Mechanical Engineering CV content mismatch");

// Verify type conformance
const checkType: ResumeProfile = {
  id: "test-id",
  name: "Test Name",
  targetRole: "Test Role",
  content: "Test Content",
  updatedAt: new Date().toISOString(),
};
assert.strictEqual(checkType.id, "test-id");

// 2. Mock localStorage for Node.js environment
const mockStorage: Record<string, string> = {};
(global as unknown as { window: unknown }).window = {
  localStorage: {
    getItem: (key: string) => mockStorage[key] ?? null,
    setItem: (key: string, value: string) => {
      mockStorage[key] = value;
    },
    removeItem: (key: string) => {
      delete mockStorage[key];
    },
    clear: () => {
      for (const k in mockStorage) delete mockStorage[k];
    },
  },
};
(global as unknown as { localStorage: unknown }).localStorage = (
  global as unknown as { window: { localStorage: unknown } }
).window.localStorage;

console.log("Checking Storage CRUD methods in mock localStorage environment...");

// Test initial load seeds SAMPLE_PROFILES
const initialProfiles = getResumeProfiles();
assert.strictEqual(initialProfiles.length, 2, "Should initialize with 2 sample profiles");
assert(mockStorage[STORAGE_KEY], "Should persist initial profiles to storage");

// Test getActiveProfileId
const activeId = getActiveProfileId();
assert.strictEqual(activeId, SAMPLE_PROFILES[0].id, "Default active profile id should be first sample");

// Test setActiveProfileId
setActiveProfileId("profile-mech");
assert.strictEqual(getActiveProfileId(), "profile-mech");

// Test createResumeProfile
const created = createResumeProfile({
  name: "Frontend Specialist CV",
  targetRole: "Staff Frontend Architect",
  content: "# Custom Content",
});
assert(created.id.startsWith("profile-"), "Created profile id format");
assert.strictEqual(created.name, "Frontend Specialist CV");
assert.strictEqual(created.targetRole, "Staff Frontend Architect");
assert.strictEqual(created.content, "# Custom Content");

const afterCreate = getResumeProfiles();
assert.strictEqual(afterCreate.length, 3, "Profile list should now contain 3 profiles");
assert.strictEqual(getActiveProfileId(), created.id, "Active profile should switch to newly created profile");

// Test getResumeProfile
const retrieved = getResumeProfile(created.id);
assert(retrieved, "Should retrieve newly created profile");
assert.strictEqual(retrieved?.name, "Frontend Specialist CV");

// Test saveResumeProfile (update)
created.content = "# Updated Content";
const saved = saveResumeProfile(created);
assert.strictEqual(saved.content, "# Updated Content");
const retrievedAfterUpdate = getResumeProfile(created.id);
assert.strictEqual(retrievedAfterUpdate?.content, "# Updated Content");

// Test duplicateResumeProfile
const duplicated = duplicateResumeProfile(created.id);
assert(duplicated, "Duplication should succeed");
assert.strictEqual(duplicated?.name, "Frontend Specialist CV (Copy)");
assert.strictEqual(duplicated?.targetRole, "Staff Frontend Architect");
assert.strictEqual(getResumeProfiles().length, 4, "Profiles count after duplication should be 4");

// Test deleteResumeProfile
deleteResumeProfile(created.id);
assert.strictEqual(getResumeProfile(created.id), undefined, "Deleted profile should no longer exist");
assert.strictEqual(getResumeProfiles().length, 3, "Profiles count after delete should be 3");

// Test Applications CRM Storage & 7-day follow-up
console.log("Checking Applications CRM methods...");
const newApp: ApplicationRecord = {
  id: "app_test_1",
  jobId: "safran_123",
  jobTitle: "Aerodynamics Engineer",
  company: "Safran",
  location: "Querétaro, MX",
  appliedDate: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString(), // 10 days ago
  stage: "applied",
  resumeProfileId: "profile-ops",
  resumeProfileName: "Operations CV",
};

saveApplication(newApp);
const apps = getApplications();
assert.strictEqual(apps.length, 1, "Should have 1 saved application");
assert.strictEqual(apps[0].needsFollowUp, true, "Should automatically flag 10-day old application for follow-up");

// Update stage to interview
saveApplication({
  ...apps[0],
  stage: "interview",
});
const updatedApps = getApplications();
assert.strictEqual(updatedApps[0].stage, "interview");
assert.strictEqual(updatedApps[0].needsFollowUp, false, "Interview stage should not need follow up");

// Test Backup & Restore JSON
console.log("Checking 1-Click Backup Archive & Restore...");
const jsonArchive = exportBackupArchive();
assert(jsonArchive.includes("version"), "Archive must contain version string");
assert(jsonArchive.includes("profiles"), "Archive must contain profiles array");
assert(jsonArchive.includes("applications"), "Archive must contain applications array");

// Import archive
const importResult = importBackupArchive(jsonArchive);
assert.strictEqual(importResult.success, true, "Archive import should succeed");
assert(importResult.profileCount >= 2, "Should restore profiles");
assert.strictEqual(importResult.applicationCount, 1, "Should restore applications");

// Clean up
deleteApplication("app_test_1");
assert.strictEqual(getApplications().length, 0, "Applications list should be empty after deletion");

console.log("All resume storage, CRM, and backup checks passed successfully!");

