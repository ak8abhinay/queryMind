import { ExternalLink, Eye } from "lucide-react";
import type { Source } from "../../types";
import { Badge } from "../ui/Badge";

interface Props {
  source: Source;
  onSelect?: (contentId: string) => void;
}

export function SourceChip({ source, onSelect }: Props) {
  const inner = (
    <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-(--color-border) bg-white text-xs hover:border-(--color-accent)/50 transition-colors">
      <Badge type={source.type} />
      <span className="text-(--color-text) truncate max-w-37.5">{source.title}</span>
      {source.link ? (
        <ExternalLink size={11} className="text-(--color-text-muted) shrink-0" />
      ) : (
        onSelect && <Eye size={11} className="text-(--color-text-muted) shrink-0" />
      )}
    </div>
  );

  if (source.link) {
    return (
      <a href={source.link} target="_blank" rel="noreferrer" className="hover:opacity-90">
        {inner}
      </a>
    );
  }

  if (onSelect) {
    return (
      <button type="button" onClick={() => onSelect(source.contentId)} className="text-left">
        {inner}
      </button>
    );
  }

  return inner;
}
