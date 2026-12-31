import { GoogleGenAI, Type } from "@google/genai";
import { GEMINI_API_KEY, GEMINI_CHAT_MODEL } from "../config";
import { withRetry } from "../utils/retry";

const ai = new GoogleGenAI({ apiKey: GEMINI_API_KEY });

export interface ChatTurn {
  role: "user" | "assistant";
  text: string;
}

export interface GroundedAnswerResult {
  answer: string;
  citedIndices: number[];
  hasContextAnswer: boolean;
}

interface StructuredRagResponse {
  answerable: boolean;
  answer: string;
  citedSources: number[];
}

export function extractCitedIndices(answer: string, maxSourceIndex: number): number[] {
  const found = new Set<number>();
  const bracketMatches = answer.matchAll(/\[([^\]]+)\]/g);
  for (const m of bracketMatches) {
    const inner = m[1] ?? "";
    if (!/^(?:\s*(?:Source\s*)?\d+\s*)(?:,\s*(?:Source\s*)?\d+\s*)*$/i.test(inner)) {
      continue;
    }
    for (const numMatch of inner.matchAll(/\d+/g)) {
      const idx = Number(numMatch[0]);
      if (Number.isInteger(idx) && idx >= 1 && idx <= maxSourceIndex) {
        found.add(idx);
      }
    }
  }
  return [...found].sort((a, b) => a - b);
}

function parseStructuredResponse(rawText: string, maxSourceIndex: number): GroundedAnswerResult {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { answer: "No response generated.", citedIndices: [], hasContextAnswer: false };
  }

  try {
    const parsed = JSON.parse(trimmed) as Partial<StructuredRagResponse>;
    const answer =
      typeof parsed.answer === "string" && parsed.answer.trim()
        ? parsed.answer.trim()
        : "No response generated.";
    const answerable = Boolean(parsed.answerable);

    if (!answerable) {
      return { answer, citedIndices: [], hasContextAnswer: false };
    }

    const schemaCited = Array.isArray(parsed.citedSources)
      ? [...new Set(parsed.citedSources.filter((n): n is number => Number.isInteger(n) && n >= 1 && n <= maxSourceIndex))].sort((a, b) => a - b)
      : [];
    const inlineCited = extractCitedIndices(answer, maxSourceIndex);

    let citedIndices: number[];
    if (inlineCited.length > 0 && schemaCited.length > 0) {
      const schemaSet = new Set(schemaCited);
      const intersection = inlineCited.filter((i) => schemaSet.has(i));
      citedIndices = intersection.length > 0 ? intersection : inlineCited;
    } else if (inlineCited.length > 0) {
      citedIndices = inlineCited;
    } else {
      citedIndices = schemaCited;
    }

    return {
      answer,
      citedIndices,
      hasContextAnswer: citedIndices.length > 0,
    };
  } catch {
    const citedIndices = extractCitedIndices(trimmed, maxSourceIndex);
    return {
      answer: trimmed,
      citedIndices,
      hasContextAnswer: citedIndices.length > 0,
    };
  }
}

export async function rewriteFollowUpQuestion(
  question: string,
  history: ChatTurn[]
): Promise<string> {
  if (history.length === 0) return question;

  const recentHistory = history
    .slice(-6)
    .map((t) => `${t.role === "user" ? "User" : "Assistant"}: ${t.text.slice(0, 400)}`)
    .join("\n");

  try {
    const response = await withRetry(
      () =>
        ai.models.generateContent({
          model: GEMINI_CHAT_MODEL,
          contents: `Conversation:\n${recentHistory}\n\nLatest user question: ${question}`,
          config: {
            systemInstruction:
              "Rewrite the latest user question into a concise standalone search query that resolves any pronouns or references from the conversation. If the question is already standalone, return it unchanged. Output ONLY the rewritten query text.",
            temperature: 0,
          },
        }),
      { label: `rewriteQuery(${GEMINI_CHAT_MODEL})`, maxAttempts: 2 }
    );

    const rewritten = response.text?.trim();
    return rewritten && rewritten.length <= 500 ? rewritten : question;
  } catch {
    return question;
  }
}

export async function answerFromContext(
  question: string,
  context: string,
  sourceCount: number,
  history: ChatTurn[] = []
): Promise<GroundedAnswerResult> {
  const historyBlock =
    history.length > 0
      ? [
          "",
          "Recent Conversation (use ONLY to understand follow-up references like 'that', 'the second point', etc.; all factual claims MUST still come strictly from Context):",
          history
            .slice(-6)
            .map((t) => `${t.role === "user" ? "User" : "Assistant"}: ${t.text.slice(0, 600)}`)
            .join("\n"),
        ].join("\n")
      : "";

  const systemPrompt = [
    "You are QueryMind, an assistant answering questions strictly from the user's saved notes and documents provided below.",
    "",
    "Rules:",
    "- Use ONLY facts present in the provided Context excerpts. Never use outside knowledge or extrapolate beyond the text.",
    "- Set answerable=true ONLY if the Context excerpts contain sufficient facts to directly answer the question.",
    "- If the Context excerpts do not contain enough information to answer the question, set answerable=false, set citedSources=[], state plainly in answer that your saved content does not contain that information, and do not include any source citations.",
    "- When answerable=true, cite every supporting source inline in answer using [1] or [Source 1] matching the [Source N] headers, and include all those source integers in citedSources.",
    "- Never cite a source number that did not directly support a claim in your answer.",
    "- Be concise, accurate, and direct.",
    historyBlock,
    "",
    "Context:",
    context,
  ].join("\n");

  const response = await withRetry(
    () =>
      ai.models.generateContent({
        model: GEMINI_CHAT_MODEL,
        contents: question,
        config: {
          systemInstruction: systemPrompt,
          temperature: 0.2,
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              answerable: { type: Type.BOOLEAN },
              answer: { type: Type.STRING },
              citedSources: { type: Type.ARRAY, items: { type: Type.INTEGER } },
            },
            required: ["answerable", "answer", "citedSources"],
          },
        },
      }),
    { label: `chat(${GEMINI_CHAT_MODEL})`, maxAttempts: 4 }
  );

  return parseStructuredResponse(response.text ?? "", sourceCount);
}
