"use client";

import type { ComponentType, SVGProps } from "react";
import * as FlagIcons from "country-flag-icons/react/3x2";
import { resolveCountryFlag } from "@/lib/country-flag-resolver";

export type CountryFlagSize = "xs" | "sm" | "md" | "lg";

export interface CountryFlagProps {
  /** ISO 3166-1 alpha-2 code (e.g. "MX"), country name/alias ("Mexico", "España"), or "Worldwide"/"Remote". */
  code?: string | null;
  size?: CountryFlagSize;
  className?: string;
  title?: string;
  /** Decorative by default (adjacent label provides accessible name). Set false when rendered standalone. */
  decorative?: boolean;
}

const SIZE_CLASSES: Record<CountryFlagSize, string> = {
  xs: "h-3 w-[18px]",
  sm: "h-3.5 w-[21px]",
  md: "h-4 w-6",
  lg: "h-5 w-[30px]",
};

type FlagSvgComponent = ComponentType<SVGProps<SVGSVGElement> & { title?: string }>;
const FLAG_COMPONENT_MAP = FlagIcons as unknown as Record<string, FlagSvgComponent | undefined>;

export function CountryFlag({
  code,
  size = "sm",
  className = "",
  title,
  decorative = true,
}: CountryFlagProps) {
  const resolved = resolveCountryFlag(code);
  const baseClass = `inline-block shrink-0 rounded-[2px] ring-1 ring-ink/10 ${SIZE_CLASSES[size]} ${className}`.trim();

  if (resolved.kind === "country") {
    const FlagSvg = FLAG_COMPONENT_MAP[resolved.code];
    if (FlagSvg) {
      const label = title ?? resolved.name;
      return (
        <FlagSvg
          className={baseClass}
          title={decorative ? undefined : label}
          aria-hidden={decorative ? true : undefined}
          aria-label={decorative ? undefined : label}
          role={decorative ? undefined : "img"}
          data-flag={resolved.code}
        />
      );
    }
  }

  const globeLabel = title ?? (resolved.kind === "globe" ? resolved.label : resolved.name);
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 16"
      fill="none"
      className={baseClass}
      aria-hidden={decorative ? true : undefined}
      aria-label={decorative ? undefined : globeLabel}
      role={decorative ? undefined : "img"}
      data-flag="globe"
    >
      <rect width="24" height="16" rx="2" fill="#E3F1FD" />
      <circle cx="12" cy="8" r="5.5" stroke="#1D5FA3" strokeWidth="1.25" />
      <ellipse cx="12" cy="8" rx="2.6" ry="5.5" stroke="#1D5FA3" strokeWidth="1.1" />
      <line x1="6.7" y1="8" x2="17.3" y2="8" stroke="#1D5FA3" strokeWidth="1.1" />
      <line x1="7.8" y1="5.2" x2="16.2" y2="5.2" stroke="#1D5FA3" strokeWidth="0.9" />
      <line x1="7.8" y1="10.8" x2="16.2" y2="10.8" stroke="#1D5FA3" strokeWidth="0.9" />
    </svg>
  );
}
