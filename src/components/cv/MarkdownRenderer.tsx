"use client";

import React, { useMemo } from "react";

interface MarkdownRendererProps {
  content: string;
  className?: string;
}

// Token types for block-level elements
type BlockToken =
  | { type: "h1"; text: string }
  | { type: "h2"; text: string }
  | { type: "h3"; text: string }
  | { type: "h4"; text: string }
  | { type: "hr" }
  | { type: "ul"; items: string[] }
  | { type: "ol"; items: string[] }
  | { type: "blockquote"; text: string }
  | { type: "codeblock"; lang?: string; code: string }
  | { type: "p"; text: string };

/**
 * Tokenize markdown string into structured blocks.
 */
function parseMarkdownBlocks(markdown: string): BlockToken[] {
  const lines = markdown.split(/\r?\n/);
  const blocks: BlockToken[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // Skip empty lines
    if (trimmed === "") {
      i++;
      continue;
    }

    // Code block
    if (trimmed.startsWith("```")) {
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++; // consume closing ```
      blocks.push({ type: "codeblock", lang, code: codeLines.join("\n") });
      continue;
    }

    // Horizontal Rule
    if (/^(---|___|\*\*\*)$/.test(trimmed)) {
      blocks.push({ type: "hr" });
      i++;
      continue;
    }

    // Headings
    if (trimmed.startsWith("# ")) {
      blocks.push({ type: "h1", text: trimmed.slice(2).trim() });
      i++;
      continue;
    }
    if (trimmed.startsWith("## ")) {
      blocks.push({ type: "h2", text: trimmed.slice(3).trim() });
      i++;
      continue;
    }
    if (trimmed.startsWith("### ")) {
      blocks.push({ type: "h3", text: trimmed.slice(4).trim() });
      i++;
      continue;
    }
    if (trimmed.startsWith("#### ")) {
      blocks.push({ type: "h4", text: trimmed.slice(5).trim() });
      i++;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      blocks.push({ type: "blockquote", text: quoteLines.join(" ") });
      continue;
    }

    // Unordered list (- or *)
    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*]\s+/, ""));
        i++;
      }
      blocks.push({ type: "ul", items });
      continue;
    }

    // Ordered list (1. 2. etc.)
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ""));
        i++;
      }
      blocks.push({ type: "ol", items });
      continue;
    }

    // Regular paragraph (accumulate multi-line paragraphs)
    const pLines: string[] = [trimmed];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !lines[i].trim().startsWith("#") &&
      !lines[i].trim().startsWith("```") &&
      !/^(---|___|\*\*\*)$/.test(lines[i].trim()) &&
      !lines[i].trim().startsWith(">") &&
      !/^[-*]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim())
    ) {
      pLines.push(lines[i].trim());
      i++;
    }
    blocks.push({ type: "p", text: pLines.join(" ") });
  }

  return blocks;
}

/**
 * Render inline formatting (bold, italic, links, code, spans).
 */
