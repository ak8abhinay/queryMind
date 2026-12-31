import crypto from "crypto";
import mongoose from "mongoose";
import { ContentModel } from "../models/content.model";
import { ChunkModel } from "../models/chunk.model";
import { chunkDocument } from "./chunking.service";
import { embedTexts, EmbedOptions, EmbedTaskType } from "./embedding.service";
import {
  CHUNK_OVERLAP_TOKENS,
  CHUNK_SIZE_TOKENS,
  EMBEDDING_DIMENSIONS,
  EMBEDDING_MODEL,
} from "../config";

export interface SyncResult {
  synced: number;
  chunksCreated: number;
  metadataBackfilled: number;
  cleanedOrphans: number;
  failed: { contentId: string; error: string }[];
}

export interface SyncContentDeps {
  embedFn?: (texts: string[], taskType: EmbedTaskType, options?: EmbedOptions) => Promise<number[][]>;
  insertChunksFn?: (docs: Record<string, unknown>[]) => Promise<unknown>;
}

const inFlightContentSyncs = new Map<string, Promise<number>>();
const inFlightUserSyncs = new Map<string, Promise<SyncResult>>();

function buildCombinedBody(content: {
  type?: string;
  title?: string;
  description?: string;
  rawText?: string;
}): string {
  const parts: string[] = [];
  const raw = content.rawText?.trim();
  const desc = content.description?.trim();
  const title = content.title?.trim();

  // Avoid duplicating description if rawText was already constructed as [title, description].join("\n")
  if (desc && (!raw || !raw.includes(desc))) {
    parts.push(desc);
  }
  if (raw) {
    parts.push(raw);
  } else if (title) {
    parts.push(title);
  }

  return parts.join("\n\n").trim();
}

export function computeContentHash(content: {
  type?: string;
  title?: string;
  description?: string;
  rawText?: string;
  tags?: string[];
}): string {
  const body = buildCombinedBody(content);
  const payload = JSON.stringify({
    model: EMBEDDING_MODEL,
    dimensions: EMBEDDING_DIMENSIONS,
    chunkSize: CHUNK_SIZE_TOKENS,
    overlap: CHUNK_OVERLAP_TOKENS,
    type: content.type ?? "",
    title: content.title ?? "",
    tags: content.tags ?? [],
    body,
  });
  return crypto.createHash("sha256").update(payload).digest("hex");
}

async function performSyncContent(content: any, deps?: SyncContentDeps): Promise<number> {
  const contentId = content._id;
  const body = buildCombinedBody(content);

  if (!body) {
    await ChunkModel.deleteMany({ contentId });
    return 0;
  }

  const metadata = {
    ...(content.title ? { title: String(content.title) } : {}),
    ...(content.type ? { type: String(content.type) } : {}),
    ...(Array.isArray(content.tags) && content.tags.length > 0
      ? { tags: content.tags.map(String) }
      : {}),
  };

  const pieces = chunkDocument(body, metadata);
  if (pieces.length === 0) {
    await ChunkModel.deleteMany({ contentId });
    return 0;
  }

  const embedFn = deps?.embedFn ?? embedTexts;
  const insertChunksFn =
    deps?.insertChunksFn ?? ((docs) => ChunkModel.insertMany(docs, { ordered: true }));

  const embeddings = await embedFn(
    pieces.map((p) => p.text),
    "RETRIEVAL_DOCUMENT",
    content.title ? { title: String(content.title) } : undefined
  );

  const syncId = crypto.randomUUID();
  const contentHash = computeContentHash(content);

  const docs = pieces.map((piece, i) => ({
    contentId,
    userId: content.userId,
    text: piece.text,
    chunkIndex: i,
    embedding: embeddings[i],
    title: content.title,
    contentType: content.type,
    tags: Array.isArray(content.tags) ? content.tags : undefined,
    tokenCount: piece.tokenCount,
    contentHash,
    embeddingModel: EMBEDDING_MODEL,
    embeddingDimensions: EMBEDDING_DIMENSIONS,
    syncId,
  }));

  // Insert replacement chunks first, then delete previous generation so a mid-sync failure never loses search data
  await insertChunksFn(docs);
  await ChunkModel.deleteMany({ contentId, syncId: { $ne: syncId } });

  return docs.length;
}

export async function syncContent(content: any, deps?: SyncContentDeps): Promise<number> {
  const key = content._id.toString();
  const existing = inFlightContentSyncs.get(key);
  if (existing) {
    return existing;
  }

  const promise = performSyncContent(content, deps).finally(() => {
    inFlightContentSyncs.delete(key);
  });
  inFlightContentSyncs.set(key, promise);
  return promise;
}

interface ChunkStats {
  _id: mongoose.Types.ObjectId;
  latestCreatedAt: Date;
  contentHash?: string;
  embeddingModel?: string;
  embeddingDimensions?: number;
  minEmbLen: number;
  maxEmbLen: number;
  count: number;
}

