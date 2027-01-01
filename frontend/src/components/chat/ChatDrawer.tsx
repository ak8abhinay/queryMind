import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, History, MessageSquare, Plus, Trash2, X } from "lucide-react";
import { brainApi } from "../../api/brain";
import { useAsk } from "../../hooks/useAsk";
import { ChatInput } from "./ChatInput";
import { ChatMessage } from "./ChatMessage";
import { Spinner } from "../ui/Spinner";
import type { ChatMessageRecord } from "../../types";

interface Props {
  open: boolean;
  onClose: () => void;
}

const STARTER_PROMPTS = [
  "Summarize my saved notes",
  "What key points are in my uploaded files?",
];

export function ChatDrawer({ open, onClose }: Props) {
  const [sessionId, setSessionId] = useState<string | undefined>(undefined);
  const [messages, setMessages] = useState<ChatMessageRecord[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const ask = useAsk();
  const bottomRef = useRef<HTMLDivElement>(null);

  const chatsQuery = useQuery({
    queryKey: ["brain-chats"],
    queryFn: brainApi.listChats,
    enabled: open,
  });

  useEffect(() => {
    if (open) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [open, messages, ask.isPending]);

  async function loadSession(id: string) {
    try {
      const res = await brainApi.getChat(id);
      setSessionId(res.chat._id);
      setMessages(res.chat.messages);
      setShowHistory(false);
    } catch {
      // Ignore if deleted
    }
  }

  async function handleDeleteSession(id: string) {
    await brainApi.deleteChat(id).catch(() => {});
    if (sessionId === id) {
      setSessionId(undefined);
      setMessages([]);
    }
    queryClient.invalidateQueries({ queryKey: ["brain-chats"] });
  }

  function startNewChat() {
    setSessionId(undefined);
    setMessages([]);
    setShowHistory(false);
  }

  function handleAsk(question: string) {
    setShowHistory(false);
    setMessages((prev) => [...prev, { role: "user", text: question }]);
    ask.mutate(
      { question, sessionId },
      {
        onSuccess: (res) => {
          if (res.sessionId) setSessionId(res.sessionId);
          setMessages((prev) => [
            ...prev,
            { role: "assistant", text: res.answer, sources: res.sources },
          ]);
        },
        onError: () => {
          setMessages((prev) => [
            ...prev,
            { role: "assistant", text: "Something went wrong answering that. Try again." },
          ]);
        },
      }
    );
  }

  function handleSelectSource(contentId: string) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set("item", contentId);
      return next;
    });
  }

  if (!open) return null;

  const chats = chatsQuery.data?.chats ?? [];

  return (
    <div className="fixed inset-x-3 bottom-24 sm:inset-x-auto sm:right-6 sm:w-[420px] h-[min(560px,calc(100vh-8rem))] bg-gray-50 border border-(--color-border) rounded-xl shadow-2xl flex flex-col z-40 overflow-hidden">
      <div className="px-4 py-3 bg-white border-b border-(--color-border) flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-emerald-500" />
          <span className="text-sm font-semibold">Ask QueryMind</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded text-xs transition-colors ${
              showHistory
                ? "bg-(--color-accent)/10 text-(--color-accent)"
                : "text-(--color-text-muted) hover:text-(--color-text) hover:bg-gray-100"
            }`}
            title="Chat history"
          >
            <History size={12} />
            History
          </button>
          <button
            type="button"
            onClick={startNewChat}
            disabled={ask.isPending}
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs text-(--color-text-muted) hover:text-(--color-text) hover:bg-gray-100 disabled:opacity-50"
            title="New chat"
          >
            <Plus size={12} />
            New
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded text-(--color-text-muted) hover:text-(--color-text) hover:bg-gray-100"
            aria-label="Close chat"
          >
            <X size={15} />
          </button>
        </div>
      </div>

      {showHistory ? (
        <div className="flex-1 overflow-y-auto p-3 flex flex-col gap-2 bg-white">
          <p className="text-xs font-medium text-(--color-text-muted) px-1">Recent conversations</p>
          {chatsQuery.isLoading ? (
            <div className="flex justify-center py-8">
              <Spinner size={18} />
            </div>
          ) : chats.length === 0 ? (
            <p className="text-xs text-(--color-text-muted) text-center py-8">
              No saved conversations yet.
            </p>
          ) : (
            chats.map((c) => (
              <div
                key={c._id}
                className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs transition-colors ${
                  c._id === sessionId
                    ? "border-(--color-accent)/50 bg-(--color-accent)/5"
                    : "border-(--color-border) hover:bg-gray-50"
                }`}
              >
                <button
                  type="button"
                  onClick={() => loadSession(c._id)}
                  className="flex-1 text-left min-w-0"
                >
                  <p className="font-medium text-(--color-text) truncate">{c.title}</p>
                  <p className="text-[11px] text-(--color-text-muted)">
                    {c.messageCount} messages · {new Date(c.updatedAt).toLocaleDateString()}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteSession(c._id)}
                  className="p-1 rounded text-(--color-text-muted) hover:text-(--color-danger)"
                  aria-label="Delete conversation"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))
          )}
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto flex flex-col gap-3 p-3.5">
          {messages.length === 0 && (
            <div className="flex flex-col items-center justify-center my-auto gap-3 px-4">
              <div className="w-10 h-10 rounded-full bg-white border border-(--color-border) flex items-center justify-center text-(--color-accent) shadow-2xs">
                <MessageSquare size={18} />
              </div>
              <div className="text-center">
                <p className="text-sm font-medium text-(--color-text)">Query your Second Brain</p>
                <p className="text-xs text-(--color-text-muted) mt-1">
                  Supports follow-up questions &amp; citations from your saved notes, files, and links.
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-1.5 mt-1">
                {STARTER_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => handleAsk(prompt)}
                    className="text-xs px-2.5 py-1.5 rounded-full bg-white border border-(--color-border) text-(--color-text-muted) hover:text-(--color-text) hover:border-(--color-accent)/40 transition-colors"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m, i) => (
            <ChatMessage
              key={i}
              role={m.role}
              text={m.text}
              sources={m.sources}
              onSelectSource={handleSelectSource}
            />
          ))}

          {ask.isPending && (
            <div className="flex items-end gap-2 justify-start">
              <div className="w-6 h-6 rounded-full bg-gray-100 flex items-center justify-center shrink-0 mb-0.5">
                <Bot size={13} className="text-(--color-text-muted)" />
              </div>
              <div className="rounded-xl px-3.5 py-2.5 bg-white border border-(--color-border) text-xs text-(--color-text-muted) flex items-center gap-2 shadow-2xs">
                <Spinner size={13} />
                <span>Searching your brain…</span>
              </div>
            </div>
          )}

          <div ref={bottomRef} />
        </div>
      )}

      <div className="p-3 bg-white border-t border-(--color-border) shrink-0">
        <ChatInput onSubmit={handleAsk} isPending={ask.isPending} />
      </div>
    </div>
  );
}
