import { NextResponse } from "next/server";
import { getCountryFlagSvg, isSupportedFlagCode } from "./country-flags";

function normalizeFlagRouteCode(rawCode: string): string | null {
  const trimmed = rawCode.trim();
  if (!trimmed) return null;
  const withoutExt = trimmed.toLowerCase().endsWith(".svg")
    ? trimmed.slice(0, -4)
    : trimmed;
  const upper = withoutExt.toUpperCase();
  if (!/^[A-Z]{2}$/.test(upper)) return null;
  if (!isSupportedFlagCode(upper)) return null;
  return upper;
}

export async function handleGetCountryFlag(rawCode: string): Promise<NextResponse> {
  const code = normalizeFlagRouteCode(rawCode);
  if (!code) {
    return new NextResponse("Flag not found", {
      status: 404,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "public, max-age=3600",
      },
    });
  }

  const svg = getCountryFlagSvg(code);
  return new NextResponse(svg, {
    status: 200,
    headers: {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
