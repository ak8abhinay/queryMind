import { GoogleGenAI } from "@google/genai";
import {
  EMBEDDING_BATCH_SIZE,
  EMBEDDING_CONCURRENCY,
  EMBEDDING_DIMENSIONS,
  EMBEDDING_MODEL,
  GEMINI_API_KEY,
} from "../config";
import { mapWithConcurrency, withRetry } from "../utils/retry";

const ai = new GoogleGenAI({ apiKey: GEMINI_API_KEY });

export type EmbedTaskType = "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY";

export interface EmbedOptions {
  title?: string;
}

function validateAndNormalize(values: number[] | undefined): number[] {
  if (!values || values.length === 0) {
    throw new Error("Gemini returned an empty embedding");
  }
  if (values.length !== EMBEDDING_DIMENSIONS) {
    throw new Error(
      `Embedding dimension mismatch: expected ${EMBEDDING_DIMENSIONS}, got ${values.length}`
    );
  }

  let sumSq = 0;
  for (const v of values) {
    if (!Number.isFinite(v)) {
      throw new Error("Gemini returned non-finite embedding value");
    }
    sumSq += v * v;
  }

  const norm = Math.sqrt(sumSq);
  if (norm === 0 || !Number.isFinite(norm)) {
    throw new Error("Gemini returned zero-norm embedding vector");
  }

  return values.map((v) => v / norm);
}

function buildConfig(taskType: EmbedTaskType, title?: string) {
  const cleanTitle = title?.trim();
  return {
    taskType,
    outputDimensionality: EMBEDDING_DIMENSIONS,
    ...(taskType === "RETRIEVAL_DOCUMENT" && cleanTitle ? { title: cleanTitle } : {}),
  };
}

export async function embedText(
  text: string,
  taskType: EmbedTaskType,
  options?: EmbedOptions
): Promise<number[]> {
  const cleaned = text.trim();
  if (!cleaned) {
    throw new Error("Cannot generate embedding for empty text");
  }

  const response = await withRetry(
    () =>
      ai.models.embedContent({
        model: EMBEDDING_MODEL,
        contents: cleaned,
        config: buildConfig(taskType, options?.title),
      }),
    { label: `embedText(${taskType})` }
  );

  return validateAndNormalize(response.embeddings?.[0]?.values);
}

async function embedBatch(
  batch: string[],
  taskType: EmbedTaskType,
  options?: EmbedOptions
): Promise<number[][]> {
  const response = await withRetry(
    () =>
      ai.models.embedContent({
        model: EMBEDDING_MODEL,
        contents: batch,
        config: buildConfig(taskType, options?.title),
      }),
    { label: `embedBatch(${taskType}, size=${batch.length})` }
  );

  const embeddings = response.embeddings;
  if (!embeddings || embeddings.length !== batch.length) {
    throw new Error(
      `Batch embedding count mismatch: sent ${batch.length}, received ${embeddings?.length ?? 0}`
    );
  }

  return embeddings.map((e) => validateAndNormalize(e.values));
}

export async function embedTexts(
  texts: string[],
  taskType: EmbedTaskType,
  options?: EmbedOptions
): Promise<number[][]> {
  if (texts.length === 0) return [];

  const cleanedTexts = texts.map((t) => t.trim());
  for (let i = 0; i < cleanedTexts.length; i++) {
    if (!cleanedTexts[i]) {
      throw new Error(`Cannot embed empty text at chunk index ${i}`);
    }
  }

  const batches: string[][] = [];
  for (let i = 0; i < cleanedTexts.length; i += EMBEDDING_BATCH_SIZE) {
    batches.push(cleanedTexts.slice(i, i + EMBEDDING_BATCH_SIZE));
  }

  const batchResults = await mapWithConcurrency(
    batches,
    EMBEDDING_CONCURRENCY,
    async (batch, batchIdx) => {
      try {
        return await embedBatch(batch, taskType, options);
      } catch (err) {
        if (batch.length === 1) throw err;
        console.warn(
          `[embedding] Batch ${batchIdx} (size=${batch.length}) failed; falling back to per-item embedding:`,
          err instanceof Error ? err.message : err
        );
        return mapWithConcurrency(batch, EMBEDDING_CONCURRENCY, (item) =>
          embedText(item, taskType, options)
        );
      }
    }
  );

  return batchResults.flat();
}
