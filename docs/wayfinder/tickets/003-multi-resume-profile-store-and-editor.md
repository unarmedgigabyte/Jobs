# Prototype Multi-Resume Profile Store and In-Browser Markdown Editor

- **Type**: `wayfinder:prototype`
- **Status**: Closed
- **Assignee**: Completed
- **Blocked By**: None

## Question

How should multiple resume profiles (e.g. Operations CV, Mechanical Engineering CV, Software CV) be modeled, stored (client-side LocalStorage/IndexedDB with optional DB sync), switched, and edited directly in the Next.js UI with real-time markdown preview?

## Resolution

Implemented complete client-side multi-resume profile architecture:
1. **Types (`src/lib/types.ts`)**: Defined `ResumeProfile` ({ id, name, targetRole, content, updatedAt }).
2. **Storage Service (`src/lib/resume-storage.ts`)**: Full CRUD with pre-seeded Operations CV & Mechanical Engineering CV profiles, local-first storage, and markdown export.
3. **Components**:
   - `src/components/cv/MarkdownEditor.tsx`: Live formatting toolbar, shortcut/tab support, auto-save state.
   - `src/components/cv/MarkdownRenderer.tsx`: Pure lightweight markdown renderer.
   - `src/components/cv/ResumeProfileManager.tsx`: Profile switcher, split-screen preview, profile metadata editing, PDF print layout.
4. **Integration**: `src/app/(dashboard)/cv-customizer/page.tsx` and `src/components/dashboard/CvPanel.tsx`.
5. **Verified**: Passed `scripts/verify-resume-store.ts` and `tsc --noEmit` build checks.
