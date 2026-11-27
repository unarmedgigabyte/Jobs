export type LocationKind = "worldwide" | "remote" | "country" | "city";

export interface LocationOption {
  id: string;
  kind: LocationKind;
  label: string;
  city: string;
  region: string;
  countryCode: string;
  countryName: string;
}

export interface LocationSearchResponse {
  query: string;
  total: number;
  results: LocationOption[];
}

export const WORLDWIDE_LOCATION_OPTION: LocationOption = {
  id: "worldwide",
  kind: "worldwide",
  label: "Worldwide",
  city: "",
  region: "",
  countryCode: "",
  countryName: "",
};

export const REMOTE_LOCATION_OPTION: LocationOption = {
  id: "remote",
  kind: "remote",
  label: "Remote",
  city: "",
  region: "",
  countryCode: "",
  countryName: "",
};

export const MEXICO_CITY_LOCATION_OPTION: LocationOption = {
  id: "city:MX:CDMX:Mexico City",
  kind: "city",
  label: "Mexico City, CDMX, Mexico",
  city: "Mexico City",
  region: "CDMX",
  countryCode: "MX",
  countryName: "Mexico",
};
