import { ExternalLink, FileText } from "lucide-react";
import type { Content } from "../../types";
import { Badge } from "../ui/Badge";
import { EmptyState } from "../ui/EmptyState";

export function SharedContentList({ content }: { content: Content[] }) {
  if (content.length === 0) {
    return <EmptyState title="This brain has no saved content yet." />;
  }

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
      {content.map((item) => (
        <div
          key={item._id}
          className="bg-white border border-(--color-border) rounded-xl p-5 flex flex-col gap-2.5"
        >
          <Badge type={item.type} />
          <h3 className="text-base font-semibold text-(--color-text) leading-snug">{item.title}</h3>
          {item.description && (
            <p className="text-sm text-(--color-text-muted) line-clamp-3">{item.description}</p>
          )}
          {item.link && (
            <a
              href={item.link}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs text-(--color-accent) hover:underline truncate"
            >
              <ExternalLink size={12} className="shrink-0" />
              <span className="truncate">{item.link}</span>
            </a>
          )}
          {item.fileName && (
            <span className="inline-flex items-center gap-1 text-xs text-(--color-text-muted)">
              <FileText size={12} />
              {item.fileName}
            </span>
          )}
          {item.tags.length > 0 && (
            <div className="flex gap-1 flex-wrap mt-auto pt-1">
              {item.tags.map((tag) => (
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
            {new Date(item.createdAt).toLocaleDateString()}
          </span>
        </div>
      ))}
    </div>
  );
}
