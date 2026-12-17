import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

export interface BuildExtensionOptions {
  sourceDir?: string;
  outRootDir?: string;
}

export interface BuiltExtensionTargets {
  chromeDir: string;
  firefoxDir: string;
}

const SKIPPED_FILES = new Set(["manifest.json", "manifest.firefox.json"]);

function copySharedExtensionFiles(sourceDir: string, targetDir: string): void {
  mkdirSync(targetDir, { recursive: true });
  for (const entry of readdirSync(sourceDir, { withFileTypes: true })) {
    if (SKIPPED_FILES.has(entry.name)) continue;
    const srcPath = path.join(sourceDir, entry.name);
    const destPath = path.join(targetDir, entry.name);
    cpSync(srcPath, destPath, { recursive: true });
  }
}

function writeTargetManifest(manifestSourcePath: string, targetDir: string): void {
  const raw = readFileSync(manifestSourcePath, "utf8");
  // Validate JSON integrity before writing
  JSON.parse(raw);
  writeFileSync(path.join(targetDir, "manifest.json"), raw, "utf8");
}

/**
 * Packages the shared FlowFRU Browser Extension codebase into target-specific
 * Chrome MV3 (`background.service_worker`) and Firefox MV3 (`background.scripts`,
 * `browser_specific_settings.gecko`) build directories with right-docked
 * Shadow DOM drawer hosting (ADR-0009).
 */
export function buildExtensionTargets(
  options: BuildExtensionOptions = {}
): BuiltExtensionTargets {
  const sourceDir = options.sourceDir ?? path.join(process.cwd(), "extension");
  const outRootDir = options.outRootDir ?? path.join(process.cwd(), "dist");

  const chromeManifestPath = path.join(sourceDir, "manifest.json");
  const firefoxManifestPath = path.join(sourceDir, "manifest.firefox.json");

  if (!existsSync(chromeManifestPath)) {
    throw new Error(`Missing Chrome manifest: ${chromeManifestPath}`);
  }
  if (!existsSync(firefoxManifestPath)) {
    throw new Error(`Missing Firefox manifest: ${firefoxManifestPath}`);
  }

  const chromeDir = path.join(outRootDir, "extension-chrome");
  const firefoxDir = path.join(outRootDir, "extension-firefox");

  rmSync(chromeDir, { recursive: true, force: true });
  rmSync(firefoxDir, { recursive: true, force: true });

  copySharedExtensionFiles(sourceDir, chromeDir);
  writeTargetManifest(chromeManifestPath, chromeDir);

  copySharedExtensionFiles(sourceDir, firefoxDir);
  writeTargetManifest(firefoxManifestPath, firefoxDir);

  return { chromeDir, firefoxDir };
}

const isDirectExecution =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  path.resolve(process.argv[1]).endsWith(path.join("scripts", "build-extension.ts"));

if (isDirectExecution) {
  const built = buildExtensionTargets();
  process.stdout.write(
    `Built FlowFRU Browser Extension targets:\n  Chrome:  ${built.chromeDir}\n  Firefox: ${built.firefoxDir}\n`
  );
}
