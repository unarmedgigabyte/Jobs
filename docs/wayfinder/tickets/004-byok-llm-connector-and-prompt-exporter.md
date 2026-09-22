# Prototype BYOK LLM Connector and One-Click Prompt Copier

- **Type**: `wayfinder:prototype`
- **Status**: Closed
- **Assignee**: Completed
- **Blocked By**: `Prototype Multi-Resume Profile Store and In-Browser Markdown Editor` (003)

## Question

How should the client-side BYOK configuration (securely saving user API keys for Anthropic, OpenAI, or Gemini in browser storage) and the fallback zero-cost "1-Click Copy Prompt for ChatGPT/Claude Web" button be implemented to power resume tailoring with zero hosting expense?

## Resolution

Implemented zero-cost client-side BYOK & 1-Click prompt copier:
1. **Types & Registry (`src/lib/llm/types.ts`)**: Supported providers (`anthropic`, `openai`, `gemini`, `manual`), model registry (`claude-3-5-sonnet`, `gpt-4o-mini`, `gemini-1.5-flash`, etc.).
2. **Key Storage (`src/lib/llm/storage.ts`)**: Client-side localStorage key persistence with `useLLMSettings` reactive hook and zero server retention.
3. **Proxy Route & Client (`src/app/api/llm/generate/route.ts`, `src/lib/llm/client.ts`)**: Streamlined API proxy passing user key directly to provider with zero disk logging.
4. **1-Click Prompt Exporter (`src/lib/llm/prompt-generator.ts`, `src/components/llm/OneClickPromptCopier.tsx`)**: High-converting ATS prompt generator with quick links to ChatGPT, Claude, and Gemini web apps.
5. **UI Settings Drawer (`src/components/llm/LLMSettingsModal.tsx`, `src/components/layout/TopBar.tsx`)**: Settings drawer with live connection test and active provider pill.
6. **Verified**: Passed test suite in `scripts/test-llm.ts` and `npm run build` production check.
