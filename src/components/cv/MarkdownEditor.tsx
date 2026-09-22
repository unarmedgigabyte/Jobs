"use client";

import React, { useRef, useTransition } from "react";

interface MarkdownEditorProps {
  value: string;
  onChange: (value: string) => void;
  isSaving?: boolean;
}

export function MarkdownEditor({ value, onChange, isSaving }: MarkdownEditorProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [, startTransition] = useTransition();

  // Helper to insert formatting at selection
  const insertFormatting = (prefix: string, suffix: string = "", placeholder: string = "") => {
    const textarea = textareaRef.current;
    if (!textarea) return;

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const selectedText = value.substring(start, end);
    const textToInsert = selectedText || placeholder;

    const before = value.substring(0, start);
    const after = value.substring(end);
    const newValue = `${before}${prefix}${textToInsert}${suffix}${after}`;

    onChange(newValue);

    // Reposition cursor
    setTimeout(() => {
      textarea.focus();
      const newCursorPos = start + prefix.length + textToInsert.length;
      textarea.setSelectionRange(
        start + prefix.length,
        selectedText ? newCursorPos : newCursorPos
      );
    }, 0);
  };

  // Handle Tab key
  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Tab") {
      e.preventDefault();
      insertFormatting("  ");
    }
  };

  // Calculate statistics
  const linesCount = (value.match(/\n/g) || []).length + 1;
  const wordsCount = value.trim() ? value.trim().split(/\s+/).length : 0;
  const charsCount = value.length;

  return (
    <div className="flex h-full flex-col rounded-2xl border border-line bg-white shadow-sm">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-1 border-b border-line bg-surface-raised/60 px-3 py-2">
        <div className="flex flex-wrap items-center gap-1 text-xs">
          <button
            type="button"
            onClick={() => insertFormatting("**", "**", "bold text")}
            className="rounded px-2 py-1 font-bold text-slate transition-colors hover:bg-white hover:text-ink"
            title="Bold (**text**)"
          >
            B
          </button>
          <button
            type="button"
            onClick={() => insertFormatting("*", "*", "italic text")}
            className="rounded px-2 py-1 italic text-slate transition-colors hover:bg-white hover:text-ink"
            title="Italic (*text*)"
          >
            I
          </button>
          <span className="mx-1 h-3 w-px bg-line" aria-hidden="true" />
          <button
            type="button"
            onClick={() => insertFormatting("\n# ", "\n", "Heading 1")}
            className="rounded px-2 py-1 font-semibold text-slate transition-colors hover:bg-white hover:text-ink"
            title="Heading 1 (# Title)"
          >
            H1
          </button>
          <button
            type="button"
            onClick={() => insertFormatting("\n## ", "\n", "Heading 2")}
            className="rounded px-2 py-1 font-semibold text-slate transition-colors hover:bg-white hover:text-ink"
            title="Heading 2 (## Section)"
          >
            H2
          </button>
          <button
            type="button"
            onClick={() => insertFormatting("\n### ", "\n", "Heading 3")}
            className="rounded px-2 py-1 font-semibold text-slate transition-colors hover:bg-white hover:text-ink"
            title="Heading 3 (### Subsection)"
          >
            H3
          </button>
          <span className="mx-1 h-3 w-px bg-line" aria-hidden="true" />
          <button
            type="button"
            onClick={() => insertFormatting("\n- ", "", "List item")}
            className="rounded px-2 py-1 text-slate transition-colors hover:bg-white hover:text-ink"
            title="Bullet List (- item)"
          >
            • List
          </button>
          <button
            type="button"
            onClick={() => insertFormatting("\n1. ", "", "List item")}
            className="rounded px-2 py-1 text-slate transition-colors hover:bg-white hover:text-ink"
            title="Numbered List (1. item)"
          >
            1. List
          </button>
          <button
            type="button"
            onClick={() => insertFormatting("\n---\n")}
            className="rounded px-2 py-1 text-slate transition-colors hover:bg-white hover:text-ink"
            title="Divider (---)"
          >
            — Rule
          </button>
          <button
            type="button"
            onClick={() => insertFormatting("[", "](https://example.com)", "Link Text")}
            className="rounded px-2 py-1 text-slate transition-colors hover:bg-white hover:text-ink"
            title="Link ([text](url))"
          >
            Link
          </button>
        </div>

        <div className="flex items-center gap-2 text-xs text-slate">
          {isSaving ? (
            <span className="flex items-center gap-1 text-sky-deep">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky" />
              Saving...
            </span>
          ) : (
            <span className="text-slate/70">Auto-saved</span>
          )}
        </div>
      </div>

      {/* Editor Body */}
      <div className="relative flex-1">
        <textarea
          ref={textareaRef}
          value={value}
          onChange={(e) => {
            const nextVal = e.target.value;
            startTransition(() => {
              onChange(nextVal);
            });
          }}
          onKeyDown={handleKeyDown}
          placeholder="Write or paste your resume in Markdown format..."
          className="h-full min-h-[500px] w-full resize-none border-none bg-transparent p-4 font-mono text-sm leading-relaxed text-ink focus:outline-none focus:ring-0"
          spellCheck={false}
        />
      </div>

      {/* Status Bar */}
      <div className="flex items-center justify-between border-t border-line bg-surface-raised/40 px-4 py-2 text-xs text-slate">
        <div>Markdown Editor</div>
        <div className="flex items-center gap-4">
          <span>{linesCount} lines</span>
          <span>{wordsCount} words</span>
          <span>{charsCount} characters</span>
        </div>
      </div>
    </div>
  );
}
