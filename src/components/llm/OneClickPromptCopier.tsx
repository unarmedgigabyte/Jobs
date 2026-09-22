"use client";

import { useState } from "react";
import {
  generateTailoringPrompt,
  copyPromptToClipboard,
  getWebLLMLaunchUrl,
} from "@/lib/llm/prompt-generator";
import { TailoringPromptParams, WebPlatform } from "@/lib/llm/types";

interface OneClickPromptCopierProps {
  params: TailoringPromptParams;
  className?: string;
  buttonLabel?: string;
  variant?: "primary" | "secondary" | "minimal";
}

export function OneClickPromptCopier({
  params,
  className = "",
  buttonLabel = "1-Click Copy Prompt",
  variant = "secondary",
}: OneClickPromptCopierProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showPreview, setShowPreview] = useState(false);

  const promptText = generateTailoringPrompt(params);

  const handleCopy = async () => {
    const success = await copyPromptToClipboard(promptText);
    if (success) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    }
  };

  const handleLaunch = (platform: WebPlatform) => {
    handleCopy();
    window.open(getWebLLMLaunchUrl(platform), "_blank", "noopener,noreferrer");
  };

  const getButtonStyles = () => {
    switch (variant) {
      case "primary":
        return "inline-flex items-center gap-2 rounded-full bg-sky px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:opacity-95 transition-all";
      case "minimal":
        return "inline-flex items-center gap-1.5 text-xs text-sky-deep font-medium hover:underline";
      case "secondary":
      default:
        return "inline-flex items-center gap-2 rounded-full border border-sky-deep/40 bg-white px-4 py-2 text-sm font-medium text-sky-deep hover:bg-sky-soft/60 transition-colors shadow-sm";
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className={`${getButtonStyles()} ${className}`}
      >
        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m2 4H10m0 0l3-3m-3 3l3 3"
          />
        </svg>
        <span>{buttonLabel}</span>
      </button>

      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4 backdrop-blur-sm animate-in fade-in duration-200">
          <div
            className="relative flex max-h-[90vh] w-full max-w-2xl flex-col rounded-3xl bg-white shadow-2xl shadow-ink/20"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-line px-6 py-5 md:px-8">
              <div>
                <div className="flex items-center gap-2">
                  <span className="flex h-7 w-7 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"
                      />
                    </svg>
                  </span>
                  <h2 className="font-display text-xl text-ink">
                    Free 1-Click Tailoring Prompt
                  </h2>
                </div>
                <p className="mt-1 text-xs text-slate">
                  Zero cost, zero API keys. Formatted with ATS optimization rules and factuality guards.
                </p>
              </div>
              <button
                onClick={() => setIsOpen(false)}
                className="rounded-full p-2 text-slate hover:bg-surface-raised hover:text-ink transition-colors"
                aria-label="Close modal"
              >
                <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M6 18L18 6M6 6l12 12"
                  />
                </svg>
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-6 md:p-8 space-y-6">
              {/* Target info card */}
              <div className="rounded-2xl border border-sky/20 bg-sky-soft/30 p-4">
                <p className="text-xs font-semibold uppercase tracking-wider text-sky-deep">
                  Target Opportunity
                </p>
                <p className="mt-1 font-display text-base text-ink">
                  {params.jobTitle} <span className="text-slate font-normal">at</span> {params.company}
                </p>
              </div>

              {/* 3 Step Guide */}
              <div className="space-y-3">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate">
                  How it works in 3 simple steps:
                </p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="rounded-2xl border border-line bg-surface-raised p-3.5 text-center">
                    <span className="flex h-6 w-6 mx-auto items-center justify-center rounded-full bg-sky text-xs font-bold text-white mb-2">
                      1
                    </span>
                    <p className="text-xs font-semibold text-ink">Copy Prompt</p>
                    <p className="mt-1 text-[11px] text-slate">
                      Full resume + JD formatted with ATS prompts.
                    </p>
                  </div>
                  <div className="rounded-2xl border border-line bg-surface-raised p-3.5 text-center">
                    <span className="flex h-6 w-6 mx-auto items-center justify-center rounded-full bg-sky text-xs font-bold text-white mb-2">
                      2
                    </span>
                    <p className="text-xs font-semibold text-ink">Open LLM Web App</p>
                    <p className="mt-1 text-[11px] text-slate">
                      Launch ChatGPT, Claude, or Gemini for free.
                    </p>
                  </div>
                  <div className="rounded-2xl border border-line bg-surface-raised p-3.5 text-center">
                    <span className="flex h-6 w-6 mx-auto items-center justify-center rounded-full bg-sky text-xs font-bold text-white mb-2">
                      3
                    </span>
                    <p className="text-xs font-semibold text-ink">Paste &amp; Apply</p>
                    <p className="mt-1 text-[11px] text-slate">
                      Get structured bullet diffs &amp; tailored markdown.
                    </p>
                  </div>
                </div>
              </div>

              {/* Quick Launch Buttons */}
              <div>
                <p className="text-xs font-semibold text-ink mb-2">
                  1-Click Copy &amp; Launch Web App:
                </p>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <button
                    type="button"
                    onClick={() => handleLaunch("chatgpt")}
                    className="flex items-center justify-center gap-2 rounded-2xl border border-line bg-white p-3 text-sm font-semibold text-ink transition-all hover:border-emerald-500 hover:bg-emerald-50/30"
                  >
                    <span>⚡ ChatGPT Web</span>
                    <span className="text-xs text-slate">↗</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleLaunch("claude")}
                    className="flex items-center justify-center gap-2 rounded-2xl border border-line bg-white p-3 text-sm font-semibold text-ink transition-all hover:border-amber-600 hover:bg-amber-50/30"
                  >
                    <span>🤖 Claude Web</span>
                    <span className="text-xs text-slate">↗</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleLaunch("gemini")}
                    className="flex items-center justify-center gap-2 rounded-2xl border border-line bg-white p-3 text-sm font-semibold text-ink transition-all hover:border-blue-500 hover:bg-blue-50/30"
                  >
                    <span>💎 Gemini Web</span>
                    <span className="text-xs text-slate">↗</span>
                  </button>
                </div>
              </div>

              {/* Prompt Preview Accordion */}
              <div className="border-t border-line pt-4">
                <button
                  type="button"
                  onClick={() => setShowPreview(!showPreview)}
                  className="flex items-center justify-between w-full text-xs font-semibold text-slate hover:text-ink transition-colors"
                >
                  <span>{showPreview ? "Hide Formatted Prompt" : "Preview Full Prompt Content"}</span>
                  <span>{showPreview ? "▲" : "▼"}</span>
                </button>
                {showPreview && (
                  <div className="mt-3 max-h-60 overflow-y-auto rounded-2xl border border-line bg-surface-raised p-4 font-mono text-xs text-ink leading-relaxed whitespace-pre-wrap select-all">
                    {promptText}
                  </div>
                )}
              </div>
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between border-t border-line px-6 py-4 md:px-8 bg-surface-raised/60 rounded-b-3xl">
              <span className="text-xs text-slate">
                {copied ? (
                  <span className="font-medium text-emerald-600">✓ Copied to clipboard!</span>
                ) : (
                  "Ready to paste into any LLM"
                )}
              </span>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="rounded-full border border-line bg-white px-5 py-2 text-sm text-slate hover:bg-surface-raised hover:text-ink transition-colors"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="inline-flex items-center gap-2 rounded-full bg-sky px-6 py-2 text-sm font-semibold text-white shadow-sm hover:opacity-95 transition-all"
                >
                  <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m2 4H10m0 0l3-3m-3 3l3 3"
                    />
                  </svg>
                  <span>{copied ? "✓ Copied!" : "Copy Prompt"}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
