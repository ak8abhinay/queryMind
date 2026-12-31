import crypto from "crypto";
import { Request, Response } from "express";
import mongoose from "mongoose";
import { ContentModel } from "../models/content.model";
import { ChunkModel } from "../models/chunk.model";
import { createContentSchema, updateContentSchema } from "../validators/content.validator";
import { storage } from "../services/storage";
import { syncContent } from "../services/brainSync.service";
import { extractText, TextExtractionError } from "../services/textExtraction.service";
import { extractUrlText } from "../services/urlExtraction.service";
import { CODE_EXTENSIONS, DOCUMENT_EXTENSIONS, getExtension, mimeTypeFor } from "../utils/filePolicy";

const inFlightFileUploads = new Map<string, Promise<unknown>>();

function computeFileHash(type: string, buffer: Buffer): string {
  return crypto.createHash("sha256").update(`${type}:`).update(buffer).digest("hex");
}

function isDuplicateKeyError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === "object" &&
      "code" in err &&
      (err as { code?: unknown }).code === 11000
  );
}

async function ensureContentSynced(
  content: any,
  force = false
): Promise<{ status: "synced" | "pending"; chunksCreated: number; error?: string }> {
  try {
    if (!force) {
      const hasChunks = await ChunkModel.exists({ contentId: content._id });
      if (hasChunks) {
        const count = await ChunkModel.countDocuments({ contentId: content._id });
        return { status: "synced", chunksCreated: count };
      }
    }
    const chunksCreated = await syncContent(content);
    return { status: "synced", chunksCreated };
  } catch (syncErr: unknown) {
    const errMsg = syncErr instanceof Error ? syncErr.message : "Sync failed";
    console.error(`[content] Auto-sync failed for content ${content._id.toString()}:`, errMsg);
    return { status: "pending", chunksCreated: 0, error: errMsg };
  }
}

function withFileUploadLock<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = inFlightFileUploads.get(key) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(task);
  const tracked = next.finally(() => {
    if (inFlightFileUploads.get(key) === tracked) {
      inFlightFileUploads.delete(key);
    }
  });
  inFlightFileUploads.set(key, tracked);
  return next;
}

export const createContent = async (req: Request, res: Response) => {
  const parsed = createContentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: parsed.error.issues[0]?.message ?? "Invalid input" });
    return;
  }
  const { type, title, description, link, text, tags } = parsed.data;
  const file = req.file;
  const isFileType = type === "document" || type === "code";

  if (isFileType && !file) {
    res.status(400).json({ message: "A file is required for document and code content" });
    return;
  }
  if (!isFileType && file) {
    res.status(400).json({ message: "Files are only allowed for document and code content" });
    return;
  }

  // @ts-ignore
  const userId = req.userId as string;

  if (file) {
    const ext = getExtension(file.originalname);
    const allowed = type === "document" ? DOCUMENT_EXTENSIONS : CODE_EXTENSIONS;
    if (!allowed.includes(ext)) {
      res.status(400).json({ message: `"${ext}" files are not valid for type "${type}"` });
      return;
    }

    const fileHash = computeFileHash(type, file.buffer);
    const lockKey = `${userId}:${fileHash}`;

    try {
      const outcome = await withFileUploadLock(lockKey, async () => {
        const existing = await ContentModel.findOne({ userId, fileHash });
        if (existing) {
          const sync = await ensureContentSynced(existing);
          const { rawText: _omit, ...safe } = existing.toObject();
          return { statusCode: 200, body: { content: safe, deduplicated: true, sync } };
        }

        const rawText = await extractText(file.originalname, file.buffer); // before upload, so failures store nothing
        const mimeType = mimeTypeFor(ext);
        const fileName = file.originalname;
        const fileId = await storage.upload({ buffer: file.buffer, filename: fileName, mimeType });

        try {
          const content = await ContentModel.create({
            type,
            title,
            description,
            link,
            rawText,
            fileId,
            fileName,
            mimeType,
            fileHash,
            tags,
            userId,
          });

          const sync = await ensureContentSynced(content);
          const { rawText: _omit, ...safe } = content.toObject();
          return { statusCode: 201, body: { content: safe, deduplicated: false, sync } };
        } catch (createErr) {
          await storage.delete(fileId).catch(() => {}); // don't leave orphaned GridFS files
          if (isDuplicateKeyError(createErr)) {
            const winner = await ContentModel.findOne({ userId, fileHash });
            if (winner) {
              const sync = await ensureContentSynced(winner);
              const { rawText: _omit, ...safe } = winner.toObject();
              return { statusCode: 200, body: { content: safe, deduplicated: true, sync } };
            }
          }
          throw createErr;
        }
      });

      res.status(outcome.statusCode).json(outcome.body);
      return;
    } catch (e) {
      if (e instanceof TextExtractionError) {
        res.status(400).json({ message: e.message });
        return;
      }
      console.error(e);
      res.status(500).json({ message: "Failed to save content" });
      return;
    }
  }

  try {
    let rawText: string;
    let extraction: { fetched: boolean; note?: string } | undefined;

    if (type === "note") {
      rawText = text as string;
    } else {
      const urlResult = link ? await extractUrlText(type as "link" | "tweet" | "youtube", link) : { text: "", fetched: false };
      extraction = { fetched: urlResult.fetched, ...(urlResult.note ? { note: urlResult.note } : {}) };
      rawText = [title, description, urlResult.text].filter(Boolean).join("\n\n");
    }

    const content = await ContentModel.create({
      type,
      title,
      description,
      link,
      rawText,
      tags,
      userId,
    });

    const sync = await ensureContentSynced(content);
    const { rawText: _omit, ...safe } = content.toObject();
    res.status(201).json({
      content: safe,
      deduplicated: false,
      sync,
      ...(extraction ? { extraction } : {}),
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: "Failed to save content" });
  }
};

