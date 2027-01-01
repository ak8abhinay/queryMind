import type { Source } from "../../types";
import { SourceChip } from "./SourceChip";

interface Props {
  sources: Source[];
  onSelectSource?: (contentId: string) => void;
}

export function SourceList({ sources, onSelectSource }: Props) {
  if (sources.length === 0) return null;

  return (
    <div className="flex flex-wrap gap-1.5 mt-2.5 pt-2 border-t border-gray-100">
      {sources.map((s) => (
        <SourceChip key={s.contentId} source={s} onSelect={onSelectSource} />
      ))}
    </div>
  );
}
