import { Trash2, Download, ExternalLink, Eye } from "lucide-react";
import type { Content } from "../../types";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { fileUrl } from "../../lib/apiClient";

interface Props {
  content: Content;
  onSelect: (content: Content) => void;
  onDelete: (content: Content) => void;
  isDeleting?: boolean;
}

export function ContentCard({ content, onSelect, onDelete, isDeleting }: Props) {
  const hasFile = content.type === "document" || content.type === "code";

  return (
    <div
      onClick={() => onSelect(content)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect(content);
        }
      }}
      className="bg-white border border-(--color-border) rounded-xl p-5 flex flex-col gap-2.5 transition-all hover:shadow-md hover:border-gray-300 cursor-pointer text-left focus:outline-none focus:ring-2 focus:ring-(--color-accent)/30"
    >
      <div className="flex items-start justify-between gap-2">
        <Badge type={content.type} />
        <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
          <Button
            variant="ghost"
            className="px-2! py-1!"
            onClick={() => onSelect(content)}
            title="View & edit"
            aria-label={`View ${content.title}`}
          >
            <Eye size={14} />
          </Button>
          <Button
            variant="ghost"
            className="px-2! py-1! hover:text-(--color-danger)"
            onClick={() => onDelete(content)}
            disabled={isDeleting}
            title="Delete"
            aria-label={`Delete ${content.title}`}
          >
            <Trash2 size={14} />
          </Button>
        </div>
      </div>

      <h3 className="text-base font-semibold text-(--color-text) leading-snug line-clamp-2">
        {content.title}
      </h3>

      {content.description && (
        <p className="text-sm text-(--color-text-muted) line-clamp-2">
          {content.description}
        </p>
      )}

      {content.link && (
        <a
          href={content.link}
          target="_blank"
          rel="noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="inline-flex items-center gap-1 text-xs text-(--color-accent) hover:underline truncate max-w-full"
        >
          <ExternalLink size={12} className="shrink-0" />
          <span className="truncate">{content.link}</span>
        </a>
      )}

      {hasFile && content.fileName && (
        <a
          href={fileUrl(content._id)}
          onClick={(e) => e.stopPropagation()}
          className="flex items-center gap-1 text-xs text-(--color-accent) hover:underline w-fit"
        >
          <Download size={13} />
          {content.fileName}
        </a>
      )}

      {content.tags.length > 0 && (
        <div className="flex gap-1 flex-wrap mt-auto pt-1">
          {content.tags.map((tag) => (
            <span
              key={tag}
              className="text-[11px] px-2 py-0.5 rounded-full bg-gray-100 text-(--color-text-muted)"
            >
              #{tag}
            </span>
          ))}
        </div>
      )}

      <span className="text-xs text-(--color-text-muted) mt-auto pt-1">
        {new Date(content.createdAt).toLocaleDateString()}
      </span>
    </div>
  );
}
