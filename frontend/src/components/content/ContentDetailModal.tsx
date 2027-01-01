import { useEffect, useState, type FormEvent } from "react";
import { Check, Copy, Download, ExternalLink, Pencil, Trash2 } from "lucide-react";
import { useContentDetail } from "../../hooks/useContentDetail";
import { useUpdateContent } from "../../hooks/useUpdateContent";
import { ApiError, fileUrl } from "../../lib/apiClient";
import type { Content } from "../../types";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Input } from "../ui/Input";
import { Modal } from "../ui/Modal";
import { Spinner } from "../ui/Spinner";
import { TextArea } from "../ui/TextArea";
import { useToast } from "../ui/Toast";

interface Props {
  contentId: string | null;
  onClose: () => void;
  onRequestDelete: (content: Content) => void;
}

export function ContentDetailModal({ contentId, onClose, onRequestDelete }: Props) {
  const { data, isLoading, isError } = useContentDetail(contentId);
  const updateContent = useUpdateContent();
  const { showToast } = useToast();

  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [link, setLink] = useState("");
  const [text, setText] = useState("");
  const [tags, setTags] = useState("");

  const item = data?.content;

  useEffect(() => {
    setEditing(false);
    setCopied(false);
    updateContent.reset();
  }, [contentId]);

  useEffect(() => {
    if (!item) return;
    setTitle(item.title);
    setDescription(item.description ?? "");
    setLink(item.link ?? "");
    setText(item.rawText ?? "");
    setTags(item.tags.join(", "));
  }, [item]);

  function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!item) return;
    const isLinkType = ["link", "tweet", "youtube"].includes(item.type);

    updateContent.mutate(
      {
        id: item._id,
        input: {
          title: title.trim(),
          description: description.trim(),
          ...(isLinkType ? { link: link.trim() } : {}),
          ...(item.type === "note" ? { text } : {}),
          tags: tags
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean),
        },
      },
      {
        onSuccess: (res) => {
          setEditing(false);
          if (res.sync?.status === "pending") {
            showToast("Updated, but re-indexing failed. Try Sync later.", "error");
          } else {
            showToast("Content updated and re-indexed.", "success");
          }
        },
      }
    );
  }

  function handleCopyText() {
    if (!item?.rawText) return;
    navigator.clipboard.writeText(item.rawText);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }

  const errorMessage =
    updateContent.error instanceof ApiError
      ? updateContent.error.message
      : updateContent.error
        ? "Failed to update content."
        : undefined;

  const hasFile = item && (item.type === "document" || item.type === "code");
  const isLinkType = item && ["link", "tweet", "youtube"].includes(item.type);

  return (
    <Modal
      open={Boolean(contentId)}
      onClose={onClose}
      title={editing ? "Edit content" : item?.title ?? "Content details"}
      headerExtra={item && !editing ? <Badge type={item.type} /> : undefined}
      maxWidthClass="max-w-2xl"
    >
      {isLoading ? (
        <div className="flex justify-center py-12">
          <Spinner size={24} />
        </div>
      ) : isError || !item ? (
        <p className="text-sm text-(--color-danger) py-4">
          Could not load this content item. It may have been deleted.
        </p>
      ) : editing ? (
        <form onSubmit={handleSave} className="flex flex-col gap-4">
          <Input id="edit-title" label="Title" value={title} onChange={(e) => setTitle(e.target.value)} required />
          <TextArea
            id="edit-description"
            label="Description (optional)"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={2}
          />
          {isLinkType && (
            <Input
              id="edit-link"
              label="Link"
              type="url"
              value={link}
              onChange={(e) => setLink(e.target.value)}
              required
            />
          )}
          {item.type === "note" && (
            <TextArea
              id="edit-text"
              label="Content"
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={8}
              required
            />
          )}
          <Input
            id="edit-tags"
            label="Tags (comma-separated, optional)"
            value={tags}
            onChange={(e) => setTags(e.target.value)}
            placeholder="ai, notes, work"
          />
          {errorMessage && <p className="text-sm text-(--color-danger)">{errorMessage}</p>}
          <div className="flex items-center justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setEditing(false);
                updateContent.reset();
              }}
              disabled={updateContent.isPending}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={updateContent.isPending}>
              {updateContent.isPending ? "Saving…" : "Save changes"}
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex items-center justify-between flex-wrap gap-2 text-xs text-(--color-text-muted)">
            <span>
              Saved {new Date(item.createdAt).toLocaleString()}
              {item.updatedAt !== item.createdAt &&
                ` · Updated ${new Date(item.updatedAt).toLocaleString()}`}
            </span>
            <div className="flex items-center gap-2">
              <Button variant="secondary" className="px-2.5! py-1! text-xs!" onClick={() => setEditing(true)}>
                <span className="flex items-center gap-1">
                  <Pencil size={12} />
                  Edit
                </span>
              </Button>
              <Button
                variant="danger"
                className="px-2.5! py-1! text-xs!"
                onClick={() => onRequestDelete(item)}
              >
                <span className="flex items-center gap-1">
                  <Trash2 size={12} />
                  Delete
                </span>
              </Button>
            </div>
          </div>

          {item.description && (
            <p className="text-sm text-(--color-text-muted) leading-relaxed">{item.description}</p>
          )}

          {item.link && (
            <a
              href={item.link}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-sm text-(--color-accent) hover:underline break-all w-fit"
            >
              <ExternalLink size={14} className="shrink-0" />
              {item.link}
            </a>
          )}

          {hasFile && item.fileName && (
            <a
              href={fileUrl(item._id)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-(--color-border) bg-gray-50 text-xs font-medium text-(--color-text) hover:bg-gray-100 w-fit"
            >
              <Download size={13} />
              Download {item.fileName}
            </a>
          )}

          {item.tags.length > 0 && (
            <div className="flex gap-1.5 flex-wrap">
              {item.tags.map((tag) => (
                <span
                  key={tag}
                  className="text-xs px-2.5 py-0.5 rounded-full bg-gray-100 text-(--color-text-muted)"
                >
                  #{tag}
                </span>
              ))}
            </div>
          )}

          {item.rawText && (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-(--color-text-muted)">
                  {item.type === "note" ? "Note content" : "Extracted text"}
                </span>
                <button
                  type="button"
                  onClick={handleCopyText}
                  className="inline-flex items-center gap-1 text-xs text-(--color-text-muted) hover:text-(--color-text)"
                >
                  {copied ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
                  {copied ? "Copied" : "Copy text"}
                </button>
              </div>
              <pre
                className={`p-3.5 rounded-lg border border-(--color-border) bg-gray-50 text-sm text-(--color-text) whitespace-pre-wrap break-words max-h-80 overflow-y-auto ${
                  item.type === "code" ? "font-mono text-xs" : "font-sans leading-relaxed"
                }`}
              >
                {item.rawText}
              </pre>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
