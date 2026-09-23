# ADR 0003 — Hybrid LLM: Free Tier (Platform Key) + BYOK

**Status:** Accepted  
**Date:** 2026-09-23

## Context

CV tailoring requires an LLM. Users need a frictionless way to use it. Requiring an API key upfront creates a barrier; paying for all calls creates unbounded cost exposure.

## Decision

Hybrid model:

- **Free tier:** 5 Tailoring Calls per user per month, served using the platform's own Anthropic API key with Claude Haiku. Counter tracked in `users.tailoring_calls_used` (resets on `tailoring_calls_reset_at`). Cost per call ~$0.003 → $0.015/user/month at full usage. Acceptable at launch scale.
- **BYOK (unlimited):** User adds their own API key in Settings. Supported providers: Claude (Anthropic), GPT-4o (OpenAI), Gemini (Google). Key stored AES-256 encrypted in `users.llm_api_key_encrypted`. All tailoring calls for BYOK users route through their key — zero platform cost.
- **Provider selector:** Settings modal shows provider dropdown + key input, revealed when "Use my own API key" is toggled on. For non-technical users, a "Get a free Gemini key" link points to Google AI Studio (no credit card required).

The existing `src/lib/llm/client.ts` already has a provider abstraction — BYOK wires into that.

## Alternatives rejected

**BYOK-only from launch:** Creates sign-up friction. Users who don't have an API key (or don't know what one is) bounce. The 5-call free tier removes the barrier for first-time use.

**Platform pays for everything:** Unbounded cost. No incentive for power users to supply their own key. Unsustainable beyond hundreds of users.

**OAuth "Connect Claude/OpenAI":** Anthropic and OpenAI have no consumer OAuth flow. Not possible with current API offerings.

## Consequences

- Platform Anthropic key must be set in production environment (`ANTHROPIC_API_KEY`).
- `tailoring_calls_used` must be incremented atomically (race condition risk with concurrent requests — use a DB increment, not read-modify-write).
- BYOK key encryption key must be stored in environment, not in the DB.
- Monthly reset logic runs in the same Edge Function cron as job ingest (or a separate lightweight cron).
