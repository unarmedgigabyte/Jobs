import { normalizeGeoText } from "@/lib/countries";
import type { LocationOption } from "@/lib/location-types";

export const DEFAULT_FEED_PAGE = 1;
export const DEFAULT_FEED_PAGE_SIZE = 25;
export const ALLOWED_FEED_PAGE_SIZES = [25, 50] as const;

export type FeedPageSize = (typeof ALLOWED_FEED_PAGE_SIZES)[number];
export type PaginationToken = number | "ellipsis";

export interface FeedPaginationState {
  page: number;
  pageSize: FeedPageSize;
}

export interface FeedPaginationQueryParams {
  page: number;
  pageSize: FeedPageSize;
  searchQuery?: string;
  locationQuery?: string;
  locationOption?: LocationOption | null;
  includeGlobalRemoteBoards?: boolean;
  activeSector?: string;
  selectedCompany?: string;
  workplaceType?: string;
  experienceLevel?: string;
  includeUnlistedExperience?: boolean;
  employmentType?: string;
  datePosted?: string;
}

export function normalizeFeedPage(rawPage?: string | number | null): number {
  if (rawPage === undefined || rawPage === null) return DEFAULT_FEED_PAGE;
  if (typeof rawPage === "string" && rawPage.trim() === "") {
    return DEFAULT_FEED_PAGE;
  }
  const parsed =
    typeof rawPage === "number" ? rawPage : Number.parseInt(rawPage, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return DEFAULT_FEED_PAGE;
  return Math.trunc(parsed);
}

export function normalizeFeedPageSize(
  rawPageSize?: string | number | null
): FeedPageSize {
  if (rawPageSize === undefined || rawPageSize === null) {
    return DEFAULT_FEED_PAGE_SIZE;
  }
  if (typeof rawPageSize === "string" && rawPageSize.trim() === "") {
    return DEFAULT_FEED_PAGE_SIZE;
  }
  const parsed =
    typeof rawPageSize === "number"
      ? rawPageSize
      : Number.parseInt(rawPageSize, 10);
  if (parsed === 50) return 50;
  return 25;
}

export function computeTotalPages(
  totalCount: number,
  pageSize: number
): number {
  if (!Number.isFinite(totalCount) || totalCount <= 0) return 0;
  if (!Number.isFinite(pageSize) || pageSize <= 0) return 0;
  return Math.ceil(totalCount / pageSize);
}

export function computePaginationRange(
  page: number,
  pageSize: number
): { offset: number; from: number; to: number } {
  const safePage = normalizeFeedPage(page);
  const safeSize = Math.max(1, Math.trunc(pageSize));
  const offset = (safePage - 1) * safeSize;
  return {
    offset,
    from: offset,
    to: offset + safeSize - 1,
  };
}

export function buildPaginationTokens(
  currentPage: number,
  totalPages: number,
  siblingCount = 1
): PaginationToken[] {
  if (!Number.isFinite(totalPages) || totalPages <= 0) return [];
  const total = Math.trunc(totalPages);
  const current = Math.min(total, Math.max(1, normalizeFeedPage(currentPage)));

  if (total <= 7) {
    return Array.from({ length: total }, (_, idx) => idx + 1);
  }

  const tokens: PaginationToken[] = [];

  if (current <= 4) {
    for (let p = 1; p <= 5; p++) tokens.push(p);
    tokens.push("ellipsis", total);
    return tokens;
  }

  if (current >= total - 3) {
    tokens.push(1, "ellipsis");
    for (let p = total - 4; p <= total; p++) tokens.push(p);
    return tokens;
  }

  tokens.push(1, "ellipsis");
  const start = Math.max(2, current - siblingCount);
  const end = Math.min(total - 1, current + siblingCount);
  for (let p = start; p <= end; p++) tokens.push(p);
  tokens.push("ellipsis", total);
  return tokens;
}

export function resetPaginationForFilterChange(
  state: FeedPaginationState
): FeedPaginationState {
  return {
    page: DEFAULT_FEED_PAGE,
    pageSize: normalizeFeedPageSize(state.pageSize),
  };
}

export function updatePaginationPageSize(
  _state: FeedPaginationState,
  nextPageSize: string | number
): FeedPaginationState {
  return {
    page: DEFAULT_FEED_PAGE,
    pageSize: normalizeFeedPageSize(nextPageSize),
  };
}

function isDefaultMexicoCityLocation(
  locationQuery?: string,
  locationOption?: LocationOption | null
): boolean {
  const cityNorm = normalizeGeoText(locationOption?.city ?? "");
  if (
    cityNorm === "mexico city" ||
    cityNorm === "ciudad de mexico" ||
    cityNorm === "cdmx"
  ) {
    return true;
  }
  const norm = normalizeGeoText(locationQuery ?? "");
  return (
    norm === "mexico city" ||
    norm.startsWith("mexico city,") ||
    norm === "cdmx" ||
    norm.startsWith("cdmx,") ||
    norm === "ciudad de mexico" ||
    norm.startsWith("ciudad de mexico,")
  );
}

export function buildPublicJobsApiUrl(
  input: FeedPaginationQueryParams
): string {
  const params = new URLSearchParams();
  params.set("page", String(normalizeFeedPage(input.page)));
  params.set("pageSize", String(normalizeFeedPageSize(input.pageSize)));
  params.set("summary", "true");

  const trimmedLocation = (input.locationQuery ?? "").trim();

  if (input.includeGlobalRemoteBoards) {
    params.set("location", "Worldwide");
  } else if (
    !trimmedLocation ||
    isDefaultMexicoCityLocation(trimmedLocation, input.locationOption)
  ) {
    params.set("regionalOnly", "true");
  } else {
    const locationToken =
      input.locationOption?.kind === "city" && input.locationOption.city
        ? input.locationOption.city
        : input.locationOption?.kind === "country" && input.locationOption.label
          ? input.locationOption.label
          : trimmedLocation;
    params.set("location", locationToken);
  }

  const trimmedSearch = (input.searchQuery ?? "").trim();
  if (trimmedSearch) {
    params.set("q", trimmedSearch);
  }

  if (input.activeSector && input.activeSector !== "all") {
    params.set("sector", input.activeSector);
  }

  if (input.selectedCompany && input.selectedCompany !== "all") {
    params.set("company", input.selectedCompany);
  }

  if (input.workplaceType && input.workplaceType !== "all") {
    params.set("workplaceType", input.workplaceType);
  }

  if (input.experienceLevel) {
    params.set("experience", input.experienceLevel);
    if (input.includeUnlistedExperience === false) {
      params.set("includeUnlistedExperience", "false");
    }
  }

  if (input.employmentType && input.employmentType !== "all") {
    params.set("employmentType", input.employmentType);
  }

  if (input.datePosted && input.datePosted !== "any") {
    params.set("datePosted", input.datePosted);
  }

  return `/api/jobs?${params.toString()}`;
}
