"use client";

import { useMemo } from "react";
import type { CvDiffEntry } from "@/lib/types";

export function PaperResumeCanvas({
  content,
  diffEntries = [],
  onChange,
}: {
  content: string;
  diffEntries?: CvDiffEntry[];
  onChange: (content: string) => void;
}) {
  const lines = useMemo(() => content.split("\n"), [content]);
  const changed = useMemo(
    () => new Set(diffEntries.flatMap((diff) => [diff.original, diff.rewritten])),
    [diffEntries]
  );

  return (
    <article className="min-h-[720px] bg-white p-8 text-ink shadow-lg shadow-ink/10 ring-1 ring-line md:p-12">
      {lines.map((line, index) => {
        const isChanged = changed.has(line.trim());
        return (
          <div
            key={`${index}-${line}`}
            contentEditable
            suppressContentEditableWarning
            role="textbox"
            aria-label={`Resume line ${index + 1}`}
            className={`min-h-[1.5rem] rounded px-1 outline-none focus:bg-sky-soft/40 ${
              isChanged ? "border-l-2 border-emerald-400 bg-emerald-50/70" : ""
            }`}
            onBlur={(event) => {
              const next = [...lines];
              next[index] = event.currentTarget.textContent || "";
              onChange(next.join("\n"));
            }}
          >
            {line || " "}
          </div>
        );
      })}
    </article>
  );
}
