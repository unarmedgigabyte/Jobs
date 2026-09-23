"use client";

import { useState } from "react";

const SHADES = ["#1D5FA3", "#2E8FE0", "#5BA8EA", "#0F4A84"];

function shadeFor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash << 5) - hash + name.charCodeAt(i);
    hash |= 0;
  }
  return SHADES[Math.abs(hash) % SHADES.length];
}

export function companyDomain(company: string): string | null {
  const normalized = company
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  return normalized.length ? `${normalized.join("")}.com` : null;
}

export function CompanyBadge({ company }: { company: string }) {
  const [logoFailed, setLogoFailed] = useState(false);
  const initials = company
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase())
    .join("");
  const domain = companyDomain(company);

  return (
    <div
      className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl font-display text-sm text-white"
      style={{ backgroundColor: shadeFor(company) }}
      aria-label={`${company} logo`}
    >
      {domain && !logoFailed ? (
        <img
          src={`https://logo.clearbit.com/${domain}`}
          alt=""
          className="h-full w-full object-contain bg-white p-1"
          onError={() => setLogoFailed(true)}
        />
      ) : (
        <span aria-hidden>{initials || "?"}</span>
      )}
    </div>
  );
}
