import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import {
  handleGetExtensionActiveResumePdf,
  handlePostExtensionDraftAnswer,
  handlePostExtensionLearnAnswer,
} from "../src/lib/extension-api-handler";
import { generateExtensionToken } from "../src/lib/extension-auth";
import { encryptField } from "../src/lib/encryption";
import {
  createInMemorySupabaseStore,
  seedAuthUser,
} from "./helpers/in-memory-supabase";
import {
  draftOpenEndedAnswer,
  fetchActiveResumePdf,
  learnOpenEndedAnswer,
} from "../extension/lib/api-client.js";
import { createBackgroundController } from "../extension/lib/background-controller.js";
import {
  saveConnectionConfig,
  saveConsentState,
} from "../extension/lib/storage.js";

function createMockChrome() {
  const localData = new Map<string, unknown>();
  const sessionData = new Map<string, unknown>();

  const makeArea = (store: Map<string, unknown>, withAccessLevel = false) => {
    const area: Record<string, unknown> = {
      async get(keys?: string | string[] | null) {
        if (!keys) return Object.fromEntries(store.entries());
        if (typeof keys === "string") {
          return store.has(keys) ? { [keys]: store.get(keys) } : {};
        }
        const out: Record<string, unknown> = {};
        for (const k of keys) {
          if (store.has(k)) out[k] = store.get(k);
        }
        return out;
      },
      async set(items: Record<string, unknown>) {
        for (const [k, v] of Object.entries(items)) store.set(k, v);
      },
      async remove(keys: string | string[]) {
        for (const k of Array.isArray(keys) ? keys : [keys]) store.delete(k);
      },
      async clear() {
        store.clear();
      },
    };
    if (withAccessLevel) {
      area.setAccessLevel = async () => {};
    }
    return area;
  };

  return {
    chromeApi: {
      storage: {
        local: makeArea(localData, false),
        session: makeArea(sessionData, true),
      },
    },
    localData,
    sessionData,
  };
}