export const getContent = async (req: Request, res: Response) => {
  // @ts-ignore
  const userId = req.userId;
  const content = await ContentModel.find({ userId })
    .select("-rawText")
    .sort({ createdAt: -1 });
  res.json({ content });
};

export const getContentById = async (req: Request, res: Response) => {
  const id = req.params.id as string;
  if (!mongoose.isValidObjectId(id)) {
    res.status(400).json({ message: "Invalid content id" });
    return;
  }
  // @ts-ignore
  const content = await ContentModel.findOne({ _id: id, userId: req.userId });
  if (!content) {
    res.status(404).json({ message: "Content not found" });
    return;
  }
  res.json({ content });
};

export const updateContent = async (req: Request, res: Response) => {
  const id = req.params.id as string;
  if (!mongoose.isValidObjectId(id)) {
    res.status(400).json({ message: "Invalid content id" });
    return;
  }
  const parsed = updateContentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: parsed.error.issues[0]?.message ?? "Invalid input" });
    return;
  }

  // @ts-ignore
  const userId = req.userId as string;
  const existing = await ContentModel.findOne({ _id: id, userId });
  if (!existing) {
    res.status(404).json({ message: "Content not found" });
    return;
  }

  const data = parsed.data;
  if (data.title !== undefined) existing.title = data.title;
  if (data.description !== undefined) existing.description = data.description;
  if (data.tags !== undefined) existing.tags = data.tags;

  const isLinkType = ["link", "tweet", "youtube"].includes(existing.type);
  if (isLinkType && data.link !== undefined) {
    existing.link = data.link;
  }

  if (existing.type === "note" && data.text !== undefined) {
    if (!data.text.trim()) {
      res.status(400).json({ message: "text is required for notes" });
      return;
    }
    existing.rawText = data.text;
  } else if (isLinkType && (data.link !== undefined || data.title !== undefined || data.description !== undefined)) {
    const targetUrl = existing.link;
    if (data.link !== undefined && targetUrl) {
      const urlResult = await extractUrlText(existing.type as "link" | "tweet" | "youtube", targetUrl);
      existing.rawText = [existing.title, existing.description, urlResult.text].filter(Boolean).join("\n\n");
    } else if (!existing.rawText || existing.rawText.split("\n\n").length <= 2) {
      existing.rawText = [existing.title, existing.description].filter(Boolean).join("\n\n");
    }
  }

  await existing.save();
  const sync = await ensureContentSynced(existing, true);
  res.json({ content: existing.toObject(), sync });
};

export const getContentFile = async (req: Request, res: Response) => {
  const id = req.params.id as string;
  if (!mongoose.isValidObjectId(id)) {
    res.status(400).json({ message: "Invalid content id" });
    return;
  }
  // @ts-ignore
  const content = await ContentModel.findOne({ _id: id, userId: req.userId });
  if (!content || !content.fileId) {
    res.status(404).json({ message: "File not found" });
    return;
  }

  const stream = storage.download(content.fileId);
  res.setHeader("Content-Type", content.mimeType || "application/octet-stream");
  res.setHeader("Content-Disposition", `attachment; filename="${encodeURIComponent(content.fileName ?? "file")}"`);
  res.setHeader("X-Content-Type-Options", "nosniff");
  stream.on("error", () => {
    if (!res.headersSent) res.status(500).json({ message: "Could not read file" });
    else res.end();
  });
  stream.pipe(res);
};

export const deleteContent = async (req: Request, res: Response) => {
  const id = req.params.id as string;
  if (!mongoose.isValidObjectId(id)) {
    res.status(400).json({ message: "Invalid content id" });
    return;
  }
  // @ts-ignore
  const userId = req.userId;
  const content = await ContentModel.findOneAndDelete({ _id: id, userId });
  if (!content) {
    res.status(404).json({ message: "Content not found" });
    return;
  }
  await ChunkModel.deleteMany({ contentId: content._id, userId });
  if (content.fileId) await storage.delete(content.fileId).catch(() => {});
  res.json({ message: "Deleted" });
};
