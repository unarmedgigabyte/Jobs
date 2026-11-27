import * as flagSvgMap from "country-flag-icons/string/3x2";
import {
  GLOBE_FLAG_SVG,
  isSupportedFlagCode,
  resolveCountryFlag,
  type ResolvedCountryFlag,
} from "./country-flag-resolver";

export {
  GLOBE_FLAG_SVG,
  isSupportedFlagCode,
  resolveCountryFlag,
  type ResolvedCountryFlag,
};

const FLAG_SVG_RECORD = flagSvgMap as unknown as Record<string, string>;

export function getCountryFlagSvg(input?: string | null): string {
  const resolved = resolveCountryFlag(input);
  if (resolved.kind === "country") {
    return FLAG_SVG_RECORD[resolved.code] ?? GLOBE_FLAG_SVG;
  }
  return GLOBE_FLAG_SVG;
}
