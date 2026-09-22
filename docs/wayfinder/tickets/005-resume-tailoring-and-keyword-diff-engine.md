# Prototype Resume Tailoring and Keyword Alignment Diff Engine

- **Type**: `wayfinder:prototype`
- **Status**: Closed
- **Assignee**: Completed
- **Blocked By**: `Prototype Extensible ATS Adapter Interface and Ingestion Pipeline` (002), `Prototype BYOK LLM Connector and One-Click Prompt Copier` (004)

## Question

How does the resume tailoring engine take a chosen `Resume Profile` (e.g. Operations CV) and a target `Job Posting` (e.g. Safran Manufacturing Engineer), prompt the LLM to output structured keyword match analysis and suggested bullet point modifications, and render an interactive diff UI for the user to review and selectively accept or reject suggestions?

## Resolution

Implemented end-to-end interactive resume tailoring and keyword diff alignment engine:
1. **Tailoring Engine (`src/lib/llm/tailoring-engine.ts`)**:
   - Structured ATS keyword extraction, matching score (0-100), missing keywords, and bullet point rewrites following the Google XYZ impact formula.
   - Dual execution: Direct BYOK LLM execution (`callLLM`) and exportable 1-Click web prompt with JSON/markdown response parser for free web users.
   - Markdown diff application and profile merge utilities.
2. **Interactive Diff Modal & Reviewer (`src/components/cv/TailoringDiffModal.tsx`, `src/components/cv/CvOptimizerPreview.tsx`)**:
   - Keyword coverage visualizer and match score card.
   - Per-bullet accept/reject toggle, inline editing, and Google XYZ rationale preview.
   - One-click save to active `ResumeProfile` or fork as a new specialized profile (e.g. "Operations CV (Tailored - Safran)").
3. **Dashboard & Customizer Integration**:
   - `src/components/dashboard/JobBoardDetail.tsx`: "Tailor Resume for this Job" button with profile picker drawer.
   - `src/app/(dashboard)/cv-customizer/page.tsx`: Deep-linked URL query handling (`?jobId=...`) linking job requirements directly into the resume editor.
4. **Verified**: Passed test suite in `scripts/test-tailoring-engine.ts` and `npm run build` compiled with 0 errors.
