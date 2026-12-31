export const CONTENT_TYPES = ["note", "link", "tweet", "youtube", "document", "code"] as const;
export type ContentType = (typeof CONTENT_TYPES)[number];

export interface Content {
  _id: string;
  type: ContentType;
  title: string;
  description?: string;
  link?: string;
  rawText?: string;
  fileName?: string;
  mimeType?: string;
  tags: string[];
  userId: string | { _id: string; username: string };
  createdAt: string;
  updatedAt: string;
}

export interface User {
  username: string;
}

export interface Source {
  contentId: string;
  title: string;
  link?: string;
  type: ContentType;
}

export interface AskResponse {
  sessionId?: string;
  answer: string;
  sources: Source[];
}

export interface ChatMessageRecord {
  role: "user" | "assistant";
  text: string;
  sources?: Source[];
  createdAt?: string;
}

export interface ChatSummary {
  _id: string;
  title: string;
  updatedAt: string;
  messageCount: number;
}

export interface ChatSessionDetail {
  _id: string;
  title: string;
  messages: ChatMessageRecord[];
  updatedAt: string;
}

export interface SyncStatus {
  status: "synced" | "pending";
  chunksCreated: number;
  error?: string;
}

export interface SyncResult {
  synced: number;
  chunksCreated: number;
  metadataBackfilled?: number;
  cleanedOrphans?: number;
  failed: { contentId: string; error: string }[];
}

export interface SharedBrain {
  username: string;
  content: Content[];
}

export interface ShareResponse {
  hash: string;
}

export interface ShareStatusResponse {
  shared: boolean;
  hash: string | null;
}

export interface CreateContentInput {
  type: ContentType;
  title: string;
  description?: string;
  link?: string;
  text?: string;
  tags?: string[];
  file?: File;
}

export interface CreateContentResponse {
  content: Content;
  deduplicated?: boolean;
  sync?: SyncStatus;
  extraction?: {
    fetched: boolean;
    note?: string;
  };
}

export interface UpdateContentInput {
  title?: string;
  description?: string;
  link?: string;
  text?: string;
  tags?: string[];
}
