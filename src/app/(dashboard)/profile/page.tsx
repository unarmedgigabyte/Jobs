import { updateProfile } from "@/lib/profile-action";
import {
  loadCandidateProfileAndEeo,
  type CandidateProfileAndEeoView,
} from "@/lib/profile-service";
import { PageHeader } from "@/components/layout/PageHeader";
import { CountrySelect } from "@/components/onboarding/CountrySelect";
import { CountryMultiSelect } from "@/components/onboarding/CountryMultiSelect";
import { FIELD, LABEL, SELECT_FIELD } from "@/lib/field-styles";

const EMPLOYMENT_TYPES = ["Full-time", "Part-time", "Contract", "Internship"];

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
  };

  const eeo = data?.eeo ?? {
    gender: "",
    raceEthnicity: "",
    veteranStatus: "",
    disabilityStatus: "",
  };

  const displayError = actionError || loadError;

  return (
    <>
      <PageHeader
        title="Candidate Profile"
        description="Manage your encrypted contact details, Citizenship, Apply Scope, and isolated EEO Responses."
      />
      <form
        action={updateProfile}
        className="mt-6 max-w-lg space-y-4 rounded-2xl bg-white p-6 shadow-md shadow-ink/5"
      >
        {saved === "1" && !displayError && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800">
            Candidate Profile and EEO Responses saved.
          </div>
        )}

        {displayError && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800"
          >
            {displayError}
          </div>
        )}

        <div>
          <label className={LABEL}>Full name</label>
          <input
            name="fullName"
            defaultValue={profile.fullName}
            placeholder="Full name"
            className={FIELD}
          />
        </div>

        <div>
          <label className={LABEL}>Street address (encrypted, leave blank to clear)</label>
          <input
            name="address"
            defaultValue={profile.address}
            placeholder="Street address"
            className={FIELD}
          />
        </div>

        <div className="grid grid-cols-3 gap-3">
          <input
            name="city"
            defaultValue={profile.city}
            placeholder="City"
            className={FIELD}
          />
          <input
            name="region"
            defaultValue={profile.region}
            placeholder="State/region"
            className={FIELD}
          />
          <input
            name="country"
            defaultValue={profile.country}
            placeholder="Country"
            className={FIELD}
          />
        </div>

        <div>
          <label className={LABEL}>Phone (encrypted, leave blank to clear)</label>
          <input
            name="phone"
            defaultValue={profile.phone}
            placeholder="Phone"
            className={FIELD}
          />
        </div>

        <div>
          <label className={LABEL}>Headline</label>
          <input
            name="headline"
            defaultValue={profile.headline}
            placeholder="e.g. Senior Data Analyst"
            className={FIELD}
          />
        </div>

        <div>
          <label className={LABEL}>LinkedIn / portfolio</label>
          <input
            name="linkedin"
            defaultValue={profile.linkedin}
            placeholder="https://linkedin.com/in/username"
            className={FIELD}
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <CountrySelect
            id="primaryCitizenship"
            name="primaryCitizenship"
            label="Primary citizenship"
            defaultValue={profile.primaryCitizenship || "MX"}
          />
          <CountrySelect
            id="secondaryCitizenship"
            name="secondaryCitizenship"
            label="Secondary citizenship (optional)"
            defaultValue={profile.secondaryCitizenship}
            placeholder="None"
            allowEmpty
          />
        </div>

        <CountryMultiSelect
          name="applyCountries"
          label="Apply Scope (target countries)"
          initialCountries={profile.applyCountries}
        />

        <div>
          <label className={LABEL}>Employment type</label>
          <div className="flex flex-wrap gap-2">
            {EMPLOYMENT_TYPES.map((type) => (
              <label
                key={type}
                className="flex items-center gap-2 rounded-full border border-ink/15 px-3 py-1.5 text-xs text-ink has-[:checked]:border-sky-deep has-[:checked]:bg-sky-soft"
              >
                <input
                  type="checkbox"
                  name="employmentTypes"
                  value={type}
                  defaultChecked={profile.employmentTypes.includes(type)}
                  className="accent-sky"
                />
                {type}
              </label>
            ))}
          </div>
        </div>

        <label className="flex cursor-pointer items-start gap-3 text-xs text-ink">
          <input
            type="checkbox"
            name="hideRestrictedCitizenshipJobs"
            defaultChecked={profile.hideRestrictedCitizenshipJobs}
            className="mt-0.5 rounded accent-sky"
          />
          <span>Hide roles that require citizenship or work authorization I do not hold</span>
        </label>

        <div className="border-t border-line pt-4">
          <p className="text-xs text-slate">
            Voluntary EEO Responses are encrypted in an isolated store. Select &ldquo;Prefer not to
            say&rdquo; to erase any stored value.
          </p>

          <label className={LABEL}>Gender</label>
          <select name="gender" defaultValue={eeo.gender} className={SELECT_FIELD}>
            <option value="">Prefer not to say</option>
            <option>Male</option>
            <option>Female</option>
            <option>Non-binary</option>
          </select>

          <label className={LABEL}>Race / ethnicity</label>
          <select
            name="raceEthnicity"
            defaultValue={eeo.raceEthnicity}
            className={SELECT_FIELD}
          >
            <option value="">Prefer not to say</option>
            <option>American Indian or Alaska Native</option>
            <option>Asian</option>
            <option>Black or African American</option>
            <option>Hispanic or Latino</option>
            <option>Native Hawaiian or Other Pacific Islander</option>
            <option>White</option>
            <option>Two or more races</option>
          </select>

          <label className={LABEL}>Veteran status</label>
          <select
            name="veteranStatus"
            defaultValue={eeo.veteranStatus}
            className={SELECT_FIELD}
          >
            <option value="">Prefer not to say</option>
            <option>I am not a veteran</option>
            <option>I am a veteran</option>
            <option>I am a protected veteran</option>
          </select>

          <label className={LABEL}>Disability status</label>
          <select
            name="disabilityStatus"
            defaultValue={eeo.disabilityStatus}
            className={SELECT_FIELD}
          >
            <option value="">Prefer not to say</option>
            <option>Yes, I have a disability</option>
            <option>No, I do not have a disability</option>
          </select>
        </div>

        <button
          type="submit"
          className="rounded-full bg-sky px-6 py-3 text-sm font-medium text-white"
        >
          Save changes
        </button>
      </form>
    </>
  );
}
