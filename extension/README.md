# FlowFRU Browser Extension (Chrome, Edge & Firefox Manifest V3)

Cross-browser Manifest V3 companion for FlowFRU that captures live **Job Postings** on demand, runs privacy-hardened **Application Autofill** with clean-room MAIN-world **ATS** framework bridges and company-scoped **Screening Defaults**, and supports explicit click-only Web AI capture from `gemini.google.com`, `chatgpt.com`, and `claude.ai` (ADR-0007).

## Build Chrome + Firefox MV3 Packages

```bash
npm run build:extension
```

Outputs target-specific MV3 directories from the shared `extension/` source:
- `dist/extension-chrome/` — Chrome & Edge MV3 (`side_panel`, `background.service_worker`)
- `dist/extension-firefox/` — Firefox MV3 (`sidebar_action`, `background.scripts`, `browser_specific_settings.gecko`)

## Load Unpacked in Chrome or Edge

1. Open `chrome://extensions` (Chrome) or `edge://extensions` (Microsoft Edge).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select `extension/` (or `dist/extension-chrome/`).
4. Pin **FlowFRU Browser Extension** to your toolbar.

## Load Temporary Add-on in Firefox

1. Run `npm run build:extension`.
2. Open `about:debugging#/runtime/this-firefox`.
3. Click **Load Temporary Add-on…** and select `dist/extension-firefox/manifest.json`.
4. Open the FlowFRU sidebar from the toolbar icon or `Alt+Shift+J`.

## First-Open Privacy Consent & Connecting to FlowFRU

1. Click the FlowFRU extension icon (or press `Alt+Shift+J`).
2. Review the first-open privacy notice and choose whether to opt in to **EEO Response** autofill (**OFF by default**), then click **Accept & Continue**.
3. Connect your account using either:
   - **1-Click Connect:** Open `/profile` in FlowFRU and click **Connect Extension** inside the **Browser Extension** card.
   - **Manual Token Paste:** Copy the one-time `ffru_ext_...` Extension Token from `/profile` and paste it into the popup.
4. Click **Settings → Disconnect & Wipe RAM** at any time to clear your session RAM cache and disconnect.

## Clipping a Job Posting

1. Navigate to any Job Posting on LinkedIn, Indeed, Glassdoor, OCCMundial, Computrabajo, Greenhouse, Lever, Workday, Ashby, Workable, or a company career page.
2. Open the extension popup (or press `Alt+Shift+J` / `Alt+Shift+K`).
3. Review or edit the extracted fields (`title`, `company`, `location`, `postedAt`, `url`, `description`) and click **Save to FlowFRU**.
4. Click **Open & Tailor in FlowFRU →** to launch a **Tailoring Session** in the FlowFRU web app.

## Multi-Step ATS Application Autofill

1. Open any employer **ATS** application form (**Workday**, **Greenhouse**, **Lever**, **Ashby**, **Workable**, or any generic portal) and switch to **Application Autofill**.
2. Click **Scan & Fill This Step** to populate standard **Candidate Profile**, synced **Active Resume** history, 4-dimension **Language Proficiency**, and **Citizenship** fields with visual highlights and 1-click **Undo**. Multi-step wizards automatically re-scan when you advance to the next step without overwriting manual edits.
3. **Active ATS Vector PDF:** FlowFRU checks whether a CV is already uploaded before attaching via `DataTransfer`. Existing CVs are skipped by default with an explicit **Replace with Active ATS Vector PDF** action and a 1-click **Download Active ATS Vector PDF** fallback.
4. **Voluntary EEO Response:** Stays OFF unless opted in; click **Fill EEO Fields** per form to fetch zero-cache in-flight and immediately discard from memory.
5. **Open-Ended Questions:** Never auto-inserted. Click **Draft with Career Memory**, refine iteratively with the interactive **prompt box**, edit freely, then click **Insert Answer** and optionally **Save to Career Memory**.
6. **Hard Safety Invariant:** The extension **never** clicks final Submit or Apply buttons.

## Privacy & Architecture Guarantees (ADR-0007)

- **`chrome.storage.local`:** Stores ONLY non-PII connection config (`appBaseUrl`, revocable Extension Token, display metadata, consent flags). Never stores phone, address, resume text, or **EEO Response**.
- **`chrome.storage.session` (`TRUSTED_CONTEXTS`):** Volatile RAM-only cache for non-EEO **Candidate Profile** data with a 15-minute TTL, unreadable by web pages or content scripts, and immediately wiped on **Disconnect & Wipe RAM** or browser close.
- **EEO Response:** Zero-cache in-flight only — never written to `chrome.storage.local` or `chrome.storage.session`.
- **Web-Only Tailoring:** Resume editing, **Tailoring Sessions**, and **ATS Vector PDF** generation stay strictly inside the FlowFRU web app.
