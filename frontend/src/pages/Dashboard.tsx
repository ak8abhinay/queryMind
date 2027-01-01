import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Plus, RefreshCw, Search, X } from "lucide-react";
import { useContent } from "../hooks/useContent";
import { useDeleteContent } from "../hooks/useDeleteContent";
import { useSync } from "../hooks/useSync";
import { ContentList } from "../components/content/ContentList";
import { ContentTypeFilter } from "../components/content/ContentTypeFilter";
import { CreateContentModal } from "../components/content/CreateContentModal";
import { ContentDetailModal } from "../components/content/ContentDetailModal";
import { ShareToggle } from "../components/share/ShareToggle";
import { Button } from "../components/ui/Button";
import { ConfirmDialog } from "../components/ui/ConfirmDialog";
import { Spinner } from "../components/ui/Spinner";
import { useToast } from "../components/ui/Toast";
import type { Content, ContentType } from "../types";

export function Dashboard() {
  const { data, isLoading } = useContent();
  const deleteContent = useDeleteContent();
  const sync = useSync();
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [filter, setFilter] = useState<ContentType | "all">("all");
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<Content | null>(null);

  const selectedId = searchParams.get("item");
  const allContent = data?.content ?? [];

  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of allContent) {
      for (const tag of item.tags) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([tag]) => tag);
  }, [allContent]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allContent.filter((c) => {
      if (filter !== "all" && c.type !== filter) return false;
      if (tagFilter && !c.tags.includes(tagFilter)) return false;
      if (!q) return true;
      return (
        c.title.toLowerCase().includes(q) ||
        (c.description?.toLowerCase().includes(q) ?? false) ||
        (c.fileName?.toLowerCase().includes(q) ?? false) ||
        (c.link?.toLowerCase().includes(q) ?? false) ||
        c.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [allContent, filter, tagFilter, search]);

  function openItem(id: string) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set("item", id);
      return next;
    });
  }

  function closeItem() {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete("item");
      return next;
    });
  }

  function handleSync() {
    sync.mutate(undefined, {
      onSuccess: (res) => {
        if (res.failed.length > 0) {
          showToast(
            `Synced ${res.synced} items (${res.chunksCreated} chunks), ${res.failed.length} failed.`,
            "error"
          );
        } else if (res.synced > 0) {
          showToast(`Indexed ${res.synced} items (${res.chunksCreated} chunks).`, "success");
        } else {
          showToast("All content is already synced for search.", "info");
        }
      },
      onError: () => showToast("Failed to sync content for search.", "error"),
    });
  }

  function confirmDelete() {
    if (!pendingDelete) return;
    const targetId = pendingDelete._id;
    deleteContent.mutate(targetId, {
      onSuccess: () => {
        showToast("Content deleted.", "info");
        if (selectedId === targetId) closeItem();
        setPendingDelete(null);
      },
      onError: () => showToast("Failed to delete content.", "error"),
    });
  }

  const hasFilters = filter !== "all" || tagFilter !== null || search.trim().length > 0;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Your content</h1>
          <p className="text-sm text-(--color-text-muted) mt-1">
            {hasFilters
              ? `${filtered.length} of ${allContent.length} ${allContent.length === 1 ? "item" : "items"}`
              : `${allContent.length} ${allContent.length === 1 ? "item" : "items"} saved`}
          </p>
        </div>
        <div className="flex items-center flex-wrap gap-2.5">
          <ShareToggle />
          <Button variant="secondary" onClick={handleSync} disabled={sync.isPending}>
            <span className="flex items-center gap-1.5">
              <RefreshCw size={14} className={sync.isPending ? "animate-spin" : ""} />
              {sync.isPending ? "Syncing…" : "Sync for search"}
            </span>
          </Button>
          <Button onClick={() => setModalOpen(true)}>
            <span className="flex items-center gap-1.5">
              <Plus size={16} />
              Add content
            </span>
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <ContentTypeFilter value={filter} onChange={setFilter} />
          <div className="relative w-full sm:w-64">
            <Search
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-(--color-text-muted) pointer-events-none"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search titles, tags, files…"
              aria-label="Search saved content"
              className="w-full pl-8 pr-8 py-1.5 rounded-full border border-(--color-border) bg-white text-xs focus:outline-none focus:ring-2 focus:ring-(--color-accent)/30 focus:border-(--color-accent)"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-(--color-text-muted) hover:text-(--color-text)"
                aria-label="Clear search"
              >
                <X size={13} />
              </button>
            )}
          </div>
        </div>

        {allTags.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-xs text-(--color-text-muted) mr-1">Tags:</span>
            {allTags.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => setTagFilter((prev) => (prev === tag ? null : tag))}
                className={`px-2.5 py-0.5 rounded-full text-xs border transition-colors ${
                  tagFilter === tag
                    ? "bg-(--color-accent)/10 text-(--color-accent) border-(--color-accent)/40 font-medium"
                    : "bg-white text-(--color-text-muted) border-(--color-border) hover:bg-gray-50"
                }`}
              >
                #{tag}
              </button>
            ))}
          </div>
        )}
      </div>

      {isLoading ? (
        <div className="flex justify-center py-16">
          <Spinner size={24} />
        </div>
      ) : (
        <ContentList
          content={filtered}
          hasFilters={hasFilters}
          onSelect={(item) => openItem(item._id)}
          onDelete={(item) => setPendingDelete(item)}
          deletingId={deleteContent.isPending ? deleteContent.variables : undefined}
        />
      )}

      <CreateContentModal open={modalOpen} onClose={() => setModalOpen(false)} />

      <ContentDetailModal
        contentId={selectedId}
        onClose={closeItem}
        onRequestDelete={(item) => setPendingDelete(item)}
      />

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Delete content?"
        description={`"${pendingDelete?.title ?? ""}" and its search chunks will be permanently removed.`}
        isPending={deleteContent.isPending}
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
}
