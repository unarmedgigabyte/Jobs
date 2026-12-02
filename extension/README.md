# FlowFRU Browser Extension (Chrome & Edge Manifest V3)

Zero-build Manifest V3 companion for FlowFRU that captures live **Job Postings** on demand (including logged-in and bot-protected job portals) with strict zero-leak storage isolation (ADR-0007).

## Load Unpacked in Chrome or Edge

1. Open `chrome://extensions` (Chrome) or `edge://extensions` (Microsoft Edge).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select this `extension/` directory directly (no build step required).
4. Pin **FlowFRU Browser Extension** to your toolbar.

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

## Privacy & Architecture Guarantees (ADR-0007)

- **`chrome.storage.local`:** Stores ONLY non-PII connection config (`appBaseUrl`, revocable Extension Token, display metadata, consent flags). Never stores phone, address, resume text, or **EEO Response**.
- **`chrome.storage.session` (`TRUSTED_CONTEXTS`):** Volatile RAM-only cache for non-EEO **Candidate Profile** data with a 15-minute TTL, unreadable by web pages or content scripts, and immediately wiped on **Disconnect & Wipe RAM** or browser close.
- **EEO Response:** Zero-cache in-flight only — never written to `chrome.storage.local` or `chrome.storage.session`.
- **Web-Only Tailoring:** Resume editing, **Tailoring Sessions**, and **ATS Vector PDF** generation stay strictly inside the FlowFRU web app.
