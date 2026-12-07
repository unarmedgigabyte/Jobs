import { updateProfile } from "@/lib/profile-action";
import {
  loadCandidateProfileAndEeo,
  type CandidateProfileAndEeoView,
} from "@/lib/profile-service";
import { ProfileWorkspace } from "@/components/profile/ProfileWorkspace";
import { DEFAULT_SCREENING_DEFAULTS } from "@/lib/screening-defaults";

export default async function ProfilePage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const { saved, error: actionError } = await searchParams;

  let data: CandidateProfileAndEeoView | null = null;
  let loadError: string | null = null;
  try {
    data = await loadCandidateProfileAndEeo();
  } catch (err) {
    loadError =
      err instanceof Error ? err.message : "Failed to load Candidate Profile.";
  }

  if (!data && !loadError) return null;

  const profile = data?.profile ?? {
    fullName: "",
    address: "",
    city: "",
    region: "",
    country: "",
    phone: "",
    headline: "",
    linkedin: "",
    primaryCitizenship: "MX",
    secondaryCitizenship: "",
    applyScope: "specific" as const,
    applyCountries: ["MX"],
    hideRestrictedCitizenshipJobs: false,
    employmentTypes: [],
    languageProficiencies: [],
    screeningDefaults: DEFAULT_SCREENING_DEFAULTS,
    syncedResumeId: null,
    syncedCareer: null,
  };

  const eeo = data?.eeo ?? {
    gender: "",
    raceEthnicity: "",
    veteranStatus: "",
    disabilityStatus: "",
  };

  const displayError = actionError || loadError;

  return (
    <ProfileWorkspace
      profile={profile}
      eeo={eeo}
      action={updateProfile}
      saved={saved === "1"}
      displayError={displayError}
    />
  );
}
