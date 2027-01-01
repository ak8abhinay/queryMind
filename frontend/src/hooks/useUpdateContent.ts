import { useMutation, useQueryClient } from "@tanstack/react-query";
import { contentApi } from "../api/content";
import type { UpdateContentInput } from "../types";

export function useUpdateContent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateContentInput }) =>
      contentApi.update(id, input),
    onSuccess: (_res, vars) => {
      queryClient.invalidateQueries({ queryKey: ["content"] });
      queryClient.invalidateQueries({ queryKey: ["content", vars.id] });
    },
  });
}
