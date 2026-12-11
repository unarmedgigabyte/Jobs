import type { IngestCadence, IngestLayer, JobAdapter, JobSourceKind } from "./types";
import { createOpenJobsAdapter, openJobsAdapter, type OpenJobsAdapterConfig } from "./adapters/open-jobs";
import { createSafranAdapter, type SafranAdapterConfig } from "./adapters/safran-drupal";
import { createWorkdayAdapter, type WorkdayAdapterConfig } from "./adapters/workday";
import { createGreenhouseAdapter, type GreenhouseAdapterConfig } from "./adapters/greenhouse";
import { createLeverAdapter, type LeverAdapterConfig } from "./adapters/lever";
import { createSuccessFactorsAdapter, type SuccessFactorsAdapterConfig } from "./adapters/successfactors";
// #33 Company Watchlist (Layer 4) imports -- begin
import { createAshbyAdapter, type AshbyAdapterConfig } from "./adapters/ashby";
import { createWorkableAdapter, type WorkableAdapterConfig } from "./adapters/workable";
import {
  createSmartRecruitersAdapter,
  type SmartRecruitersAdapterConfig,
} from "./adapters/smartrecruiters";
import { registerCompanyWatchlist } from "./company-watchlist";
// #33 -- end
import { createLayer2Adapters } from "./adapters/latam-feeds";
import { createLayer3Adapters } from "./adapters/mx-aggregators";

export {
  createOpenJobsAdapter,
  openJobsAdapter,
  createSafranAdapter,
  createWorkdayAdapter,
  createGreenhouseAdapter,
  createLeverAdapter,
  createSuccessFactorsAdapter,
  createAshbyAdapter,
  createWorkableAdapter,
  createSmartRecruitersAdapter,
};
export type {
  OpenJobsAdapterConfig,
  SafranAdapterConfig,
  WorkdayAdapterConfig,
  GreenhouseAdapterConfig,
  LeverAdapterConfig,
  SuccessFactorsAdapterConfig,
  AshbyAdapterConfig,
  WorkableAdapterConfig,
  SmartRecruitersAdapterConfig,
};

export type CompanyRegistrationOptions = (
  | ({ type: "workday" } & WorkdayAdapterConfig)
  | ({ type: "safran-drupal" } & SafranAdapterConfig & { id: string; name: string; sector: string })
  | ({ type: "greenhouse" } & GreenhouseAdapterConfig)
  | ({ type: "lever" } & LeverAdapterConfig)
  | ({ type: "successfactors" } & SuccessFactorsAdapterConfig)
  | ({ type: "ashby" } & AshbyAdapterConfig)
  | ({ type: "workable" } & WorkableAdapterConfig)
  | ({ type: "smartrecruiters" } & SmartRecruitersAdapterConfig)
) & {
  /** High-priority employer included in the 2-hour fast cadence. */
  priority?: boolean;
};

export interface AdapterFilterCriteria {
  sector?: string;
  country?: string;
  location?: string;
  id?: string;
  layer?: IngestLayer;
  cadence?: IngestCadence;
  excludeSourceKinds?: readonly JobSourceKind[];
  enabledOnly?: boolean;
}

export function resolveAdapterCadence(adapter: JobAdapter): IngestCadence {
  return adapter.cadence ?? (adapter.layer === 3 ? "quota" : "direct");
}

export function matchesAdapterCadence(
  adapter: JobAdapter,
  cadence: IngestCadence
): boolean {
  const resolved = resolveAdapterCadence(adapter);
  if (cadence === "quota") {
    return resolved === "quota";
  }
  if (resolved === "quota") {
    return false;
  }
  if (cadence === "fast") {
    if (adapter.cadence === "fast") return true;
    if (adapter.layer === 2 && adapter.sourceKind === "latam_feed") return true;
    if (adapter.layer === 4 && adapter.priority === true) return true;
    return false;
  }
  // "full" and legacy "direct" include all non-quota adapters (Layers 1, 2, 4).
  return true;
}

function normalizeCountryToken(value?: string): string {
  const lower = (value ?? "").trim().toLowerCase();
  if (lower === "mexico" || lower === "méxico" || lower === "mx") return "mx";
  return lower;
}

export class AdapterRegistry {
  private adapters = new Map<string, JobAdapter>();

  register(adapter: JobAdapter): this {
    this.adapters.set(adapter.id, adapter);
    return this;
  }

  unregister(id: string): boolean {
    return this.adapters.delete(id);
  }

  get(id: string): JobAdapter | undefined {
    return this.adapters.get(id);
  }

  getAll(): JobAdapter[] {
    return Array.from(this.adapters.values());
  }

  getByLayer(layer: IngestLayer): JobAdapter[] {
    return this.getAll().filter((a) => a.layer === layer);
  }

  getBySector(sector: string): JobAdapter[] {
    const s = sector.trim().toLowerCase();
    return this.getAll().filter((a) => {
      const adapterSector = a.sector.toLowerCase();
      return adapterSector === s || adapterSector === "all";
    });
  }

  getByCountry(country: string): JobAdapter[] {
    const c = normalizeCountryToken(country);
    return this.getAll().filter((a) => {
      const adapterCountry = normalizeCountryToken(a.country);
      return adapterCountry === c || adapterCountry === "global" || adapterCountry === "all";
    });
  }

