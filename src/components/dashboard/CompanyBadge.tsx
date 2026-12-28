"use client";

import { useEffect, useState } from "react";
import {
  buildCompanyLogoUrl,
  normalizeCompanyName,
  resolveCompanyDomain,
} from "@/lib/company-logo";

const SHADES = ["#1D5FA3", "#2E8FE0", "#5BA8EA", "#0F4A84"];

function shadeFor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash << 5) - hash + name.charCodeAt(i);
    hash |= 0;
  }
  return SHADES[Math.abs(hash) % SHADES.length];
}

export function companyDomain(
  company: string,
  sourceUrl?: string | null
): string | null {
  return resolveCompanyDomain(company, sourceUrl);
}

const SIZE_CLASSES = {
  sm: "h-9 w-9 rounded-lg text-xs",
  md: "h-11 w-11 rounded-xl text-sm",
  lg: "h-12 w-12 rounded-xl text-base",
} as const;

export function CompanyBadge({
  company,
  sourceUrl,
  size = "md",
}: {
  company: string;
  sourceUrl?: string | null;
  size?: "sm" | "md" | "lg";
}) {
  const displayCompany = normalizeCompanyName(company, sourceUrl) || company;
  const domain = resolveCompanyDomain(displayCompany, sourceUrl);
  const logoUrl = buildCompanyLogoUrl(domain);
  const [logoFailed, setLogoFailed] = useState(false);

  // Reset image failure state whenever switching to a different company or domain
  useEffect(() => {
    setLogoFailed(false);
  }, [logoUrl]);

  const initials = displayCompany
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase())
    .join("");

  return (
    <div
      className={`flex shrink-0 items-center justify-center overflow-hidden border border-line/70 font-display font-semibold text-white shadow-2xs ${SIZE_CLASSES[size]}`}
      style={{ backgroundColor: shadeFor(displayCompany) }}
      aria-label={`${displayCompany} logo`}
    >
      {logoUrl && !logoFailed ? (
        <img
          src={logoUrl}
          alt=""
          loading="lazy"
          decoding="async"
          className="h-full w-full bg-white object-contain p-1"
          onError={() => setLogoFailed(true)}
          onLoad={(event) => {
            // Google Favicons returns a generic 16x16 globe when a domain has no real favicon
            const img = event.currentTarget;
            if (img.naturalWidth <= 16 && img.naturalHeight <= 16) {
              setLogoFailed(true);
            }
          }}
        />
      ) : (
        <span aria-hidden>{initials || "?"}</span>
      )}
    </div>
  );
}
