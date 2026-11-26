import type { FreshnessVerdict } from "@/lib/db-types";
import { getFreshnessBadgeMeta } from "@/lib/freshness-badge";

export function FreshnessBadge({
  verdict,
}: {
  verdict?: FreshnessVerdict | null;
}) {
  const meta = getFreshnessBadgeMeta(verdict);
  if (!meta) return null;

  return (
    <span
      className={`rounded-full border px-2 py-0.5 text-2xs font-semibold ${meta.className}`}
      title={meta.title}
    >
      {meta.label}
    </span>
  );
}
