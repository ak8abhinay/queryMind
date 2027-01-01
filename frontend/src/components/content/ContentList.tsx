import type { Content } from "../../types";
import { ContentCard } from "./ContentCard";
import { EmptyState } from "../ui/EmptyState";

interface Props {
  content: Content[];
  hasFilters?: boolean;
  onSelect: (content: Content) => void;
  onDelete: (content: Content) => void;
  deletingId?: string;
}

export function ContentList({ content, hasFilters, onSelect, onDelete, deletingId }: Props) {
  if (content.length === 0) {
    return (
      <EmptyState
        title={hasFilters ? "No matching content" : "No content yet"}
        description={
          hasFilters
            ? "Try clearing your search or changing the active filters."
            : "Save a note, link, or file to start building your knowledge base."
        }
      />
    );
  }

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
      {content.map((item) => (
        <ContentCard
          key={item._id}
          content={item}
          onSelect={onSelect}
          onDelete={onDelete}
          isDeleting={deletingId === item._id}
        />
      ))}
    </div>
  );
}
