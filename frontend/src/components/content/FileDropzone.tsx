import { useRef, useState, type DragEvent } from "react";
import { FileText, Upload, X } from "lucide-react";

interface Props {
  file: File | null;
  onChange: (file: File | null) => void;
  accept?: string;
  hint?: string;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function FileDropzone({ file, onChange, accept, hint }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragging(false);
    const dropped = e.dataTransfer.files[0];
    if (dropped) onChange(dropped);
  }

  return (
    <div
      onClick={() => inputRef.current?.click()}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={handleDrop}
      className={`border border-dashed rounded-lg p-4 text-sm cursor-pointer transition-colors ${
        isDragging
          ? "border-(--color-accent) bg-(--color-accent)/5"
          : "border-(--color-border) hover:bg-gray-50"
      }`}
    >
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        className="hidden"
        onChange={(e) => onChange(e.target.files?.[0] ?? null)}
      />
      {file ? (
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <FileText size={16} className="text-(--color-accent) shrink-0" />
            <div className="min-w-0">
              <p className="text-sm font-medium text-(--color-text) truncate">{file.name}</p>
              <p className="text-xs text-(--color-text-muted)">{formatFileSize(file.size)}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onChange(null);
              if (inputRef.current) inputRef.current.value = "";
            }}
            className="p-1 rounded hover:bg-gray-200/70 text-(--color-text-muted) hover:text-(--color-text)"
            aria-label="Remove file"
          >
            <X size={14} />
          </button>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-1 text-center py-1">
          <Upload size={18} className="text-(--color-text-muted)" />
          <span className="text-(--color-text-muted)">
            Drag a file here, or <span className="text-(--color-accent) font-medium">browse</span>
          </span>
          {hint && <span className="text-xs text-(--color-text-muted)">{hint}</span>}
        </div>
      )}
    </div>
  );
}
