import { Country, State, City } from "country-state-city";
import { COUNTRY_ALIASES_BY_CODE, normalizeGeoText } from "./countries";
import {
  MEXICO_CITY_LOCATION_OPTION,
  REMOTE_LOCATION_OPTION,
  WORLDWIDE_LOCATION_OPTION,
  type LocationKind,
  type LocationOption,
} from "./location-types";

export interface WorldwideLocationSearchOptions {
  q?: string;
  limit?: number;
  includeWorldwide?: boolean;
  includeRemote?: boolean;
  kinds?: LocationKind[];
}

interface IndexedEntry {
  option: LocationOption;
  normPrimary: string;
  normRegion: string;
  normCountry: string;
  normFull: string;
  normAliases: string[];
  priorityBoost: number; // Higher = better tie-breaker (MX hubs > LatAm hubs > global hubs > normal)
}

interface PriorityHubConfig {
  countryCode: string;
  stateCode?: string;
  cityMatch: string; // normalized city name in country-state-city
  canonicalCity?: string;
  canonicalRegion?: string;
  aliases?: string[];
  boost: number;
}

const PRIORITY_HUBS: PriorityHubConfig[] = [
  // Mexico major hubs
  {
    countryCode: "MX",
    stateCode: "CDMX",
    cityMatch: "ciudad de mexico",
    canonicalCity: "Mexico City",
    canonicalRegion: "CDMX",
    aliases: ["mexico city", "ciudad de mexico", "cdmx", "df", "distrito federal", "mex city"],
    boost: 500,
  },
  {
    countryCode: "MX",
    stateCode: "NLE",
    cityMatch: "monterrey",
    aliases: ["mty", "monterrey nuevo leon"],
    boost: 420,
  },
  {
    countryCode: "MX",
    stateCode: "JAL",
    cityMatch: "guadalajara",
    aliases: ["gdl", "guadalajara jalisco"],
    boost: 410,
  },
  {
    countryCode: "MX",
    stateCode: "QUE",
    cityMatch: "santiago de queretaro",
    canonicalCity: "Querétaro",
    canonicalRegion: "Querétaro",
    aliases: ["queretaro", "santiago de queretaro", "qro"],
    boost: 380,
  },
  {
    countryCode: "MX",
    stateCode: "PUE",
    cityMatch: "puebla",
    aliases: ["puebla de zaragoza"],
    boost: 350,
  },
  {
    countryCode: "MX",
    stateCode: "BCN",
    cityMatch: "tijuana",
    aliases: ["tj"],
    boost: 340,
  },
  {
    countryCode: "MX",
    stateCode: "YUC",
    cityMatch: "merida",
    aliases: ["merida yucatan"],
    boost: 330,
  },
  {
    countryCode: "MX",
    stateCode: "ROO",
    cityMatch: "cancun",
    boost: 320,
  },
  {
    countryCode: "MX",
    stateCode: "CHH",
    cityMatch: "ciudad juarez",
    aliases: ["juarez"],
    boost: 310,
  },
  // LatAm hubs
  { countryCode: "CO", stateCode: "DC", cityMatch: "bogota", boost: 280 },
  { countryCode: "CO", stateCode: "ANT", cityMatch: "medellin", boost: 260 },
  { countryCode: "AR", stateCode: "C", cityMatch: "buenos aires", aliases: ["caba"], boost: 280 },
  { countryCode: "CL", stateCode: "RM", cityMatch: "santiago", boost: 270 },
  { countryCode: "BR", stateCode: "SP", cityMatch: "sao paulo", aliases: ["sp"], boost: 280 },
  { countryCode: "PE", stateCode: "LMA", cityMatch: "lima", boost: 260 },
  { countryCode: "CR", stateCode: "SJ", cityMatch: "san jose", boost: 240 },
  { countryCode: "UY", stateCode: "MO", cityMatch: "montevideo", boost: 240 },
  // Global major tech/finance hubs
  { countryCode: "ES", stateCode: "MD", cityMatch: "madrid", boost: 300 },
  { countryCode: "ES", stateCode: "CT", cityMatch: "barcelona", boost: 295 },
  { countryCode: "US", stateCode: "NY", cityMatch: "new york city", canonicalCity: "New York", aliases: ["nyc", "new york city", "new york"], boost: 290 },
  { countryCode: "US", stateCode: "CA", cityMatch: "san francisco", aliases: ["sf", "bay area"], boost: 285 },
  { countryCode: "US", stateCode: "TX", cityMatch: "austin", boost: 280 },
  { countryCode: "US", stateCode: "FL", cityMatch: "miami", boost: 275 },
  { countryCode: "US", stateCode: "WA", cityMatch: "seattle", boost: 270 },
  { countryCode: "US", stateCode: "IL", cityMatch: "chicago", boost: 265 },
  { countryCode: "US", stateCode: "MA", cityMatch: "boston", boost: 265 },
  { countryCode: "US", stateCode: "CA", cityMatch: "los angeles", aliases: ["la"], boost: 265 },
  { countryCode: "CA", stateCode: "ON", cityMatch: "toronto", boost: 270 },
  { countryCode: "CA", stateCode: "QC", cityMatch: "montreal", boost: 265 },
  { countryCode: "CA", stateCode: "BC", cityMatch: "vancouver", boost: 260 },
  { countryCode: "GB", stateCode: "ENG", cityMatch: "london", boost: 290 },
  { countryCode: "FR", stateCode: "IDF", cityMatch: "paris", boost: 280 },
  { countryCode: "DE", stateCode: "BE", cityMatch: "berlin", boost: 280 },
  { countryCode: "DE", stateCode: "BY", cityMatch: "munich", aliases: ["munchen"], boost: 265 },
  { countryCode: "NL", stateCode: "NH", cityMatch: "amsterdam", boost: 275 },
  { countryCode: "IE", stateCode: "L", cityMatch: "dublin", boost: 260 },
  { countryCode: "SG", cityMatch: "singapore", boost: 265 },
  { countryCode: "JP", stateCode: "13", cityMatch: "tokyo", boost: 275 },
  { countryCode: "AU", stateCode: "NSW", cityMatch: "sydney", boost: 260 },
];

