import { Fragment, type ReactNode } from "react";

function renderInline(text: string): ReactNode[] {
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`|\[(?:Source\s*)?\d+(?:\s*,\s*(?:Source\s*)?\d+)*\]|https?:\/\/[^\s)]+)/g;
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(
        <strong key={key++} className="font-semibold">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code
          key={key++}
          className="px-1 py-0.5 rounded bg-gray-100 text-[12px] font-mono text-(--color-text)"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith("[")) {
      nodes.push(
        <span
          key={key++}
          className="inline-flex items-center px-1.5 py-0.2 rounded bg-(--color-accent)/10 text-(--color-accent) text-[11px] font-medium mx-0.5 align-baseline"
        >
          {token}
        </span>
      );
    } else if (token.startsWith("http")) {
      nodes.push(
        <a
          key={key++}
          href={token}
          target="_blank"
          rel="noreferrer"
          className="text-(--color-accent) underline break-all"
        >
          {token}
        </a>
      );
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

export function MarkdownText({ text }: { text: string }) {
  const segments = text.split(/(```[\s\S]*?```)/g);

  return (
    <div className="flex flex-col gap-2 text-sm leading-relaxed">
      {segments.map((segment, segIdx) => {
        if (segment.startsWith("```") && segment.endsWith("```")) {
          const inner = segment.slice(3, -3).replace(/^[a-zA-Z0-9_-]+\n/, "");
          return (
            <pre
              key={segIdx}
              className="p-2.5 rounded-md bg-gray-900 text-gray-100 text-xs font-mono overflow-x-auto"
            >
              <code>{inner.trim()}</code>
            </pre>
          );
        }

        const blocks = segment.split(/\n{2,}/);
        return blocks.map((block, bIdx) => {
          const trimmed = block.trim();
          if (!trimmed) return null;

          const lines = trimmed.split("\n");
          const isUl = lines.every((l) => /^[-*•]\s+/.test(l.trim()));
          if (isUl) {
            return (
              <ul key={`${segIdx}-${bIdx}`} className="list-disc pl-4 space-y-1">
                {lines.map((l, li) => (
                  <li key={li}>{renderInline(l.trim().replace(/^[-*•]\s+/, ""))}</li>
                ))}
              </ul>
            );
          }

          const isOl = lines.every((l) => /^\d+\.\s+/.test(l.trim()));
          if (isOl) {
            return (
              <ol key={`${segIdx}-${bIdx}`} className="list-decimal pl-4 space-y-1">
                {lines.map((l, li) => (
                  <li key={li}>{renderInline(l.trim().replace(/^\d+\.\s+/, ""))}</li>
                ))}
              </ol>
            );
          }

          return (
            <p key={`${segIdx}-${bIdx}`} className="whitespace-pre-wrap">
              {lines.map((l, li) => (
                <Fragment key={li}>
                  {li > 0 && <br />}
                  {renderInline(l)}
                </Fragment>
              ))}
            </p>
          );
        });
      })}
    </div>
  );
}
