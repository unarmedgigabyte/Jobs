import { createClient } from "@/lib/supabase/server";
import { prisma } from "@/lib/db";
import { decryptField, type EncryptedField } from "@/lib/encryption";
import { updateProfile } from "@/lib/profile-action";
import { PageHeader } from "@/components/layout/PageHeader";
import { FIELD, LABEL, SELECT_FIELD } from "@/lib/field-styles";

function decryptOrEmpty(field: unknown): string {
  return field ? decryptField(field as EncryptedField) : "";
}

export default async function ProfilePage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;

  let profile = null;
  let eeo = null;
  try {
    profile = await prisma.profile.findUnique({ where: { userId: user.id } });
    eeo = await prisma.eeoResponse.findUnique({ where: { userId: user.id } });
  } catch (err) {
    console.error("Failed to load profile:", err);
  }

  const address = decryptOrEmpty(profile?.addressEncrypted);
  const phone = decryptOrEmpty(profile?.phoneEncrypted);
  const gender = decryptOrEmpty(eeo?.genderEncrypted);
  const raceEthnicity = decryptOrEmpty(eeo?.raceEthnicityEncrypted);
  const veteranStatus = decryptOrEmpty(eeo?.veteranStatusEncrypted);
  const disabilityStatus = decryptOrEmpty(eeo?.disabilityStatusEncrypted);

  return (
    <>
      <PageHeader title="Profile" description="Update what you told us during onboarding." />
      <form action={updateProfile} className="mt-6 max-w-lg space-y-4 rounded-2xl bg-white p-6 shadow-md shadow-ink/5">
        <input name="fullName" defaultValue={profile?.fullName ?? ""} placeholder="Full name" className={FIELD} />
        <input name="address" defaultValue={address} placeholder="Street address" className={FIELD} />
        <div className="grid grid-cols-3 gap-3">
          <input name="city" defaultValue={profile?.city ?? ""} placeholder="City" className={FIELD} />
          <input name="region" defaultValue={profile?.region ?? ""} placeholder="State/region" className={FIELD} />
          <input name="country" defaultValue={profile?.country ?? ""} placeholder="Country" className={FIELD} />
        </div>
        <input name="phone" defaultValue={phone} placeholder="Phone" className={FIELD} />
        <input name="headline" defaultValue={profile?.headline ?? ""} placeholder="Headline" className={FIELD} />
        <input name="linkedin" defaultValue={profile?.linkedin ?? ""} placeholder="LinkedIn/portfolio" className={FIELD} />
        <input name="citizenshipStatus" defaultValue={profile?.citizenshipStatus ?? ""} placeholder="Citizenship status" className={FIELD} />
        <input name="applyCountries" defaultValue={profile?.applyCountries ?? ""} placeholder="Countries to apply in" className={FIELD} />

        <div className="border-t border-line pt-4">
          <p className="text-xs text-slate">
            Voluntary, same as during onboarding — answering doesn&apos;t affect your applications.
          </p>

          <label className={LABEL}>Gender</label>
          <select name="gender" defaultValue={gender} className={SELECT_FIELD}>
            <option value="">Prefer not to say</option>
            <option>Male</option>
            <option>Female</option>
            <option>Non-binary</option>
          </select>

          <label className={LABEL}>Race / ethnicity</label>
          <select name="raceEthnicity" defaultValue={raceEthnicity} className={SELECT_FIELD}>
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
          <select name="veteranStatus" defaultValue={veteranStatus} className={SELECT_FIELD}>
            <option value="">Prefer not to say</option>
            <option>I am not a veteran</option>
            <option>I am a veteran</option>
            <option>I am a protected veteran</option>
          </select>

          <label className={LABEL}>Disability status</label>
          <select name="disabilityStatus" defaultValue={disabilityStatus} className={SELECT_FIELD}>
            <option value="">Prefer not to say</option>
            <option>Yes, I have a disability</option>
            <option>No, I do not have a disability</option>
          </select>
        </div>

        <button type="submit" className="rounded-full bg-sky px-6 py-3 text-sm font-medium text-white">Save changes</button>
      </form>
    </>
  );
}