const LATAM_COUNTRIES = new Set([
  "MX", "CO", "AR", "CL", "BR", "PE", "CR", "UY", "PA", "EC", "GT", "DO", "SV", "HN", "NI", "PY", "BO",
]);

const PRESET_ENTRIES: IndexedEntry[] = [
  {
    option: WORLDWIDE_LOCATION_OPTION,
    normPrimary: "worldwide",
    normRegion: "",
    normCountry: "",
    normFull: "worldwide",
    normAliases: ["worldwide", "global", "anywhere", "all locations", "todo el mundo", "mundial", "mundo"],
    priorityBoost: 1000,
  },
  {
    option: REMOTE_LOCATION_OPTION,
    normPrimary: "remote",
    normRegion: "",
    normCountry: "",
    normFull: "remote",
    normAliases: ["remote", "remoto", "work from home", "wfh", "teletrabajo"],
    priorityBoost: 950,
  },
];

function fastNormalize(value: string): string {
  // Fast ASCII path avoids expensive Unicode NFD decomposition for ~85% of city names
  if (/^[\x20-\x7E]*$/.test(value)) {
    return value
      .toLowerCase()
      .replace(/[.'`]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }
  return normalizeGeoText(value);
}

interface LocationIndex {
  countries: IndexedEntry[];
  cities: IndexedEntry[];
  defaults: LocationOption[];
}

let cachedIndex: LocationIndex | null = null;

function buildLocationIndex(): LocationIndex {
  const allCountries = Country.getAllCountries();
  const allStates = State.getAllStates();
  const allCities = City.getAllCities();

  const countryNameByCode = new Map<string, string>();
  const stateNameByKey = new Map<string, string>();

  for (const country of allCountries) {
    countryNameByCode.set(country.isoCode.toUpperCase(), country.name);
  }
  for (const state of allStates) {
    const key = `${state.countryCode.toUpperCase()}:${state.isoCode.toUpperCase()}`;
    stateNameByKey.set(key, state.name);
  }

  // Index priority hub lookup by "COUNTRY:STATE:normCity" and fallback "COUNTRY:*:normCity"
  const hubByExactKey = new Map<string, PriorityHubConfig>();
  const hubByCountryCity = new Map<string, PriorityHubConfig>();
  for (const hub of PRIORITY_HUBS) {
    if (hub.stateCode) {
      hubByExactKey.set(`${hub.countryCode}:${hub.stateCode}:${hub.cityMatch}`, hub);
    } else {
      hubByCountryCity.set(`${hub.countryCode}:${hub.cityMatch}`, hub);
    }
  }

  // 1. Countries
  const countries: IndexedEntry[] = allCountries.map((c) => {
    const code = c.isoCode.toUpperCase();
    const normName = fastNormalize(c.name);
    const aliases = (COUNTRY_ALIASES_BY_CODE[code] ?? []).map((a) => fastNormalize(a));
    if (!aliases.includes(code.toLowerCase())) {
      aliases.push(code.toLowerCase());
    }
    const boost = code === "MX" ? 450 : LATAM_COUNTRIES.has(code) ? 200 : code === "ES" || code === "US" || code === "CA" ? 180 : 100;
    const option: LocationOption = {
      id: `country:${code}`,
      kind: "country",
      label: c.name,
      city: "",
      region: "",
      countryCode: code,
      countryName: c.name,
    };
    return {
      option,
      normPrimary: normName,
      normRegion: "",
      normCountry: normName,
      normFull: `${normName} ${code.toLowerCase()}`,
      normAliases: aliases,
      priorityBoost: boost,
    };
  });

  // 2. Cities (deduplicated & canonicalized)
  const cities: IndexedEntry[] = [];
  const seenCityKeys = new Set<string>();
  let addedCanonicalMexicoCity = false;

  for (const rawCity of allCities) {
    const countryCode = rawCity.countryCode.toUpperCase();
    const stateCode = rawCity.stateCode.toUpperCase();
    const countryName = countryNameByCode.get(countryCode) ?? countryCode;
    const rawRegion = stateNameByKey.get(`${countryCode}:${stateCode}`) ?? stateCode;
    const rawNormCity = fastNormalize(rawCity.name);

    const hub =
      hubByExactKey.get(`${countryCode}:${stateCode}:${rawNormCity}`) ??
      hubByCountryCity.get(`${countryCode}:${rawNormCity}`);

    const cityName = hub?.canonicalCity ?? rawCity.name;
    const regionName = hub?.canonicalRegion ?? rawRegion;
    const normCity = fastNormalize(cityName);
    const normRegion = fastNormalize(regionName);
    const normCountry = fastNormalize(countryName);

    const dedupeKey = `${countryCode}:${normRegion}:${normCity}`;
    if (seenCityKeys.has(dedupeKey)) {
      continue;
    }
    seenCityKeys.add(dedupeKey);

    if (countryCode === "MX" && stateCode === "CDMX" && normCity === "mexico city") {
      addedCanonicalMexicoCity = true;
    }

    const label =
      regionName && fastNormalize(regionName) !== normCity
        ? `${cityName}, ${regionName}, ${countryName}`
        : `${cityName}, ${countryName}`;

    const normAliases = (hub?.aliases ?? []).map((a) => fastNormalize(a));
    if (rawNormCity !== normCity && !normAliases.includes(rawNormCity)) {
      normAliases.push(rawNormCity);
    }

    const baseBoost = hub?.boost ?? (countryCode === "MX" ? 120 : LATAM_COUNTRIES.has(countryCode) ? 50 : 10);

    cities.push({
      option: {
        id: `city:${countryCode}:${stateCode}:${cityName}`,
        kind: "city",
        label,
        city: cityName,
        region: regionName,
        countryCode,
        countryName,
      },
      normPrimary: normCity,
      normRegion,
      normCountry,
      normFull: `${normCity} ${normRegion} ${normCountry}`,
      normAliases,
      priorityBoost: baseBoost,
    });
  }

  // Guarantee canonical Mexico City exists even if dataset state codes ever shift
  if (!addedCanonicalMexicoCity) {
    cities.push({
      option: MEXICO_CITY_LOCATION_OPTION,
      normPrimary: "mexico city",
      normRegion: "cdmx",
      normCountry: "mexico",
      normFull: "mexico city cdmx mexico",
      normAliases: ["mexico city", "ciudad de mexico", "cdmx", "df", "distrito federal"],
      priorityBoost: 500,
    });
  }

  // Curated default suggestions when query is empty
  const findCity = (countryCode: string, normCity: string) =>
    cities.find((c) => c.option.countryCode === countryCode && c.normPrimary === normCity)?.option;
  const findCountry = (countryCode: string) =>
    countries.find((c) => c.option.countryCode === countryCode)?.option;

  const defaults = [
    WORLDWIDE_LOCATION_OPTION,
    REMOTE_LOCATION_OPTION,
    findCity("MX", "mexico city") ?? MEXICO_CITY_LOCATION_OPTION,
    findCountry("MX"),
    findCity("MX", "monterrey"),
    findCity("MX", "guadalajara"),
    findCity("MX", "queretaro"),
    findCity("ES", "madrid"),
    findCity("ES", "barcelona"),
    findCity("US", "new york"),
    findCity("US", "san francisco"),
    findCity("GB", "london"),
  ].filter((item): item is LocationOption => Boolean(item));

  return { countries, cities, defaults };
}

function getLocationIndex(): LocationIndex {
  if (!cachedIndex) {
    cachedIndex = buildLocationIndex();
  }
  return cachedIndex;
}

function scoreEntry(
  entry: IndexedEntry,
  q: string,
  tokens: string[],
  matchedCountryCodes: Set<string>
): number {
  const { normPrimary, normAliases, normRegion, normCountry, normFull, priorityBoost, option } = entry;

  // Exact match on primary name or explicit alias
  if (normPrimary === q || normAliases.some((a) => a === q)) {
    const kindBonus =
      option.kind === "worldwide" || option.kind === "remote"
        ? 10000
        : option.kind === "country"
          ? 9600
          : 9200;
    return kindBonus + priorityBoost;
  }

  // Prefix match on primary name or explicit alias
  if (normPrimary.startsWith(q) || normAliases.some((a) => a.startsWith(q))) {
    const kindBonus =
      option.kind === "worldwide" || option.kind === "remote"
        ? 8500
        : option.kind === "country"
          ? 8200
          : 7400;
    // Slightly prefer shorter, cleaner city names on equal prefix
    const lengthPenalty = Math.min(normPrimary.length, 40);
    return kindBonus + priorityBoost - lengthPenalty;
  }

  // Multi-word token match (e.g. "Austin Texas" or "Guadalajara Jalisco")
  if (tokens.length > 1) {
    const allMatch = tokens.every(
      (t) =>
        normFull.includes(t) ||
        normAliases.some((a) => a.includes(t))
    );
    if (allMatch) {
      const startsFirst = normPrimary.startsWith(tokens[0]) ? 500 : 0;
      return 6200 + startsFirst + priorityBoost;
    }
    return 0;
  }

  // Cities inside an exact-matched country (e.g. searching "Spain" / "España" surfaces Madrid, Barcelona after Spain)
  if (option.kind === "city" && matchedCountryCodes.has(option.countryCode)) {
    return 5200 + priorityBoost;
  }

  // Substring match on primary name or alias
  if (q.length >= 2) {
    if (normPrimary.includes(q) || normAliases.some((a) => a.includes(q))) {
      const kindBonus = option.kind === "country" ? 5000 : 4200;
      return kindBonus + priorityBoost - Math.min(normPrimary.length, 40);
    }
    // Region match (e.g. "Jalisco", "Nuevo León", "Catalonia")
    if (option.kind === "city" && normRegion && (normRegion === q || normRegion.startsWith(q))) {
      return 3600 + priorityBoost;
    }
  }

  // Country substring match for cities when query >= 3 chars (e.g. "mex" -> MX cities)
  if (option.kind === "city" && q.length >= 3 && normCountry.startsWith(q) && priorityBoost >= 120) {
    return 3000 + priorityBoost;
  }

  return 0;
}

export function searchWorldwideLocations(
  options: WorldwideLocationSearchOptions = {}
): LocationOption[] {
  const {
    q = "",
    limit = 12,
    includeWorldwide = true,
    includeRemote = true,
    kinds,
  } = options;

  const safeLimit = Math.max(1, Math.min(50, Number.isFinite(limit) ? Math.floor(limit) : 12));
  const allowedKinds = kinds && kinds.length > 0 ? new Set<LocationKind>(kinds) : null;
  const isKindAllowed = (kind: LocationKind): boolean => {
    if (kind === "worldwide" && !includeWorldwide) return false;
    if (kind === "remote" && !includeRemote) return false;
    if (allowedKinds && !allowedKinds.has(kind)) return false;
    return true;
  };

  const index = getLocationIndex();
  const trimmedRaw = q.slice(0, 120).trim();
  const normalized = fastNormalize(trimmedRaw).replace(/[^a-z0-9\s-]/g, " ").replace(/\s+/g, " ").trim();

  if (!normalized) {
    // If raw input had non-whitespace characters (e.g. "!!!"), return empty results
    if (trimmedRaw.length > 0) {
      return [];
    }
    return index.defaults.filter((item) => isKindAllowed(item.kind)).slice(0, safeLimit);
  }

  const tokens = normalized.split(" ").filter(Boolean);
  const scored: Array<{ option: LocationOption; score: number }> = [];

  // 1. Score presets (Worldwide / Remote)
  for (const preset of PRESET_ENTRIES) {
    if (!isKindAllowed(preset.option.kind)) continue;
    const score = scoreEntry(preset, normalized, tokens, new Set());
    if (score > 0) {
      scored.push({ option: preset.option, score });
    }
  }

  // 2. Score countries and track exact country matches for hub boosting
  const matchedCountryCodes = new Set<string>();
  for (const country of index.countries) {
    const isExactCountry =
      country.normPrimary === normalized || country.normAliases.some((a) => a === normalized);
    if (isExactCountry) {
      matchedCountryCodes.add(country.option.countryCode);
    }
    if (!isKindAllowed("country")) continue;
    const score = scoreEntry(country, normalized, tokens, matchedCountryCodes);
    if (score > 0) {
      scored.push({ option: country.option, score });
    }
  }

  // 3. Score worldwide cities
  if (isKindAllowed("city")) {
    let lowTierCount = 0;
    const LOW_TIER_CAP = 300;
    for (const city of index.cities) {
      const score = scoreEntry(city, normalized, tokens, matchedCountryCodes);
      if (score > 0) {
        if (score < 4500) {
          if (lowTierCount >= LOW_TIER_CAP) continue;
          lowTierCount++;
        }
        scored.push({ option: city.option, score });
      }
    }
  }

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      a.option.label.length - b.option.label.length ||
      a.option.label.localeCompare(b.option.label)
  );

  return scored.slice(0, safeLimit).map((item) => item.option);
}
