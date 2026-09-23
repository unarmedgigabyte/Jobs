import type { JobAdapter } from "./types";
import { createSafranAdapter, type SafranAdapterConfig } from "./adapters/safran-drupal";
import { createWorkdayAdapter, type WorkdayAdapterConfig } from "./adapters/workday";
import { createGreenhouseAdapter, type GreenhouseAdapterConfig } from "./adapters/greenhouse";
import { createLeverAdapter, type LeverAdapterConfig } from "./adapters/lever";
import { createSuccessFactorsAdapter, type SuccessFactorsAdapterConfig } from "./adapters/successfactors";

export { createSafranAdapter, createWorkdayAdapter, createGreenhouseAdapter, createLeverAdapter, createSuccessFactorsAdapter };
export type { SafranAdapterConfig, WorkdayAdapterConfig, GreenhouseAdapterConfig, LeverAdapterConfig, SuccessFactorsAdapterConfig };

export type CompanyRegistrationOptions =
  | ({ type: "workday" } & WorkdayAdapterConfig)
  | ({ type: "safran-drupal" } & SafranAdapterConfig & { id: string; name: string; sector: string })
  | ({ type: "greenhouse" } & GreenhouseAdapterConfig)
  | ({ type: "lever" } & LeverAdapterConfig)
  | ({ type: "successfactors" } & SuccessFactorsAdapterConfig);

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

  getBySector(sector: string): JobAdapter[] {
    const s = sector.trim().toLowerCase();
    return this.getAll().filter((a) => a.sector.toLowerCase() === s);
  }

  getByCountry(country: string): JobAdapter[] {
    const c = country.trim().toLowerCase();
    return this.getAll().filter((a) => a.country.toLowerCase() === c);
  }

  getSectors(): string[] {
    return Array.from(new Set(this.getAll().map((a) => a.sector)));
  }

  filter(criteria: { sector?: string; country?: string; location?: string; id?: string }): JobAdapter[] {
    return this.getAll().filter((a) => {
      if (criteria.id && a.id.toLowerCase() !== criteria.id.toLowerCase()) return false;
      if (criteria.sector && criteria.sector.toLowerCase() !== "all" && a.sector.toLowerCase() !== criteria.sector.toLowerCase()) return false;
      if (criteria.country && a.country.toLowerCase() !== criteria.country.toLowerCase()) return false;
      return true;
    });
  }

  // One-line helper registration methods:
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
      default: {
        const _exhaustiveCheck: never = options;
        throw new Error(`Unsupported adapter type: ${JSON.stringify(_exhaustiveCheck)}`);
      }
    }
    this.register(adapter);
    return adapter;
  }
}

// Global registry pre-configured with integrated adapters
export const defaultRegistry = new AdapterRegistry();

// Aerospace sector: Safran Drupal and Workday adapters
defaultRegistry.registerSafran({ id: "safran", name: "Safran", sector: "Aerospace", country: "Mexico" });
defaultRegistry.registerWorkday({ id: "ge-aerospace", name: "GE Aerospace", sector: "Aerospace", country: "Mexico", tenant: "geaerospace", site: "GE_ExternalSite", dataCenter: "wd5" });
defaultRegistry.registerWorkday({ id: "airbus", name: "Airbus", sector: "Aerospace", country: "Mexico", tenant: "ag", site: "Airbus", dataCenter: "wd3" });
defaultRegistry.registerWorkday({ id: "collins-aerospace", name: "Collins Aerospace", sector: "Aerospace", country: "Mexico", tenant: "globalhr", site: "REC_RTX_Ext_Gateway", dataCenter: "wd5" });

// Automotive sector
defaultRegistry.registerWorkday({ id: "tesla", name: "Tesla", sector: "Automotive", country: "Global", tenant: "tesla", site: "Tesla_Careers", dataCenter: "wd5" });

// Software sector
defaultRegistry.registerGreenhouse({ id: "openai", name: "OpenAI", sector: "Software", country: "Global", slug: "openai" });
defaultRegistry.registerLever({ id: "figma", name: "Figma", sector: "Software", country: "Global", site: "figma" });

// Export convenience functions referencing default registry
export const registerAdapter = (adapter: JobAdapter) => defaultRegistry.register(adapter);
export const getAdapter = (id: string) => defaultRegistry.get(id);
export const getAllAdapters = () => defaultRegistry.getAll();
export const getAdaptersBySector = (sector: string) => defaultRegistry.getBySector(sector);
export const getAdaptersByCountry = (country: string) => defaultRegistry.getByCountry(country);
export const filterAdapters = (criteria: { sector?: string; country?: string; location?: string; id?: string }) => defaultRegistry.filter(criteria);
