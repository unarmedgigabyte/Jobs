import {
  POPULAR_LOCATIONS,
  getCountryByCode,
  normalizeGeoText,
  searchCountries,
} from "./countries";
import {
  REMOTE_LOCATION_OPTION,
  WORLDWIDE_LOCATION_OPTION,
  type LocationKind,
  type LocationOption,
} from "./location-types";

export interface InstantLocationFallbackOptions {
  query: string;
  limit?: number;
  includeWorldwide?: boolean;
  includeRemote?: boolean;
  kinds?: LocationKind[];
}

const CITY_ALIASES_BY_KEY: Record<string, string[]> = {
  "MX:mexico city": ["cdmx", "ciudad de mexico", "df", "distrito federal", "mex city"],
  "MX:monterrey": ["mty", "monterrey nuevo leon"],
  "MX:guadalajara": ["gdl", "guadalajara jalisco"],
  "MX:queretaro": ["qro", "santiago de queretaro"],
  "MX:tijuana": ["tj"],
  "US:new york": ["nyc", "new york city"],
  "US:san francisco": ["sf", "bay area"],
  "US:los angeles": ["la"],
  "AR:buenos aires": ["caba"],
  "BR:sao paulo": ["sp"],
  "DE:munich": ["munchen"],
};

const WORLDWIDE_ALIASES = ["worldwide", "global", "anywhere", "mundial", "mundo"];
const REMOTE_ALIASES = ["remote", "remoto", "wfh", "teletrabajo"];

const PRECOMPUTED_POPULAR_CITIES = POPULAR_LOCATIONS.map((loc) => {
  const normCity = normalizeGeoText(loc.city);
  const normRegion = normalizeGeoText(loc.region);
  const normCountry = normalizeGeoText(loc.countryName);
  const aliases = CITY_ALIASES_BY_KEY[`${loc.countryCode}:${normCity}`] ?? [];
  const option: LocationOption = {
    id: `city:${loc.countryCode}:${loc.region}:${loc.city}`,
    kind: "city",
    label: `${loc.city}, ${loc.region}, ${loc.countryName}`,
    city: loc.city,
    region: loc.region,
    countryCode: loc.countryCode,
    countryName: loc.countryName,
  };
  return {
    option,
    normCity,
    normHay: `${normCity} ${normRegion} ${normCountry}`,
    aliases,
  };
});

export function buildInstantLocationFallback({
  query,
  limit = 12,
  includeWorldwide = true,
  includeRemote = true,
  kinds,
}: InstantLocationFallbackOptions): LocationOption[] {
  const safeLimit = Math.max(1, Math.min(50, Number.isFinite(limit) ? Math.floor(limit) : 12));
  const allowed = kinds && kinds.length > 0 ? new Set(kinds) : null;
  const allow = (kind: LocationKind) => {
    if (kind === "worldwide" && !includeWorldwide) return false;
    if (kind === "remote" && !includeRemote) return false;
    if (allowed && !allowed.has(kind)) return false;
    return true;
  };

  const q = normalizeGeoText(query);

  if (!q) {
    const out: LocationOption[] = [];
    if (allow("worldwide")) out.push(WORLDWIDE_LOCATION_OPTION);
    if (allow("remote")) out.push(REMOTE_LOCATION_OPTION);
    if (allow("city")) {
      for (const entry of PRECOMPUTED_POPULAR_CITIES.slice(0, 6)) {
        out.push(entry.option);
      }
    }
    return out.slice(0, safeLimit);
  }

  const scored: Array<{ option: LocationOption; score: number }> = [];

  if (allow("worldwide")) {
    if (WORLDWIDE_ALIASES.some((a) => a === q)) {
      scored.push({ option: WORLDWIDE_LOCATION_OPTION, score: 1000 });
    } else if (WORLDWIDE_ALIASES.some((a) => a.startsWith(q))) {
      scored.push({ option: WORLDWIDE_LOCATION_OPTION, score: 850 });
    }
  }

  if (allow("remote")) {
    if (REMOTE_ALIASES.some((a) => a === q)) {
      scored.push({ option: REMOTE_LOCATION_OPTION, score: 980 });
    } else if (REMOTE_ALIASES.some((a) => a.startsWith(q))) {
      scored.push({ option: REMOTE_LOCATION_OPTION, score: 830 });
    }
  }

  if (allow("city")) {
    for (let i = 0; i < PRECOMPUTED_POPULAR_CITIES.length; i++) {
      const entry = PRECOMPUTED_POPULAR_CITIES[i];
      let score = 0;
      if (entry.normCity === q || entry.aliases.some((a) => a === q)) {
        score = 920 - i;
      } else if (entry.normCity.startsWith(q) || entry.aliases.some((a) => a.startsWith(q))) {
        score = 740 - i;
      } else if (entry.normHay.includes(q) || entry.aliases.some((a) => a.includes(q))) {
        score = 480 - i;
      }
      if (score > 0) {
        scored.push({ option: entry.option, score });
      }
    }
  }

  if (allow("country")) {
    const exactCountryCode = getCountryByCode(query)?.code;
    const countries = searchCountries(query).slice(0, 4);
    for (let i = 0; i < countries.length; i++) {
      const c = countries[i];
      const isExact = exactCountryCode === c.code;
      scored.push({
        option: {
          id: `country:${c.code}`,
          kind: "country",
          label: c.name,
          city: "",
          region: "",
          countryCode: c.code,
          countryName: c.name,
        },
        score: isExact ? 880 - i : 620 - i,
      });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, safeLimit).map((item) => item.option);
}
