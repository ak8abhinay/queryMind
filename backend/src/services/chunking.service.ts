import { getEncoding } from "js-tiktoken";
import { CHUNK_OVERLAP_TOKENS, CHUNK_SIZE_TOKENS } from "../config";

const encoder = getEncoding("cl100k_base");
const MAX_EMBEDDING_INPUT_TOKENS = 1800; // safe margin under gemini-embedding-001's 2048 token limit

export interface ChunkMetadata {
  title?: string;
  type?: string;
  tags?: string[];
}

export interface ChunkPiece {
  text: string;
  tokenCount: number;
}

export function countTokens(text: string): number {
  if (!text) return 0;
  return encoder.encode(text).length;
}

function normalizeText(raw: string): string {
  return raw
    .replace(/\u0000/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function buildMetadataHeader(metadata?: ChunkMetadata): string {
  if (!metadata) return "";
  const parts: string[] = [];
  if (metadata.title?.trim()) parts.push(`Title: ${metadata.title.trim()}`);
  if (metadata.type?.trim()) parts.push(`Type: ${metadata.type.trim()}`);
  if (metadata.tags && metadata.tags.length > 0) {
    const cleanTags = metadata.tags.map((t) => t.trim()).filter(Boolean);
    if (cleanTags.length > 0) parts.push(`Tags: ${cleanTags.join(", ")}`);
  }
  if (parts.length === 0) return "";
  return `[${parts.join(" | ")}]\n`;
}

function sliceByTokens(text: string, maxTokens: number, overlapTokens: number): string[] {
  const tokens = encoder.encode(text);
  if (tokens.length <= maxTokens) return [text];

  const slices: string[] = [];
  let start = 0;
  const safeOverlap = Math.min(overlapTokens, Math.max(0, maxTokens - 1));

  while (start < tokens.length) {
    const end = Math.min(start + maxTokens, tokens.length);
    const decoded = encoder.decode(tokens.slice(start, end)).trim();
    if (decoded) slices.push(decoded);
    if (end === tokens.length) break;
    start = end - safeOverlap;
  }
  return slices;
}

/**
 * Recursively splits text along natural boundaries (paragraphs -> lines -> sentences -> token windows)
 * so each atomic segment fits within `maxTokens`.
 */
function splitToAtomicUnits(text: string, maxTokens: number, overlapTokens: number): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (countTokens(trimmed) <= maxTokens) return [trimmed];

  const separators = [/\n{2,}/, /\n+/, /(?<=[.!?])\s+/];

  function splitWith(segment: string, sepIndex: number): string[] {
    const clean = segment.trim();
    if (!clean) return [];
    if (countTokens(clean) <= maxTokens) return [clean];

    const sep = separators[sepIndex];
    if (!sep) {
      return sliceByTokens(clean, maxTokens, overlapTokens);
    }

    const parts = clean.split(sep).map((p) => p.trim()).filter(Boolean);
    if (parts.length <= 1) {
      return splitWith(clean, sepIndex + 1);
    }

    const out: string[] = [];
    for (const part of parts) {
      if (countTokens(part) <= maxTokens) {
        out.push(part);
      } else {
        out.push(...splitWith(part, sepIndex + 1));
      }
    }
    return out;
  }

  return splitWith(trimmed, 0);
}

export function chunkDocument(rawText: string, metadata?: ChunkMetadata): ChunkPiece[] {
  const normalized = normalizeText(rawText);
  if (!normalized) return [];

  const header = buildMetadataHeader(metadata);
  const headerTokens = countTokens(header);
  const effectiveBudget = Math.max(
    100,
    Math.min(CHUNK_SIZE_TOKENS, MAX_EMBEDDING_INPUT_TOKENS - headerTokens)
  );
  const effectiveOverlap = Math.min(CHUNK_OVERLAP_TOKENS, Math.floor(effectiveBudget / 2));

  const units = splitToAtomicUnits(normalized, effectiveBudget, effectiveOverlap);
  if (units.length === 0) return [];

  const rawChunks: string[] = [];
  let currentUnits: string[] = [];
  let currentTokens = 0;

  for (const unit of units) {
    const unitTokens = countTokens(unit);
    const joinCost = currentUnits.length > 0 ? 1 : 0; // approximate newline/space join cost

    if (currentUnits.length > 0 && currentTokens + joinCost + unitTokens > effectiveBudget) {
      rawChunks.push(currentUnits.join("\n"));

      // Carry trailing units up to `effectiveOverlap` tokens into the next chunk
      const overlapUnits: string[] = [];
      let overlapTokens = 0;
      for (let i = currentUnits.length - 1; i >= 0; i--) {
        const candidate = currentUnits[i]!;
        const t = countTokens(candidate);
        if (overlapTokens + t > effectiveOverlap) break;
        overlapUnits.unshift(candidate);
        overlapTokens += t;
      }

      currentUnits = overlapUnits;
      currentTokens = overlapTokens;

      // Guard if overlap + next unit exceeds budget
      while (currentUnits.length > 0 && currentTokens + 1 + unitTokens > effectiveBudget) {
        const removed = currentUnits.shift()!;
        currentTokens -= countTokens(removed);
      }
    }

    currentUnits.push(unit);
    currentTokens += (currentUnits.length > 1 ? 1 : 0) + unitTokens;
  }

  if (currentUnits.length > 0) {
    rawChunks.push(currentUnits.join("\n"));
  }

  return rawChunks
    .map((body) => {
      const fullText = header ? `${header}${body}` : body;
      return {
        text: fullText,
        tokenCount: countTokens(fullText),
      };
    })
    .filter((c) => c.text.trim().length > 0);
}

export function chunkText(rawText: string): string[] {
  return chunkDocument(rawText).map((c) => c.text);
}
