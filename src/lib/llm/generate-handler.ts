import { NextRequest, NextResponse } from "next/server";
import type { LLMCompletionRequest, LLMCompletionResponse } from "@/lib/llm/types";
import {
  getAuthenticatedUser,
  type SessionAuthSupabaseClient,
} from "@/lib/api-auth";

export async function handleGenerateLlm(
  request: NextRequest,
  supabase?: SessionAuthSupabaseClient
): Promise<NextResponse> {
  const user = await getAuthenticatedUser(supabase);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body: LLMCompletionRequest = await request.json();
    const {
      provider,
      model,
      apiKey,
      messages = [],
      systemPrompt,
      temperature = 0.7,
      maxTokens = 4096,
      testOnly = false,
    } = body;

    if (provider === "manual") {
      return NextResponse.json(
        {
          error:
            "Manual provider does not execute server API calls. Use prompt copying instead.",
        },
        { status: 400 }
      );
    }

    if (!apiKey || !apiKey.trim()) {
      return NextResponse.json(
        {
          error: `No API key provided for ${provider}. Please configure your key in AI Settings.`,
        },
        { status: 400 }
      );
    }

    const payloadMessages = testOnly
      ? [{ role: "user" as const, content: "Respond strictly with the single word: OK" }]
      : messages;

    switch (provider) {
      case "anthropic":
        return await handleAnthropic({
          apiKey,
          model: model || "claude-3-7-sonnet-20250219",
          messages: payloadMessages,
          systemPrompt,
          temperature,
          maxTokens: testOnly ? 20 : maxTokens,
        });

      case "openai":
        return await handleOpenAI({
          apiKey,
          model: model || "gpt-4o",
          messages: payloadMessages,
          systemPrompt,
          temperature,
          maxTokens: testOnly ? 20 : maxTokens,
        });

      case "gemini":
        return await handleGemini({
          apiKey,
          model: model || "gemini-2.0-flash",
          messages: payloadMessages,
          systemPrompt,
          temperature,
          maxTokens: testOnly ? 20 : maxTokens,
        });

      default:
        return NextResponse.json(
          { error: `Unsupported LLM provider: ${provider}` },
          { status: 400 }
        );
    }
  } catch (error: unknown) {
    console.error("BYOK Proxy error:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Internal server error processing LLM request",
      },
      { status: 500 }
    );
  }
}

async function handleAnthropic(params: {
  apiKey: string;
  model: string;
  messages: { role: string; content: string }[];
  systemPrompt?: string;
  temperature: number;
  maxTokens: number;
}): Promise<NextResponse> {
  const { apiKey, model, messages, systemPrompt, temperature, maxTokens } = params;

  const formattedMessages = messages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map((m) => ({
      role: m.role as "user" | "assistant",
      content: m.content,
    }));

  if (formattedMessages.length === 0) {
    formattedMessages.push({ role: "user", content: "Hello" });
  }

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey.trim(),
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      temperature,
      ...(systemPrompt ? { system: systemPrompt } : {}),
      messages: formattedMessages,
    }),
  });

  const data = await res.json();

  if (!res.ok) {
    const errorMsg = data?.error?.message || `Anthropic API error (${res.status})`;
    return NextResponse.json({ error: errorMsg }, { status: res.status });
  }

  const content = data.content?.[0]?.text || "";
  const responsePayload: LLMCompletionResponse = {
    content,
    provider: "anthropic",
    model,
    usage: {
      promptTokens: data.usage?.input_tokens,
      completionTokens: data.usage?.output_tokens,
      totalTokens: (data.usage?.input_tokens || 0) + (data.usage?.output_tokens || 0),
    },
  };

  return NextResponse.json(responsePayload);
}

async function handleOpenAI(params: {
  apiKey: string;
  model: string;
  messages: { role: string; content: string }[];
  systemPrompt?: string;
  temperature: number;
  maxTokens: number;
}): Promise<NextResponse> {
  const { apiKey, model, messages, systemPrompt, temperature, maxTokens } = params;

  const formattedMessages: { role: string; content: string }[] = [];
  if (systemPrompt) {
    formattedMessages.push({ role: "system", content: systemPrompt });
  }
  for (const m of messages) {
    formattedMessages.push({ role: m.role, content: m.content });
  }

  if (formattedMessages.length === 0) {
    formattedMessages.push({ role: "user", content: "Hello" });
  }

  const isReasoningModel = model.startsWith("o1") || model.startsWith("o3");

  const requestBody: Record<string, unknown> = {
    model,
    messages: formattedMessages,
  };

  if (isReasoningModel) {
    requestBody.max_completion_tokens = maxTokens;
  } else {
    requestBody.max_tokens = maxTokens;
    requestBody.temperature = temperature;
  }

  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey.trim()}`,
    },
    body: JSON.stringify(requestBody),
  });

  const data = await res.json();

  if (!res.ok) {
    const errorMsg = data?.error?.message || `OpenAI API error (${res.status})`;
    return NextResponse.json({ error: errorMsg }, { status: res.status });
  }

  const content = data.choices?.[0]?.message?.content || "";
  const responsePayload: LLMCompletionResponse = {
    content,
    provider: "openai",
    model,
    usage: {
      promptTokens: data.usage?.prompt_tokens,
      completionTokens: data.usage?.completion_tokens,
      totalTokens: data.usage?.total_tokens,
    },
  };

  return NextResponse.json(responsePayload);
}

async function handleGemini(params: {
  apiKey: string;
  model: string;
  messages: { role: string; content: string }[];
  systemPrompt?: string;
  temperature: number;
  maxTokens: number;
}): Promise<NextResponse> {
  const { apiKey, model, messages, systemPrompt, temperature, maxTokens } = params;

  const contents = messages.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content }],
  }));

  if (contents.length === 0) {
    contents.push({ role: "user", parts: [{ text: "Hello" }] });
  }

  const requestBody: Record<string, unknown> = {
    contents,
    generationConfig: {
      temperature,
      maxOutputTokens: maxTokens,
    },
  };

  if (systemPrompt) {
    requestBody.systemInstruction = {
      parts: [{ text: systemPrompt }],
    };
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey.trim()}`;

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(requestBody),
  });

  const data = await res.json();

  if (!res.ok) {
    const errorMsg = data?.error?.message || `Gemini API error (${res.status})`;
    return NextResponse.json({ error: errorMsg }, { status: res.status });
  }

  const content = data.candidates?.[0]?.content?.parts?.[0]?.text || "";
  const responsePayload: LLMCompletionResponse = {
    content,
    provider: "gemini",
    model,
    usage: {
      promptTokens: data.usageMetadata?.promptTokenCount,
      completionTokens: data.usageMetadata?.candidatesTokenCount,
      totalTokens: data.usageMetadata?.totalTokenCount,
    },
  };

  return NextResponse.json(responsePayload);
}
