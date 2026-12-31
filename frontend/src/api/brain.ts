import { apiClient } from "../lib/apiClient";
import type {
  AskResponse,
  ChatSessionDetail,
  ChatSummary,
  SyncResult,
  SharedBrain,
  ShareResponse,
  ShareStatusResponse,
} from "../types";

export const brainApi = {
  sync: () => apiClient.post<SyncResult>("/brain/sync"),

  ask: (question: string, sessionId?: string) =>
    apiClient.post<AskResponse>("/brain/ask", {
      question,
      ...(sessionId ? { sessionId } : {}),
    }),

  listChats: () => apiClient.get<{ chats: ChatSummary[] }>("/brain/chats"),

  getChat: (id: string) => apiClient.get<{ chat: ChatSessionDetail }>(`/brain/chats/${id}`),

  deleteChat: (id: string) => apiClient.delete<{ message: string }>(`/brain/chats/${id}`),

  getShareStatus: () => apiClient.get<ShareStatusResponse>("/brain/share"),

  share: (share: boolean) =>
    apiClient.post<ShareResponse | { message: string }>("/brain/share", { share }),

  getShared: (hash: string) => apiClient.get<SharedBrain>(`/brain/${hash}`),
};
