import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const EXTENSION_DIR = path.join(process.cwd(), "extension");

function listFilesRecursive(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const entries = readdirSync(dir);
  const out: string[] = [];
  for (const name of entries) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      out.push(...listFilesRecursive(full));
    } else {
      out.push(full);
    }
  }
  return out;
}

test("Slice 5: manifest.json is valid MV3 with minimal permissions, scoped origins, keyboard shortcut, and valid PNG icons", () => {
  const manifestPath = path.join(EXTENSION_DIR, "manifest.json");
  assert.ok(existsSync(manifestPath), "extension/manifest.json must exist");

  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<
    string,
    any
  >;

  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.background?.service_worker, "background.js");
  assert.equal(manifest.background?.type, "module");
  assert.equal(manifest.action?.default_popup, undefined);
  assert.equal(manifest.side_panel, undefined);

  // Minimal permissions only (ADR-0009 right-docked drawer + active-tab detection via "tabs")
  assert.deepEqual(
    [...(manifest.permissions ?? [])].sort(),
    ["activeTab", "scripting", "storage", "tabs"]
  );

  // Host permissions include FlowFRU + Web AI + http/https for on-demand cross-origin ATS iframe injection (never persistent <all_urls> content_scripts)
  const hostPerms: string[] = manifest.host_permissions ?? [];
  assert.ok(hostPerms.length >= 10, "Expected FlowFRU + Web AI + http/https host_permissions");
  assert.ok(hostPerms.includes("http://*/*"), "Expected http://*/* host_permission for cross-origin ATS iframes");
  assert.ok(hostPerms.includes("https://*/*"), "Expected https://*/* host_permission for cross-origin ATS iframes");
  for (const perm of hostPerms) {
    assert.ok(!perm.includes("<all_urls>"), `Prefer explicit http/https over <all_urls>: ${perm}`);
  }

  // Content scripts strictly limited to FlowFRU origins across all routes (never <all_urls> or job boards)
  const contentScripts: Array<{ matches: string[]; js: string[] }> =
    manifest.content_scripts ?? [];
  const allMatches = contentScripts.flatMap((cs) => cs.matches);
  assert.ok(
    allMatches.includes("https://flowfru.com/*"),
    "Content script matches must include all-route https://flowfru.com/*"
  );
  assert.ok(
    allMatches.includes("https://*.vercel.app/*"),
    "Content script matches must include all-route https://*.vercel.app/*"
  );
  for (const cs of contentScripts) {
    for (const match of cs.matches) {
      assert.ok(
        /localhost|127\.0\.0\.1|flowfru\.com|vercel\.app/i.test(match),
        `Content script match must stay scoped to FlowFRU origins, found: ${match}`
      );
      assert.ok(!match.includes("<all_urls>"));
    }
    for (const jsFile of cs.js) {
      assert.ok(existsSync(path.join(EXTENSION_DIR, jsFile)));
    }
  }

  // Keyboard shortcut command defined
  assert.ok(
    manifest.commands && Object.keys(manifest.commands).length > 0,
    "manifest.json must declare a keyboard shortcut command"
  );

  // Icons exist and are valid PNGs
  const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  for (const size of ["16", "48", "128"]) {
    const iconRel = manifest.icons?.[size];
    assert.ok(iconRel, `Missing icon size ${size}`);
    const iconAbs = path.join(EXTENSION_DIR, iconRel);
    assert.ok(existsSync(iconAbs), `Icon file missing: ${iconRel}`);
    const bytes = readFileSync(iconAbs);
    assert.ok(
      bytes.subarray(0, 8).equals(PNG_MAGIC),
      `Icon ${iconRel} is not a valid PNG file`
    );
  }

  // All referenced entry files exist
  assert.ok(existsSync(path.join(EXTENSION_DIR, "background.js")));
  assert.ok(existsSync(path.join(EXTENSION_DIR, "drawer-host.js")));
  assert.ok(existsSync(path.join(EXTENSION_DIR, "popup.html")));
  assert.ok(existsSync(path.join(EXTENSION_DIR, "popup.js")));
  assert.ok(existsSync(path.join(EXTENSION_DIR, "popup.css")));
  assert.ok(existsSync(path.join(EXTENSION_DIR, "README.md")));

  // Background service worker toggles right-docked drawer on action click with restricted-page fallback
  const bgSrc = readFileSync(path.join(EXTENSION_DIR, "background.js"), "utf8");
  assert.ok(bgSrc.includes("toggleDrawerForTab"));
  assert.ok(bgSrc.includes("syncActionPopupForTab"));
});

