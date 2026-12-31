import { useMutation, useQueryClient } from "@tanstack/react-query";
import { brainApi } from "../api/brain";

export function useAsk() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ question, sessionId }: { question: string; sessionId?: string }) =>
      brainApi.ask(question, sessionId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["brain-chats"] });
    },
  });
}
