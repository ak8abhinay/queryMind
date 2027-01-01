import type { CreateContentInput } from "../../types";
import { useCreateContent } from "../../hooks/useCreateContent";
import { CreateContentForm } from "./CreateContentForm";
import { ApiError } from "../../lib/apiClient";
import { Modal } from "../ui/Modal";
import { useToast } from "../ui/Toast";

interface Props {
  open: boolean;
  onClose: () => void;
}

export function CreateContentModal({ open, onClose }: Props) {
  const createContent = useCreateContent();
  const { showToast } = useToast();

  function handleClose() {
    createContent.reset();
    onClose();
  }

  function handleSubmit(input: CreateContentInput) {
    createContent.mutate(input, {
      onSuccess: (res) => {
        if (res.deduplicated) {
          showToast("Already saved — reused existing file.", "info");
        } else if (res.sync?.status === "pending") {
          showToast("Saved, but search indexing failed. Try Sync later.", "error");
        } else if (res.extraction && !res.extraction.fetched) {
          showToast(res.extraction.note ?? "Saved bookmark (indexed title & description).", "info");
        } else if (res.extraction?.fetched) {
          showToast("Fetched URL/transcript and indexed for search.", "success");
        } else {
          showToast("Content saved and indexed for search.", "success");
        }
        handleClose();
      },
    });
  }

  const errorMessage =
    createContent.error instanceof ApiError
      ? createContent.error.message
      : createContent.error
        ? "Failed to save content."
        : undefined;

  return (
    <Modal open={open} onClose={handleClose} title="New content">
      <CreateContentForm
        onSubmit={handleSubmit}
        isPending={createContent.isPending}
        error={errorMessage}
      />
    </Modal>
  );
}
