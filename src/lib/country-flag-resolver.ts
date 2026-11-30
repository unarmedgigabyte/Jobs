import { hasFlag } from "country-flag-icons";
import { getCountryByCode, normalizeGeoText } from "./countries";

export type ResolvedCountryFlag =
  | { kind: "country"; code: string; name: string }
  | { kind: "globe"; label: string };

const GLOBE_KEYWORDS = new Set([
  "worldwide",
  "remote",
  "global",
  "anywhere",
  "all",
  "international",
  "mundial",
  "remoto",
]);

export const GLOBE_FLAG_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 16" fill="none" data-flag="globe" aria-hidden="true">' +
  '<rect width="24" height="16" rx="2" fill="#E3F1FD"/>' +
  '<circle cx="12" cy="8" r="5.5" stroke="#1D5FA3" stroke-width="1.25"/>' +
  '<ellipse cx="12" cy="8" rx="2.6" ry="5.5" stroke="#1D5FA3" stroke-width="1.1"/>' +
  '<line x1="6.7" y1="8" x2="17.3" y2="8" stroke="#1D5FA3" stroke-width="1.1"/>' +
  '<line x1="7.8" y1="5.2" x2="16.2" y2="5.2" stroke="#1D5FA3" stroke-width="0.9"/>' +
  '<line x1="7.8" y1="10.8" x2="16.2" y2="10.8" stroke="#1D5FA3" stroke-width="0.9"/>' +
  "</svg>";

export function isSupportedFlagCode(code: string): boolean {
  const upper = code.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(upper) && hasFlag(upper);
}

export function resolveCountryFlag(input?: string | null): ResolvedCountryFlag {
  if (!input) {
    return { kind: "globe", label: "Worldwide" };
  }

  const trimmed = input.trim();
  if (!trimmed) {
    return { kind: "globe", label: "Worldwide" };
  }

  const normalized = normalizeGeoText(trimmed);
  if (GLOBE_KEYWORDS.has(normalized)) {
    const label = normalized === "remote" || normalized === "remoto" ? "Remote" : "Worldwide";
    return { kind: "globe", label };
  }

  const country = getCountryByCode(trimmed);
  if (country && isSupportedFlagCode(country.code)) {
    return { kind: "country", code: country.code, name: country.name };
  }

  const upper = trimmed.toUpperCase();
  if (isSupportedFlagCode(upper)) {
    return { kind: "country", code: upper, name: upper };
  }

  return { kind: "globe", label: "Worldwide" };
}

export function getCountryFlagUrl(input?: string | null): string | null {
  const resolved = resolveCountryFlag(input);
  if (resolved.kind === "country") {
    return `/api/flags/${resolved.code}`;
  }
  return null;
}
