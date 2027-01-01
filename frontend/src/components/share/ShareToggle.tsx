import { useState } from "react";
import { Share2, Copy, Check, X } from "lucide-react";
import { useShareBrain, useShareStatus } from "../../hooks/useShareBrain";
import { Button } from "../ui/Button";
import { useToast } from "../ui/Toast";

export function ShareToggle() {
  const { data: status } = useShareStatus();
  const shareMutation = useShareBrain();
  const { showToast } = useToast();
  const [copied, setCopied] = useState(false);

  const hash = status?.shared ? status.hash : null;
  const shareUrl = hash ? `${window.location.origin}/share/${hash}` : null;

  function handleShare() {
    shareMutation.mutate(true, {
      onSuccess: () => showToast("Share link ready.", "success"),
      onError: () => showToast("Could not create share link.", "error"),
    });
  }

  function handleUnshare() {
    shareMutation.mutate(false, {
      onSuccess: () => showToast("Share link disabled.", "info"),
      onError: () => showToast("Could not remove share link.", "error"),
    });
  }

  function handleCopy() {
    if (!shareUrl) return;
    navigator.clipboard.writeText(shareUrl);
    setCopied(true);
    showToast("Share link copied to clipboard.", "success");
    window.setTimeout(() => setCopied(false), 1800);
  }

  if (hash && shareUrl) {
    return (
      <div className="flex items-center gap-1.5">
        <input
          readOnly
          value={shareUrl}
          aria-label="Share URL"
          className="text-xs px-2.5 py-2 border border-(--color-border) rounded-md bg-gray-50 w-44 sm:w-56"
          onFocus={(e) => e.target.select()}
        />
        <Button variant="secondary" onClick={handleCopy} title="Copy link" aria-label="Copy share link">
          {copied ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
        </Button>
        <Button
          variant="danger"
          onClick={handleUnshare}
          disabled={shareMutation.isPending}
          title="Stop sharing"
          aria-label="Disable share link"
        >
          <X size={14} />
        </Button>
      </div>
    );
  }

  return (
    <Button variant="secondary" onClick={handleShare} disabled={shareMutation.isPending}>
      <span className="flex items-center gap-1.5">
        <Share2 size={14} />
        {shareMutation.isPending ? "Sharing…" : "Share my brain"}
      </span>
    </Button>
  );
}