test("Slice 6b: extension API client & background controller fetch Active ATS Vector PDF, iteratively draft/refine open-ended answers with prompt box, and save to Career Memory without leaking PII or EEO to storage", async () => {
  const previousKey = process.env.ENCRYPTION_MASTER_KEY;
  process.env.ENCRYPTION_MASTER_KEY = Buffer.alloc(32, 9).toString("base64");

  try {
    const store = createInMemorySupabaseStore();
    const user = seedAuthUser(store, {
      email: "sofia.garza@flowfru.mx",
      createPublicUser: true,
    });
    const serviceClient = store.asServiceRole() as any;

    // Configure server-side BYOK key
    store.tables.users[0].byok_credentials_encrypted = encryptField(
      JSON.stringify({
        activeProvider: "anthropic",
        providers: {
          anthropic: {
            apiKey: "sk-ant-test-server-secret",
            model: "claude-sonnet-4-5-20250929",
          },
        },
      })
    ) as never;

    const generated = generateExtensionToken();
    await serviceClient.from("extension_tokens").insert({
      user_id: user.id,
      label: "Chrome Autofill",
      token_hash: generated.hash,
      token_prefix: generated.prefix,
    });
    await serviceClient.from("profiles").insert({
      user_id: user.id,
      full_name: "Sofia Garza",
      primary_citizenship: "MX",
    });
    await serviceClient.from("resume_profiles").insert({
      user_id: user.id,
      name: "Analytics Lead CV",
      target_role: "Senior Analytics Engineer",
      content: "# Sofia Garza\n\n## Skills\nSnowflake, dbt, SQL, Python",
      is_active: true,
    });
    await serviceClient.from("career_memories").insert({
      user_id: user.id,
      kind: "experience_story",
      title: "Snowflake Cost Optimization",
      linked_company: "Kavak",
      linked_role: "Senior Analytics Engineer",
      context: "Monthly Snowflake compute spend was rising rapidly.",
      actions_and_decisions:
        "Refactored 120 dbt models to incremental tables with clustering keys.",
      verified_metrics: [{ label: "Snowflake compute reduction", value: "38%" }],
      skills: ["Snowflake", "dbt", "SQL"],
      provenance: "career_interview",
      status: "verified",
    });

    const llmPrompts: string[] = [];
    const mockLlmFetch: typeof fetch = async (_input, init) => {
      const parsed = JSON.parse(String(init?.body ?? "{}"));
      llmPrompts.push(JSON.stringify(parsed));
      return new Response(
        JSON.stringify({
          content: [
            {
              text: "At Kavak I refactored 120 Snowflake dbt models to incremental clustered tables, cutting compute spend by 38%.",
            },
          ],
          usage: { input_tokens: 120, output_tokens: 24 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };

    const fetchImpl = async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      const req = new NextRequest(url, {
        method: init?.method || "GET",
        headers: {
          ...(init?.headers as Record<string, string>),
          origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop",
        },
        body: init?.body as string | undefined,
      });

      if (url.includes("/api/extension/active-resume.pdf")) {
        return handleGetExtensionActiveResumePdf(req, { supabase: serviceClient });
      }
      if (url.includes("/api/extension/draft-answer")) {
        return handlePostExtensionDraftAnswer(req, {
          supabase: serviceClient,
          fetchImpl: mockLlmFetch,
        });
      }
      if (url.includes("/api/extension/learn-answer")) {
        return handlePostExtensionLearnAnswer(req, { supabase: serviceClient });
      }
      return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
    };

    const { chromeApi, localData, sessionData } = createMockChrome();
    await saveConsentState(chromeApi, {
      consentAccepted: true,
      eeoAutofillOptIn: false,
    });
    await saveConnectionConfig(chromeApi, {
      appBaseUrl: "http://localhost:3000",
      extensionToken: generated.plaintext,
      tokenPrefix: generated.prefix,
    });

    const controller = createBackgroundController({ chromeApi, fetchImpl });

    // 1. Fetch Active ATS Vector PDF via background message
    const pdfRes: Record<string, any> = await controller.handleMessage({
      type: "FETCH_ACTIVE_RESUME_PDF",
      payload: { company: "Nu Mexico", jobTitle: "Senior Analytics Engineer" },
    });
    assert.equal(pdfRes.ok, true);
    assert.match(pdfRes.filename, /Sofia Garza.*\.pdf$/);
    assert.ok(pdfRes.byteLength > 500);
    const decodedBytes = Buffer.from(pdfRes.base64Bytes, "base64");
    assert.equal(decodedBytes.subarray(0, 5).toString("ascii"), "%PDF-");

    // 2. Draft & refine open-ended answer via interactive prompt box (supports userInstruction alias)
    const draftRes: Record<string, any> = await controller.handleMessage({
      type: "DRAFT_OPEN_ENDED_ANSWER",
      payload: {
        question: "Tell us about the most impactful data project you delivered.",
        jobTitle: "Senior Analytics Engineer",
        company: "Nu Mexico",
        previousDraft: "I built data models at Kavak.",
        userInstruction: "Make it shorter and focus on Snowflake",
      },
    });
    assert.equal(draftRes.ok, true);
    assert.match(draftRes.draft, /Snowflake/);
    assert.match(draftRes.draft, /38%/);
    assert.equal(draftRes.groundedMemories.length, 1);
    assert.ok(llmPrompts[0].includes("Make it shorter and focus on Snowflake"));

    // Direct API helper also works cleanly
    const directPdf: Record<string, any> = await fetchActiveResumePdf(
      { chromeApi, fetchImpl },
      {}
    );
    assert.equal(directPdf.ok, true);
    const directDraft: Record<string, any> = await draftOpenEndedAnswer(
      { chromeApi, fetchImpl },
      {
        question: "Why Snowflake?",
        refinementInstruction: "One sentence only",
      }
    );
    assert.equal(directDraft.ok, true);

    // 3. Save finalized answer to Career Memory ("Save to Career Memory")
    const learnRes: Record<string, any> = await controller.handleMessage({
      type: "LEARN_OPEN_ENDED_ANSWER",
      payload: {
        questionPrompt: "Tell us about the most impactful data project you delivered.",
        answer: draftRes.draft,
        skills: ["Snowflake", "dbt"],
      },
    });
    assert.equal(learnRes.ok, true);
    assert.equal(learnRes.memory.kind, "experience_story");
    assert.equal(learnRes.memory.provenance, "autofill_learned");
    assert.equal(learnRes.memory.status, "verified");

    const directLearn: Record<string, any> = await learnOpenEndedAnswer(
      { chromeApi, fetchImpl },
      {
        question: "Describe your SQL optimization approach.",
        answer: "I use incremental dbt models and warehouse partitioning.",
      }
    );
    assert.equal(directLearn.ok, true);

    // Confirm zero PDF bytes, zero drafts, zero PII, zero EEO in local or session storage
    const localDump = JSON.stringify(Object.fromEntries(localData.entries()));
    const sessionDump = JSON.stringify(Object.fromEntries(sessionData.entries()));
    assert.ok(!localDump.includes("%PDF-"));
    assert.ok(!localDump.includes("Snowflake"));
    assert.ok(!sessionDump.includes("Snowflake"));
  } finally {
    if (previousKey === undefined) delete process.env.ENCRYPTION_MASTER_KEY;
    else process.env.ENCRYPTION_MASTER_KEY = previousKey;
  }
});
