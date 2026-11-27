import { redirect } from "next/navigation";

export default async function LegacyJobDetailRedirectPage({
  params,
  searchParams,
}: {
  params: Promise<{ jobId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ jobId }, queryObj] = await Promise.all([params, searchParams]);
  const nextParams = new URLSearchParams();

  for (const [key, value] of Object.entries(queryObj)) {
    if (typeof value === "string" && value.trim()) {
      nextParams.set(key, value);
    }
  }

  if (jobId.trim() && !nextParams.has("jobId")) {
    nextParams.set("jobId", jobId.trim());
  }

  redirect(`/dashboard?${nextParams.toString()}`);
}