type MigrationDecision = "skip" | "backfill_metadata" | "reembed";

function classifyChunkMigration(
  content: { updatedAt: Date },
  stats: ChunkStats | undefined,
  expectedHash: string
): MigrationDecision {
  if (!stats || stats.count === 0) return "reembed";
  if (stats.minEmbLen !== EMBEDDING_DIMENSIONS || stats.maxEmbLen !== EMBEDDING_DIMENSIONS) {
    return "reembed";
  }
  if (stats.embeddingModel && stats.embeddingModel !== EMBEDDING_MODEL) return "reembed";
  if (stats.embeddingDimensions && stats.embeddingDimensions !== EMBEDDING_DIMENSIONS) {
    return "reembed";
  }
  if (content.updatedAt > stats.latestCreatedAt) return "reembed";

  if (stats.contentHash) {
    return stats.contentHash === expectedHash ? "skip" : "reembed";
  }

  // Legacy chunks created before contentHash/metadata tracking:
  // Cosine similarity is scale-invariant, so compatible 768d single-chunk embeddings do NOT
  // need re-embedding solely because their L2 norm differs from 1.0.
  // Only re-chunk/re-embed multi-chunk legacy docs lacking per-chunk title headers.
  if (stats.count > 1) return "reembed";
  return "backfill_metadata";
}

async function performSyncPendingContent(userId: string): Promise<SyncResult> {
  if (!mongoose.isValidObjectId(userId)) {
    throw new Error("Invalid userId");
  }
  const userObjectId = new mongoose.Types.ObjectId(userId);

  const allContent = await ContentModel.find({ userId: userObjectId });
  const contentObjectIds = allContent.map((c) => c._id);

  // Remove orphaned chunks whose parent Content was deleted or no longer belongs to this user
  const orphanCleanup = await ChunkModel.deleteMany({
    userId: userObjectId,
    ...(contentObjectIds.length > 0 ? { contentId: { $nin: contentObjectIds } } : {}),
  });
  const cleanedOrphans = orphanCleanup.deletedCount ?? 0;
  if (cleanedOrphans > 0) {
    console.info(`[brainSync] Removed ${cleanedOrphans} orphaned chunks for user ${userId}`);
  }

  const existingChunkStats = await ChunkModel.aggregate<ChunkStats>([
    { $match: { userId: userObjectId } },
    {
      $group: {
        _id: "$contentId",
        latestCreatedAt: { $max: "$createdAt" },
        contentHash: { $first: "$contentHash" },
        embeddingModel: { $first: "$embeddingModel" },
        embeddingDimensions: { $first: "$embeddingDimensions" },
        minEmbLen: { $min: { $size: { $ifNull: ["$embedding", []] } } },
        maxEmbLen: { $max: { $size: { $ifNull: ["$embedding", []] } } },
        count: { $sum: 1 },
      },
    },
  ]);

  const statsMap = new Map(existingChunkStats.map((s) => [s._id.toString(), s]));

  const result: SyncResult = {
    synced: 0,
    chunksCreated: 0,
    metadataBackfilled: 0,
    cleanedOrphans,
    failed: [],
  };

  for (const content of allContent) {
    const expectedHash = computeContentHash({
      type: content.type,
      title: content.title,
      ...(content.description ? { description: content.description } : {}),
      ...(content.rawText ? { rawText: content.rawText } : {}),
      tags: content.tags,
    });
    const decision = classifyChunkMigration(content, statsMap.get(content._id.toString()), expectedHash);

    if (decision === "skip") continue;

    if (decision === "backfill_metadata") {
      await ChunkModel.updateMany(
        { contentId: content._id, userId: userObjectId },
        {
          $set: {
            contentHash: expectedHash,
            embeddingModel: EMBEDDING_MODEL,
            embeddingDimensions: EMBEDDING_DIMENSIONS,
            title: content.title,
            contentType: content.type,
            ...(Array.isArray(content.tags) ? { tags: content.tags } : {}),
          },
        }
      );
      result.metadataBackfilled += 1;
      continue;
    }

    try {
      const count = await syncContent(content);
      result.synced += 1;
      result.chunksCreated += count;
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : "Unknown error";
      console.error(`[brainSync] Failed to sync content ${content._id.toString()}:`, message);
      result.failed.push({ contentId: content._id.toString(), error: message });
    }
  }

  return result;
}

export async function syncPendingContent(userId: string): Promise<SyncResult> {
  const existing = inFlightUserSyncs.get(userId);
  if (existing) {
    return existing;
  }

  const promise = performSyncPendingContent(userId).finally(() => {
    inFlightUserSyncs.delete(userId);
  });
  inFlightUserSyncs.set(userId, promise);
  return promise;
}
