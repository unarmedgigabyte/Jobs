import type { RawJob } from "./types";

export type CommunitySubmission = {
  url?: string;
  text?: string;
  image?: Blob;
};

export function parseCommunityText(text: string, source = "community"): RawJob {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const title = lines[0]?.slice(0, 180) || "Community engineering opportunity";
  const url = lines.find((line) => /^https?:\/\//i.test(line)) || "https://community.local/submission";
  return {
    id: `${source}-${hashText(text)}`,
    title,
    company: lines[1]?.slice(0, 120) || "Community submission",
    location: lines.find((line) => /mexico|quer[eé]taro|monterrey|chihuahua|sonora|remote/i.test(line)) || null,
    url,
    departments: [],
    postedAt: new Date().toISOString(),
    content: text.slice(0, 100_000),
    sector: "General",
    country: "Mexico",
  };
}

const MAX_COMMUNITY_RESPONSE_BYTES = 2 * 1024 * 1024;

function assertPublicUrl(value: string): URL {
  const parsed = new URL(value);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only HTTP(S) community URLs are accepted");
  }
  const hostname = parsed.hostname.toLowerCase();
  if (hostname === "localhost" || hostname.endsWith(".localhost") || hostname === "::1" ||
      /^(127|10|192\.168|169\.254)\./.test(hostname) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(hostname) || hostname.endsWith(".internal")) {
    throw new Error("Community URL must target a public host");
  }
  return parsed;
}

export async function fetchCommunityUrl(url: string): Promise<RawJob> {
  const parsed = assertPublicUrl(url);
  const response = await fetch(parsed, {
    redirect: "error",
    headers: { accept: "text/html,text/plain", "user-agent": "needjob-community/1.0" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const length = Number(response.headers.get("content-length") || 0);
  if (length > MAX_COMMUNITY_RESPONSE_BYTES) throw new Error("Community response is too large");
  const html = await response.text();
  if (new TextEncoder().encode(html).byteLength > MAX_COMMUNITY_RESPONSE_BYTES) {
    throw new Error("Community response is too large");
  }
  const text = html.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return parseCommunityText(`${text}\n${url}`, "community-url");
}

export async function parseCommunitySubmission(input: CommunitySubmission): Promise<RawJob> {
  if (input.text?.trim()) return parseCommunityText(input.text.trim());
  if (input.url?.trim()) return fetchCommunityUrl(input.url.trim());
  if (input.image) throw new Error("Image parsing requires configured Vision provider; submit text or URL instead");
  throw new Error("Provide URL, text, or image");
}

function hashText(text: string): string {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16);
}