function renderInline(text: string): React.ReactNode[] {
  // Tokenize inline markdown patterns:
  // **bold**, *italic*, [link](url), `code`
  const elements: React.ReactNode[] = [];
  // Regex to match code, link, bold, italic
  const inlineRegex =
    /(`[^`]+`)|(\*\*[^*]+\*\*|__[^_]+__)|(\*[^*]+\*|_[^_]+_)|(\[[^\]]+\]\([^)]+\))/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = inlineRegex.exec(text)) !== null) {
    const matchIndex = match.index;
    if (matchIndex > lastIndex) {
      elements.push(text.slice(lastIndex, matchIndex));
    }

    const fullMatch = match[0];

    // Inline Code
    if (fullMatch.startsWith("`") && fullMatch.endsWith("`")) {
      elements.push(
        <code
          key={`code-${matchIndex}`}
          className="rounded bg-line/60 px-1.5 py-0.5 font-mono text-xs text-sky-deep"
        >
          {fullMatch.slice(1, -1)}
        </code>
      );
    }
    // Bold
    else if (
      (fullMatch.startsWith("**") && fullMatch.endsWith("**")) ||
      (fullMatch.startsWith("__") && fullMatch.endsWith("__"))
    ) {
      elements.push(
        <strong key={`bold-${matchIndex}`} className="font-semibold text-ink">
          {fullMatch.slice(2, -2)}
        </strong>
      );
    }
    // Italic
    else if (
      (fullMatch.startsWith("*") && fullMatch.endsWith("*")) ||
      (fullMatch.startsWith("_") && fullMatch.endsWith("_"))
    ) {
      elements.push(
        <em key={`italic-${matchIndex}`} className="italic text-slate">
          {fullMatch.slice(1, -1)}
        </em>
      );
    }
    // Link [text](url)
    else if (fullMatch.startsWith("[")) {
      const linkMatch = /\[([^\]]+)\]\(([^)]+)\)/.exec(fullMatch);
      if (linkMatch) {
        elements.push(
          <a
            key={`link-${matchIndex}`}
            href={linkMatch[2]}
            target="_blank"
            rel="noopener noreferrer"
            className="text-sky-deep underline decoration-sky/40 underline-offset-2 transition-colors hover:text-sky hover:decoration-sky"
          >
            {linkMatch[1]}
          </a>
        );
      } else {
        elements.push(fullMatch);
      }
    }

    lastIndex = matchIndex + fullMatch.length;
  }

  if (lastIndex < text.length) {
    elements.push(text.slice(lastIndex));
  }

  return elements.length > 0 ? elements : [text];
}

export function MarkdownRenderer({ content, className = "" }: MarkdownRendererProps) {
  const blocks = useMemo(() => parseMarkdownBlocks(content || ""), [content]);

  return (
    <article
      className={`resume-preview-document text-ink selection:bg-sky-soft selection:text-sky-deep ${className}`}
    >
      {blocks.map((block, idx) => {
        switch (block.type) {
          case "h1":
            return (
              <h1
                key={idx}
                className="font-display text-2xl font-bold tracking-tight text-ink md:text-3xl"
              >
                {renderInline(block.text)}
              </h1>
            );

          case "h2":
            return (
              <h2
                key={idx}
                className="mt-6 border-b border-sky-deep/20 pb-1.5 font-display text-lg font-bold tracking-wide uppercase text-sky-deep md:text-xl"
              >
                {renderInline(block.text)}
              </h2>
            );

          case "h3":
            return (
              <h3
                key={idx}
                className="mt-4 font-display text-base font-semibold text-ink md:text-lg"
              >
                {renderInline(block.text)}
              </h3>
            );

          case "h4":
            return (
              <h4 key={idx} className="mt-2 text-sm font-semibold text-slate">
                {renderInline(block.text)}
              </h4>
            );

          case "hr":
            return <hr key={idx} className="my-4 border-t border-line" />;

          case "ul":
            return (
              <ul key={idx} className="my-2 ml-5 list-outside list-disc space-y-1.5 text-sm text-slate">
                {block.items.map((item, itemIdx) => (
                  <li key={itemIdx} className="leading-relaxed">
                    {renderInline(item)}
                  </li>
                ))}
              </ul>
            );

          case "ol":
            return (
              <ol
                key={idx}
                className="my-2 ml-5 list-outside list-decimal space-y-1.5 text-sm text-slate"
              >
                {block.items.map((item, itemIdx) => (
                  <li key={itemIdx} className="leading-relaxed">
                    {renderInline(item)}
                  </li>
                ))}
              </ol>
            );

          case "blockquote":
            return (
              <blockquote
                key={idx}
                className="my-3 border-l-4 border-sky bg-sky-soft/40 px-4 py-2 italic text-slate"
              >
                {renderInline(block.text)}
              </blockquote>
            );

          case "codeblock":
            return (
              <pre
                key={idx}
                className="my-3 overflow-x-auto rounded-lg bg-ink p-4 font-mono text-xs text-white"
              >
                <code>{block.code}</code>
              </pre>
            );

          case "p":
            return (
              <p key={idx} className="my-2 text-sm leading-relaxed text-slate">
                {renderInline(block.text)}
              </p>
            );

          default:
            return null;
        }
      })}
    </article>
  );
}