  getSectors(): string[] {
    return Array.from(new Set(this.getAll().map((a) => a.sector)));
  }

  filter(criteria: AdapterFilterCriteria): JobAdapter[] {
    const enabledOnly = criteria.enabledOnly ?? false;
    const excludedKinds = criteria.excludeSourceKinds?.length
      ? new Set<JobSourceKind>(criteria.excludeSourceKinds)
      : null;
    return this.getAll().filter((a) => {
      if (enabledOnly && a.enabled === false) return false;
      if (criteria.id && a.id.toLowerCase() !== criteria.id.toLowerCase()) return false;
      if (criteria.layer !== undefined && a.layer !== criteria.layer) return false;
      if (criteria.cadence && !matchesAdapterCadence(a, criteria.cadence)) return false;
      if (excludedKinds && a.sourceKind && excludedKinds.has(a.sourceKind)) return false;
      if (
        criteria.sector &&
        criteria.sector.toLowerCase() !== "all" &&
        a.sector.toLowerCase() !== "all" &&
        a.sector.toLowerCase() !== criteria.sector.toLowerCase()
      ) {
        return false;
      }
      if (criteria.country) {
        const want = normalizeCountryToken(criteria.country);
        const has = normalizeCountryToken(a.country);
        if (has !== want && has !== "global" && has !== "all") {
          return false;
        }
      }
      return true;
    });
  }

  // Convenience registration helpers for Layers 1–4:
  registerOpenJobs(config?: OpenJobsAdapterConfig): this {
    return this.register(createOpenJobsAdapter(config));
  }

  registerWorkday(config: WorkdayAdapterConfig): this {
    return this.register(createWorkdayAdapter(config));
  }

  registerSafran(config?: SafranAdapterConfig): this {
    return this.register(createSafranAdapter(config));
  }

  registerGreenhouse(config: GreenhouseAdapterConfig): this {
    return this.register(createGreenhouseAdapter(config));
  }

  registerLever(config: LeverAdapterConfig): this {
    return this.register(createLeverAdapter(config));
  }

  registerSuccessFactors(config: SuccessFactorsAdapterConfig): this {
    return this.register(createSuccessFactorsAdapter(config));
  }

  registerWorkable(config: WorkableAdapterConfig): this {
    return this.register(createWorkableAdapter(config));
  }

  registerSmartRecruiters(config: SmartRecruitersAdapterConfig): this {
    return this.register(createSmartRecruitersAdapter(config));
  }

  registerCompany(options: CompanyRegistrationOptions): JobAdapter {
    let adapter: JobAdapter;
    switch (options.type) {
      case "workday":
        adapter = createWorkdayAdapter(options);
        break;
      case "safran-drupal":
        adapter = createSafranAdapter(options);
        break;
      case "greenhouse":
        adapter = createGreenhouseAdapter(options);
        break;
      case "lever":
        adapter = createLeverAdapter(options);
        break;
      case "successfactors":
        adapter = createSuccessFactorsAdapter(options);
        break;
      case "ashby":
        adapter = createAshbyAdapter(options);
        break;
      case "workable":
        adapter = createWorkableAdapter(options);
        break;
      case "smartrecruiters":
        adapter = createSmartRecruitersAdapter(options);
        break;
      default: {
        const _exhaustiveCheck: never = options;
        throw new Error(`Unsupported adapter type: ${JSON.stringify(_exhaustiveCheck)}`);
      }
    }
    if (options.priority !== undefined) {
      Object.defineProperty(adapter, "priority", {
        value: options.priority,
        enumerable: true,
        configurable: true,
      });
    }
    this.register(adapter);
    return adapter;
  }
}

// Global Ingest Pipeline registry — Layer 1 (open-jobs) active by default.
// Downstream Layers 2 & 3 (#32) and Layer 4 Company Watchlist (#33) register cleanly here.
export const defaultRegistry = new AdapterRegistry();
defaultRegistry.register(openJobsAdapter);
// #33 Layer 4: Company Watchlist (active entries only; dormant sectors stay unregistered)
registerCompanyWatchlist(defaultRegistry);

// --- BEGIN Layers 2 & 3 (#32) ---
// Layer 2 zero-auth feeds are always on; Layer 3 aggregators self-disable without API keys.
for (const adapter of [...createLayer2Adapters(), ...createLayer3Adapters()]) {
  defaultRegistry.register(adapter);
}
// --- END Layers 2 & 3 (#32) ---

// Export convenience functions referencing default registry
export const registerAdapter = (adapter: JobAdapter) => defaultRegistry.register(adapter);
export const getAdapter = (id: string) => defaultRegistry.get(id);
export const getAllAdapters = () => defaultRegistry.getAll();
export const getAdaptersByLayer = (layer: IngestLayer) => defaultRegistry.getByLayer(layer);
export const getAdaptersBySector = (sector: string) => defaultRegistry.getBySector(sector);
export const getAdaptersByCountry = (country: string) => defaultRegistry.getByCountry(country);
export const filterAdapters = (criteria: AdapterFilterCriteria) => defaultRegistry.filter(criteria);
