# FlowFRU

Job discovery, resume matching, and AI-assisted resume tailoring workspace focused on Mexico Data & Analytics and Tech roles, structured to expand to additional sectors and countries over time.

## Language

### Jobs & Discovery

**Job Posting**:
A single open role available for discovery, scoring, and resume tailoring, whether collected automatically from an external source or captured as an **External Job**.
_Avoid_: Listing, opening, vacancy, job card

**Sector**:
A top-level industry category that groups **Job Postings** and drives filtering; currently active for Data & Analytics and Software & Tech, with Aerospace & Defense and Automotive & EV defined as dormant sectors ready to activate later.
_Avoid_: Industry, vertical, track

**Freshness Verdict**:
A status assigned to a **Job Posting** based on how long it has been observed and whether it is still present at its source: Fresh, Stale, Re-stamped, or Ghost.
_Avoid_: Liveness, age tag, staleness flag

**Ingest Pipeline**:
The scheduled and on-demand process that collects **Job Postings** from zero-key global career-site feeds, multi-**ATS** and regional/remote tech feeds, and the **Company Watchlist** (with optional aggregator APIs), deduplicates them, and marks vanished roles closed.
_Avoid_: Sync job, scraper, crawler

**ATS (Applicant Tracking System)**:
The hiring software an employer uses to publish **Job Postings** and receive candidate applications.
_Avoid_: Career portal, HR system

**ATS Adapter**:
A vendor-specific connector that reads **Job Postings** directly from an employer's **ATS**.
_Avoid_: Scraper, spider, board fetcher

**Company Watchlist**:
A curated list of specific target employers polled directly via **ATS Adapters**, independent of broad job feeds.
_Avoid_: Company registry, board list

**External Job**:
A private **Job Posting** captured directly by a candidate via a public link auto-extractor or the **Browser Extension**'s one-click page scanner (with no manual form entry), visible in both their **External** tab and their general job feed.
_Avoid_: Manual Job Entry, community listing, scraped URL, job submission

**ITAR Restriction**:
A flag on a **Job Posting** indicating the role requires specific nationality, export-control eligibility, or security clearance.
_Avoid_: Clearance tag, citizenship lock

**Guest Preview**:
A signed-out browsing mode of the job feed that lets visitors filter **Job Postings**, expand details, and open original employer links, while routing account, **Resume Profile**, and **Tailoring Session** actions to sign-in or sign-up.
_Avoid_: Public jobs page, anonymous dashboard, demo mode

### Candidate & Resumes

**Candidate Profile**:
A signed-in user's personal identity, contact details, **Citizenship**, **Apply Scope**, **Language Proficiency**, **Screening Defaults**, work preferences, and structured experience/education/certifications synced from their **Active Resume**, kept ready for job filtering and **Application Autofill**.
_Avoid_: Account, user settings, bio

**Screening Defaults**:
A candidate's reusable global defaults (such as age eligibility, basic qualifications, privacy notice consent, conflicts of interest, employer agreements, and payroll loans) paired with company-scoped exception lists (such as specific employers where the candidate previously worked or has relatives), stored on the **Candidate Profile** for **Application Autofill**.
_Avoid_: Hardcoded rules, compliance answers, questionnaire presets

**Language Proficiency**:
A candidate's structured CEFR self-assessment for each spoken language across Reading, Speaking, Writing, and General levels, stored on the **Candidate Profile** for application autofill and summarized by General level on **Resume Profiles**.
_Avoid_: Language tags, fluency list, spoken languages

**EEO Response**:
Voluntary demographic self-identification (gender, race or ethnicity, veteran status, and disability status) stored strictly isolated from the **Candidate Profile** for future application autofill and clearable at any time.
_Avoid_: Demographics, compliance form, diversity fields

**Citizenship**:
A candidate's primary nationality and optional secondary nationality, used to evaluate **ITAR Restrictions** and cross-border role eligibility.
_Avoid_: Nationality, passport, work auth

**Apply Scope**:
The set of countries in which a candidate wants to discover **Job Postings**, defaulting to Mexico.
_Avoid_: Target countries, geo filter

**Onboarding Draft**:
Temporary state saved while a new user progresses through initial setup before their **Candidate Profile**, **EEO Response**, and first **Resume Profile** are finalized.
_Avoid_: Wizard state, signup cookie

