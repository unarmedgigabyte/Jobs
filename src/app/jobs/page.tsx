import { redirect } from "next/navigation";

export default async function LegacyJobsRedirectPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const nextParams = new URLSearchParams();

  for (const [key, value] of Object.entries(params)) {
    if (typeof value === "string" && value.trim()) {
      nextParams.set(key, value);
    } else if (Array.isArray(value)) {
      for (const item of value) {
        if (item.trim()) nextParams.append(key, item);
      }
    }
  }

  const query = nextParams.toString();
  redirect(query ? `/dashboard?${query}` : "/dashboard");
}
