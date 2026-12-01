export type Country = { code: string; name: string; flag: string };

/**
 * Normalize geographic text for diacritic-insensitive, case-insensitive lookup.
 * Example: "España" -> "espana", "Ciudad de México" -> "ciudad de mexico".
 */
export function normalizeGeoText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[.'’`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * @deprecated UI components must render inline SVG flags via `<CountryFlag />`.
 * Retained only for non-UI legacy compatibility.
 */
export function getFlagEmoji(countryCode: string): string {
  if (!countryCode || countryCode.length !== 2) return "🌐";
  const codePoints = countryCode
    .toUpperCase()
    .split("")
    .map((char) => 127397 + char.charCodeAt(0));
  return String.fromCodePoint(...codePoints);
}

// ISO 3166-1 alpha-2 codes for 195 sovereign states
const RAW_COUNTRIES: [string, string][] = [
  ["AF","Afghanistan"],["AL","Albania"],["DZ","Algeria"],["AD","Andorra"],["AO","Angola"],["AG","Antigua and Barbuda"],["AR","Argentina"],["AM","Armenia"],["AU","Australia"],["AT","Austria"],["AZ","Azerbaijan"],
  ["BS","Bahamas"],["BH","Bahrain"],["BD","Bangladesh"],["BB","Barbados"],["BY","Belarus"],["BE","Belgium"],["BZ","Belize"],["BJ","Benin"],["BT","Bhutan"],["BO","Bolivia"],["BA","Bosnia and Herzegovina"],["BW","Botswana"],["BR","Brazil"],["BN","Brunei"],["BG","Bulgaria"],["BF","Burkina Faso"],["BI","Burundi"],
  ["CV","Cabo Verde"],["KH","Cambodia"],["CM","Cameroon"],["CA","Canada"],["CF","Central African Republic"],["TD","Chad"],["CL","Chile"],["CN","China"],["CO","Colombia"],["KM","Comoros"],["CG","Republic of the Congo"],["CD","Democratic Republic of the Congo"],["CR","Costa Rica"],["CI","Côte d'Ivoire"],["HR","Croatia"],["CU","Cuba"],["CY","Cyprus"],["CZ","Czechia"],
  ["DK","Denmark"],["DJ","Djibouti"],["DM","Dominica"],["DO","Dominican Republic"],["EC","Ecuador"],["EG","Egypt"],["SV","El Salvador"],["GQ","Equatorial Guinea"],["ER","Eritrea"],["EE","Estonia"],["SZ","Eswatini"],["ET","Ethiopia"],
  ["FJ","Fiji"],["FI","Finland"],["FR","France"],["GA","Gabon"],["GM","Gambia"],["GE","Georgia"],["DE","Germany"],["GH","Ghana"],["GR","Greece"],["GD","Grenada"],["GT","Guatemala"],["GN","Guinea"],["GW","Guinea-Bissau"],["GY","Guyana"],
  ["HT","Haiti"],["HN","Honduras"],["HU","Hungary"],["IS","Iceland"],["IN","India"],["ID","Indonesia"],["IR","Iran"],["IQ","Iraq"],["IE","Ireland"],["IL","Israel"],["IT","Italy"],["JM","Jamaica"],["JP","Japan"],["JO","Jordan"],
  ["KZ","Kazakhstan"],["KE","Kenya"],["KI","Kiribati"],["KP","North Korea"],["KR","South Korea"],["KW","Kuwait"],["KG","Kyrgyzstan"],["LA","Laos"],["LV","Latvia"],["LB","Lebanon"],["LS","Lesotho"],["LR","Liberia"],["LY","Libya"],["LI","Liechtenstein"],["LT","Lithuania"],["LU","Luxembourg"],
  ["MG","Madagascar"],["MW","Malawi"],["MY","Malaysia"],["MV","Maldives"],["ML","Mali"],["MT","Malta"],["MH","Marshall Islands"],["MR","Mauritania"],["MU","Mauritius"],["MX","Mexico"],["FM","Micronesia"],["MD","Moldova"],["MC","Monaco"],["MN","Mongolia"],["ME","Montenegro"],["MA","Morocco"],["MZ","Mozambique"],["MM","Myanmar"],
  ["NA","Namibia"],["NR","Nauru"],["NP","Nepal"],["NL","Netherlands"],["NZ","New Zealand"],["NI","Nicaragua"],["NE","Niger"],["NG","Nigeria"],["MK","North Macedonia"],["NO","Norway"],["OM","Oman"],["PK","Pakistan"],["PW","Palau"],["PS","Palestine"],["PA","Panama"],["PG","Papua New Guinea"],["PY","Paraguay"],["PE","Peru"],["PH","Philippines"],["PL","Poland"],["PT","Portugal"],["QA","Qatar"],
  ["RO","Romania"],["RU","Russia"],["RW","Rwanda"],["KN","Saint Kitts and Nevis"],["LC","Saint Lucia"],["VC","Saint Vincent and the Grenadines"],["WS","Samoa"],["SM","San Marino"],["ST","Sao Tome and Principe"],["SA","Saudi Arabia"],["SN","Senegal"],["RS","Serbia"],["SC","Seychelles"],["SL","Sierra Leone"],["SG","Singapore"],["SK","Slovakia"],["SI","Slovenia"],["SB","Solomon Islands"],["SO","Somalia"],["ZA","South Africa"],["SS","South Sudan"],["ES","Spain"],["LK","Sri Lanka"],["SD","Sudan"],["SR","Suriname"],["SE","Sweden"],["CH","Switzerland"],["SY","Syria"],
  ["TJ","Tajikistan"],["TZ","Tanzania"],["TH","Thailand"],["TL","Timor-Leste"],["TG","Togo"],["TO","Tonga"],["TT","Trinidad and Tobago"],["TN","Tunisia"],["TR","Türkiye"],["TM","Turkmenistan"],["TV","Tuvalu"],["UG","Uganda"],["UA","Ukraine"],["AE","United Arab Emirates"],["GB","United Kingdom"],["US","United States"],["UY","Uruguay"],["UZ","Uzbekistan"],["VU","Vanuatu"],["VA","Vatican City"],["VE","Venezuela"],["VN","Vietnam"],["YE","Yemen"],["ZM","Zambia"],["ZW","Zimbabwe"]
];

export const ISO_COUNTRIES: Country[] = RAW_COUNTRIES.map(([code, name]) => ({
  code,
  name,
  flag: getFlagEmoji(code),
}));

// Common Spanish, local-language, and shorthand country aliases (keys are normalized via normalizeGeoText)
export const COUNTRY_ALIASES_BY_CODE: Record<string, string[]> = {
  AE: ["uae", "emiratos arabes unidos", "emiratos arabes"],
  AT: ["osterreich"],
  BE: ["belgica", "belgique"],
  BR: ["brasil"],
  CA: ["canada"],
  CH: ["suiza", "schweiz", "suisse"],
  CN: ["prc"],
  CZ: ["czech republic", "republica checa"],
  DE: ["alemania", "deutschland"],
  DK: ["dinamarca"],
  DO: ["republica dominicana"],
  EG: ["egipto"],
  ES: ["espana", "spain"],
  FI: ["finlandia"],
  FR: ["francia"],
  GB: ["uk", "great britain", "england", "britain", "reino unido", "inglaterra"],
  GR: ["grecia"],
  IE: ["irlanda"],
  IT: ["italia"],
  JP: ["japon", "nippon"],
  KR: ["corea del sur", "korea"],
  MA: ["marruecos", "maroc"],
  MX: ["mex", "mexico"],
  NL: ["holland", "holanda", "paises bajos"],
  NO: ["noruega"],
  NZ: ["nueva zelanda"],
  PE: ["peru"],
  PL: ["polonia"],
  RU: ["rusia"],
  SE: ["suecia"],
  SG: ["singapur"],
  TR: ["turkey", "turquia", "turkiye"],
  US: ["usa", "united states of america", "estados unidos", "eeuu", "ee uu"],
  ZA: ["sudafrica"],
};

const COUNTRY_BY_CODE_MAP = new Map<string, Country>(
  ISO_COUNTRIES.map((country) => [country.code, country])
);

const COUNTRY_BY_NORMALIZED_KEY = new Map<string, Country>();
for (const country of ISO_COUNTRIES) {
  COUNTRY_BY_NORMALIZED_KEY.set(normalizeGeoText(country.code), country);
  COUNTRY_BY_NORMALIZED_KEY.set(normalizeGeoText(country.name), country);
  const aliases = COUNTRY_ALIASES_BY_CODE[country.code] ?? [];
  for (const alias of aliases) {
    COUNTRY_BY_NORMALIZED_KEY.set(normalizeGeoText(alias), country);
  }
}

export function getCountryByCode(code?: string): Country | undefined {
  if (!code) return undefined;
  const trimmed = code.trim();
  if (!trimmed) return undefined;
  const byCode = COUNTRY_BY_CODE_MAP.get(trimmed.toUpperCase());
  if (byCode) return byCode;
  return COUNTRY_BY_NORMALIZED_KEY.get(normalizeGeoText(trimmed));
}

export function getCountryName(code?: string): string {
  return getCountryByCode(code)?.name || code || "";
}

/**
 * @deprecated UI components must render inline SVG flags via `<CountryFlag />`.
 */
export function getCountryFlag(codeOrName?: string): string {
  if (!codeOrName) return "🌐";
  const found = getCountryByCode(codeOrName);
  if (found) return found.flag;
  if (codeOrName.length === 2) return getFlagEmoji(codeOrName);
  return "🌐";
}

const PRECOMPUTED_COUNTRY_SEARCH = ISO_COUNTRIES.map((country) => ({
  country,
  normName: normalizeGeoText(country.name),
  normCode: country.code.toLowerCase(),
  aliases: (COUNTRY_ALIASES_BY_CODE[country.code] ?? []).map((alias) => normalizeGeoText(alias)),
}));

export function searchCountries(query: string): Country[] {
  const q = normalizeGeoText(query);
  if (!q) return ISO_COUNTRIES;

  const scored: Array<{ country: Country; score: number }> = [];
  for (const entry of PRECOMPUTED_COUNTRY_SEARCH) {
    const { country, normName, normCode, aliases } = entry;

    let score = 0;
    if (normCode === q || normName === q || aliases.some((a) => a === q)) {
      score = 100;
    } else if (normName.startsWith(q) || aliases.some((a) => a.startsWith(q))) {
      score = 80;
    } else if (normCode.startsWith(q)) {
      score = 70;
    } else if (normName.includes(q) || aliases.some((a) => a.includes(q))) {
      score = 50;
    }

    if (score > 0) {
      scored.push({ country, score });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.country.name.localeCompare(b.country.name));
  return scored.map((entry) => entry.country);
}

// Major cities catalog for instant client-side fallback while /api/locations loads
export interface RecommendedCity {
  city: string;
  region: string;
  countryCode: string;
  countryName: string;
}

export const POPULAR_LOCATIONS: RecommendedCity[] = [
  { city: "Mexico City", region: "CDMX", countryCode: "MX", countryName: "Mexico" },
  { city: "Monterrey", region: "Nuevo León", countryCode: "MX", countryName: "Mexico" },
  { city: "Guadalajara", region: "Jalisco", countryCode: "MX", countryName: "Mexico" },
  { city: "Querétaro", region: "Querétaro", countryCode: "MX", countryName: "Mexico" },
  { city: "Puebla", region: "Puebla", countryCode: "MX", countryName: "Mexico" },
  { city: "Tijuana", region: "Baja California", countryCode: "MX", countryName: "Mexico" },
  { city: "Ciudad Juárez", region: "Chihuahua", countryCode: "MX", countryName: "Mexico" },
  { city: "Mérida", region: "Yucatán", countryCode: "MX", countryName: "Mexico" },
  { city: "Madrid", region: "Community of Madrid", countryCode: "ES", countryName: "Spain" },
  { city: "Barcelona", region: "Catalonia", countryCode: "ES", countryName: "Spain" },
  { city: "Montreal", region: "Quebec", countryCode: "CA", countryName: "Canada" },
  { city: "Toronto", region: "Ontario", countryCode: "CA", countryName: "Canada" },
  { city: "Vancouver", region: "British Columbia", countryCode: "CA", countryName: "Canada" },
  { city: "Miami", region: "FL", countryCode: "US", countryName: "United States" },
  { city: "Austin", region: "TX", countryCode: "US", countryName: "United States" },
  { city: "San Francisco", region: "CA", countryCode: "US", countryName: "United States" },
  { city: "New York", region: "NY", countryCode: "US", countryName: "United States" },
  { city: "Chicago", region: "IL", countryCode: "US", countryName: "United States" },
  { city: "Seattle", region: "WA", countryCode: "US", countryName: "United States" },
  { city: "Los Angeles", region: "CA", countryCode: "US", countryName: "United States" },
  { city: "Boston", region: "MA", countryCode: "US", countryName: "United States" },
  { city: "London", region: "England", countryCode: "GB", countryName: "United Kingdom" },
  { city: "Manchester", region: "England", countryCode: "GB", countryName: "United Kingdom" },
  { city: "Paris", region: "Île-de-France", countryCode: "FR", countryName: "France" },
  { city: "Toulouse", region: "Occitanie", countryCode: "FR", countryName: "France" },
  { city: "Berlin", region: "Berlin", countryCode: "DE", countryName: "Germany" },
  { city: "Munich", region: "Bavaria", countryCode: "DE", countryName: "Germany" },
  { city: "Casablanca", region: "Casablanca-Settat", countryCode: "MA", countryName: "Morocco" },
  { city: "Rabat", region: "Rabat-Salé-Kénitra", countryCode: "MA", countryName: "Morocco" },
  { city: "Marrakesh", region: "Marrakesh-Safi", countryCode: "MA", countryName: "Morocco" },
  { city: "Tokyo", region: "Tokyo", countryCode: "JP", countryName: "Japan" },
  { city: "Sydney", region: "NSW", countryCode: "AU", countryName: "Australia" },
  { city: "Melbourne", region: "VIC", countryCode: "AU", countryName: "Australia" },
  { city: "Singapore", region: "Singapore", countryCode: "SG", countryName: "Singapore" },
  { city: "São Paulo", region: "SP", countryCode: "BR", countryName: "Brazil" },
  { city: "Buenos Aires", region: "Buenos Aires", countryCode: "AR", countryName: "Argentina" },
  { city: "Santiago", region: "Santiago", countryCode: "CL", countryName: "Chile" },
  { city: "Bogotá", region: "Cundinamarca", countryCode: "CO", countryName: "Colombia" },
];