**Resume Profile**:
One of up to five saved, structured CV variants (summary, skills, work experience, education, projects, and certifications, plus concise general language levels from **Language Proficiency**) belonging to a candidate, with exactly one marked as the **Active Resume**.
_Avoid_: CV draft, resume file, master doc

**Active Resume**:
The single **Resume Profile** currently selected to compute **Match Scores** across the job feed and supply tailored experience data to the **Candidate Profile** for application autofill.
_Avoid_: Default CV, primary resume

**Career Memory**:
A candidate's persistent, user-verified collection of detailed project stories, measurable outcomes, technical trade-offs, and reusable application answers across their career, stored independently of any single **Resume Profile**.
_Avoid_: Knowledge base, chat history, notes, experience bank

### Matching & Tailoring

**Career Interview**:
An interactive, multi-turn AI interview workflow led by **Burble** that probes a candidate's roles and projects to capture concrete scope, decisions, and verified metrics into **Career Memory**.
_Avoid_: Mini-interview, grill session, onboarding chat

**Burble**:
The AI interviewer persona that conducts a **Career Interview**, probing a candidate's roles and projects with guided options and follow-up questions until their context is deeply captured in **Career Memory**.
_Avoid_: Interview bot, chat assistant, harness LLM

**Match Score**:
A 0–100 rating computed dynamically for a specific pair of **Active Resume** and **Job Posting** across four weighted dimensions: Title/Seniority (25%), Technical Skills (35%), Experience Timeline (25%), and Education/Certifications (15%).
_Avoid_: Compatibility, fit rating, static job score

**Tailoring Session**:
An interactive slide-over workflow where a candidate chooses a base **Resume Profile**, inspects **Match Score** and writing/keyword diagnostics for a **Job Posting**, selects missing skills via a **Keyword Checklist**, runs either an in-app **Tailoring Harness** rewrite or a grounded Web AI prompt workflow (with optional **Career Interview** deepening), and confirms saving the tailored result as their **Active Resume**.
_Avoid_: Tailoring call, CV optimization, prompt run

**Tailoring Harness**:
The unified, verification-gated AI workflow inside a **Tailoring Session** that grounds both quick and deep **Resume Profile** rewrites in the **Active Resume** and verified **Career Memory**, enforces locked biographical facts and **Keyword Checklist** boundaries, and computes deterministic before-and-after quality and **Match Score** diagnostics.
_Avoid_: Prompt wrapper, AI pipeline, rewrite script

**Keyword Checklist**:
The list of recommended skills and terms extracted from a **Job Posting** that are missing from the candidate's **Resume Profile**; the candidate ticks only the keywords they genuinely possess before AI rewriting runs.
_Avoid_: Missing keywords, skill tags

**AI Connection**:
A candidate's server-encrypted direct AI provider API key—pasted into a single unified key field that automatically detects Google Gemini, Anthropic, or OpenAI and discovers live available models—used to power in-app **Tailoring Sessions**, **Career Interviews**, and **Application Autofill** open-ended drafts alongside zero-API Web AI prompt workflows.
_Avoid_: BYOK Key, LLM settings, billing key, raw token, OpenRouter middleman

**ATS Vector PDF**:
A clean, selectable-text PDF generated directly from a tailored **Resume Profile** with a customizable filename, formatted for reliable parsing by employer **ATS** software.
_Avoid_: Export file, print view, resume snapshot

### Browser Extension & Autofill

**Browser Extension**:
The Chrome and Firefox browser companion that captures live **Job Postings** into FlowFRU, performs **Application Autofill** on employer **ATS** forms using **Candidate Profile** and **Screening Defaults**, launches and pastes **Tailoring Session** prompts into Web AI chat tabs, and uploads finished tailored resume outputs and **Career Memory** cards as pending results without modifying **Resume Profiles** directly.
_Avoid_: Chrome plugin, scraper extension, helper addon

**Application Autofill**:
The **Browser Extension** workflow that populates employer **ATS** application forms using a candidate's **Candidate Profile**, **Language Proficiency**, **Citizenship**, opt-in **EEO Response**, and verified **Career Memory**.
_Avoid_: Form filler, auto-apply bot, quick apply
