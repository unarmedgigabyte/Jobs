import { normalizeGeoText } from "@/lib/countries";
import { normalizeSectorId } from "@/lib/sectors";

export type AtsBrowserSearchId =
  | "greenhouse"
  | "lever"
  | "ashby"
  | "workable"
  | "yc";

export interface AtsBrowserSearchLink {
  id: AtsBrowserSearchId;
  label: string;
  siteDomain: string;
  query: string;
  href: string;
}

const ATS_BROWSER_TARGETS: ReadonlyArray<{
  id: AtsBrowserSearchId;
  label: string;
  siteDomain: string;
}> = [
  { id: "greenhouse", label: "Greenhouse", siteDomain: "boards.greenhouse.io" },
  { id: "lever", label: "Lever", siteDomain: "jobs.lever.co" },
  { id: "ashby", label: "Ashby", siteDomain: "jobs.ashbyhq.com" },
  { id: "workable", label: "Workable", siteDomain: "apply.workable.com" },
  { id: "yc", label: "YC Jobs", siteDomain: "ycombinator.com/jobs" },
];

function buildRoleClause(role?: string | null, sector?: string | null): string {
  const cleanRole = (role ?? "").replace(/["<>]/g, " ").replace(/\s+/g, " ").trim();
  if (cleanRole) {
    return `"${cleanRole}"`;
  }

  const canonicalSector = normalizeSectorId(sector);
  if (canonicalSector === "data") {
    return '("Data Analyst" OR "Data Engineer" OR "Analytics" OR "BI")';
  }
  if (canonicalSector === "tech") {
    return '("Software Engineer" OR "Backend" OR "Frontend" OR "Full Stack")';
  }
  return '("Data" OR "Software Engineer" OR "Analyst")';
}

function buildLocationClause(location?: string | null): string {
  const trimmed = (location ?? "").replace(/["<>]/g, " ").replace(/\s+/g, " ").trim();
  if (!trimmed) return "";

  const norm = normalizeGeoText(trimmed);
  if (norm === "worldwide" || norm === "global") {
    return "";
  }
  if (norm === "remote" || norm === "remoto") {
    return '"Remote"';
  }
  if (
    norm === "mexico city" ||
    norm.startsWith("mexico city,") ||
    norm === "cdmx" ||
    norm.startsWith("cdmx,") ||
    norm === "ciudad de mexico" ||
    norm.startsWith("ciudad de mexico,")
  ) {
    return '("Mexico City" OR "CDMX" OR "Ciudad de México" OR "Mexico")';
  }
  if (norm === "mexico") {
    return '("Mexico" OR "México")';
  }

  return `"${trimmed}"`;
}

/**
 * Builds 1-click browser launch URLs for targeted Google `site:` ATS searches
 * (Greenhouse, Lever, Ashby, Workable, YC). Opens directly in the candidate's
 * browser with zero server-side Google scraping.
 */
export function buildAtsBrowserSearchLinks(input?: {
  role?: string | null;
  location?: string | null;
  sector?: string | null;
}): AtsBrowserSearchLink[] {
  const roleClause = buildRoleClause(input?.role, input?.sector);
  const locationClause = buildLocationClause(input?.location);

  return ATS_BROWSER_TARGETS.map((target) => {
    const parts = [`site:${target.siteDomain}`, roleClause];
    if (locationClause) {
      parts.push(locationClause);
    }
    const query = parts.join(" ");
    return {
      id: target.id,
      label: target.label,
      siteDomain: target.siteDomain,
      query,
      href: `https://www.google.com/search?q=${encodeURIComponent(query)}`,
    };
  });
}
