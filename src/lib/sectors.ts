import sectorsData from "../../config/sectors.json";

export interface ClusterDefinition {
  id: string;
  name: string;
  keywords?: string[];
}

export interface SectorDefinition {
  id: string;
  name: string;
  description: string;
  defaultCountry: string;
  clusters: ClusterDefinition[];
  defaultKeywords: string[];
}

export interface SectorConfigRoot {
  sectors: SectorDefinition[];
}

export function getSectors(): SectorDefinition[] {
  return (sectorsData as SectorConfigRoot).sectors;
}

export function getSectorById(sectorId: string): SectorDefinition | undefined {
  return getSectors().find((s) => s.id.toLowerCase() === sectorId.toLowerCase());
}

/**
 * Maps arbitrary city / state / text location string to a standardized aerospace/sector cluster.
 */
export function detectCluster(locationStr: string, sectorId: string = "aerospace"): string {
  const locLower = (locationStr || "").toLowerCase();
  const sector = getSectorById(sectorId) || getSectors()[0];

  for (const cluster of sector.clusters) {
    if (cluster.id === "all" || !cluster.keywords) continue;
    for (const kw of cluster.keywords) {
      if (locLower.includes(kw.toLowerCase())) {
        return cluster.name;
      }
    }
  }

  // Fallback defaults
  if (locLower.includes("remote") || locLower.includes("remoto")) {
    return "Remote";
  }

  return "Mexico / Other Hub";
}

/**
 * Detects whether a job description contains ITAR / US Person / export control restrictions.
 */
export function detectItarRestrictions(text: string): boolean {
  if (!text) return false;
  const lower = text.toLowerCase();
  const itarPatterns = [
    /\bitar\b/,
    /u\.?s\.?\s*person/,
    /export\s*control/,
    /defense\s*trade/,
    /security\s*clearance/,
    /restricted\s*citizenship/,
    /ear\s*compliance/,
    /us\s*citizenship\s*required/,
  ];

  return itarPatterns.some((pattern) => pattern.test(lower));
}

/**
 * Extracts required years of experience from job text.
 */
export function extractYearsOfExperience(text: string): number | null {
  if (!text) return null;
  const match = text.match(/(\d+)\+?\s*(?:to|-)\s*(\d+)?\s*(?:years?|yrs?|años?)/i) ||
                text.match(/(\d+)\+?\s*(?:years?|yrs?|años?)/i);
  if (match) {
    return parseInt(match[1], 10);
  }
  return null;
}