test("Slice 5: popup UI honors first-open consent (EEO OFF by default), Job Clipper preview, Open & Tailor handoff, and strict web-only tailoring boundary", () => {
  const popupHtml = readFileSync(
    path.join(EXTENSION_DIR, "popup.html"),
    "utf8"
  );
  const popupJs = readFileSync(path.join(EXTENSION_DIR, "popup.js"), "utf8");

  // First-open privacy consent & EEO opt-in unchecked by default
  assert.ok(popupHtml.includes("EEO Response"), "Must use canonical term EEO Response");
  const eeoCheckboxMatch = popupHtml.match(
    /<input[^>]*id="consent-eeo-opt-in"[^>]*>/i
  );
  assert.ok(eeoCheckboxMatch, "Missing consent-eeo-opt-in checkbox");
  assert.ok(
    !/\bchecked\b/i.test(eeoCheckboxMatch[0]),
    "EEO Response opt-in checkbox must be OFF (unchecked) by default"
  );

  // Required controls & labels (Ticket #78 + Ticket #85 Side Panel UI)
  assert.ok(popupHtml.includes('id="btn-open-settings"'));
  assert.ok(popupHtml.includes('id="btn-disconnect-wipe"'));
  assert.ok(popupHtml.includes(">Disconnect<") || popupHtml.includes("Disconnect"));
  assert.ok(popupHtml.includes("External Job Scanner"));
  assert.ok(!popupHtml.includes("Clip Job Posting"));
  assert.ok(popupHtml.includes("Create External Job Post for Flow"));
  assert.ok(
    popupHtml.includes("Open &amp; Tailor in FlowFRU") ||
      popupHtml.includes("Open & Tailor in FlowFRU")
  );
  assert.ok(popupHtml.includes('id="btn-create-external-job"'));
  assert.ok(!popupHtml.includes('id="form-clip-job"'));
  assert.ok(!popupHtml.includes('id="clip-title"'));
  assert.ok(!popupHtml.includes('id="clip-description"'));

  // Stripped-down Side Panel UI removes EEO badge, unfilled/standard subtext, ATS badge, separate PDF & EEO cards, and verbose settings panel
  assert.ok(!popupHtml.includes('id="status-eeo-badge"'));
  assert.ok(!popupHtml.includes('id="af-adapter-badge"'));
  assert.ok(!popupHtml.includes('id="af-step-summary"'));
  assert.ok(!popupHtml.includes('id="af-resume-card"'));
  assert.ok(!popupHtml.includes('id="af-eeo-card"'));
  assert.ok(!popupHtml.includes('id="settings-panel"'));

  // On-demand executeScript clipping proxied through background worker (works inside cross-origin drawer iframe)
  const bgControllerJs = readFileSync(
    path.join(EXTENSION_DIR, "lib", "background-controller.js"),
    "utf8"
  );
  assert.ok(popupJs.includes('sendBackgroundMessage("SCAN_JOB_POSTING"'));
  assert.ok(popupJs.includes('sendBackgroundMessage("INJECT_AUTOFILL_RUNTIME"'));
  assert.ok(popupJs.includes('sendBackgroundMessage("OPEN_TAB"'));
  assert.ok(bgControllerJs.includes("chromeApi.scripting.executeScript"));

  // Strict web-only tailoring boundary: no CV editor or tailoring UI in extension
  assert.ok(!/edit\s+resume|tailor\s+bullets|generate\s+pdf|jsPDF/i.test(popupHtml));
  assert.ok(!/generateStructuredAtsVectorPdf|jsPDF/i.test(popupJs));
});

function stripJsComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

test("Slice 5: static privacy audit confirms zero console logging, zero page localStorage writes, TRUSTED_CONTEXTS enforcement, and tsconfig exclusion", () => {
  const allFiles = listFilesRecursive(EXTENSION_DIR);
  const jsFiles = allFiles.filter((f) => f.endsWith(".js"));
  assert.ok(jsFiles.length >= 5, "Expected extension JS modules");

  for (const file of jsFiles) {
    const content = stripJsComments(readFileSync(file, "utf8"));
    const rel = path.relative(process.cwd(), file);
    assert.ok(
      !/\bconsole\.(log|debug|info|warn|error)\s*\(/.test(content),
      `Forbidden console logging found in ${rel} (ADR-0007)`
    );
    assert.ok(
      !/\b(window\.)?(localStorage|sessionStorage)\b/.test(content),
      `Forbidden page Web Storage access found in ${rel} (ADR-0007)`
    );
  }

  const storageSrc = readFileSync(
    path.join(EXTENSION_DIR, "lib", "storage.js"),
    "utf8"
  );
  const bgSrc = readFileSync(path.join(EXTENSION_DIR, "background.js"), "utf8");
  assert.ok(storageSrc.includes('accessLevel: "TRUSTED_CONTEXTS"'));
  assert.ok(bgSrc.includes("ensureTrustedSessionAccessLevel"));

  const tsconfig = JSON.parse(
    readFileSync(path.join(process.cwd(), "tsconfig.json"), "utf8")
  ) as { exclude?: string[] };
  assert.ok(
    Array.isArray(tsconfig.exclude) && tsconfig.exclude.includes("extension"),
    'tsconfig.json must exclude "extension"'
  );
});
