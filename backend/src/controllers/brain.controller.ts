import { Request, Response } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { LinkModel } from "../models/link.model";
import { ContentModel } from "../models/content.model";
import { UserModel } from "../models/user.model";
import { ChatSessionModel } from "../models/chatSession.model";
import { random } from "../utils/random";
import { syncPendingContent } from "../services/brainSync.service";
import { askBrain } from "../services/brainAsk.service";
import type { ChatTurn } from "../services/chat.service";

export const getShareStatus = async (req: Request, res: Response) => {
  // @ts-ignore
  const userId = req.userId;
  const existingLink = await LinkModel.findOne({ userId });
  res.json({
    shared: Boolean(existingLink),
    hash: existingLink?.hash ?? null,
  });
};

export const shareBrain = async (req: Request, res: Response) => {
  const { share } = req.body;
  // @ts-ignore
  const userId = req.userId;

  if (share) {
    const existingLink = await LinkModel.findOne({ userId });
    if (existingLink) {
      res.json({ hash: existingLink.hash });
      return;
    }
    const hash = random(10);
    await LinkModel.create({ userId, hash });
    res.json({ hash });
  } else {
    await LinkModel.deleteOne({ userId });
    res.json({ message: "Removed link" });
  }
};

export const getSharedBrain = async (req: Request, res: Response) => {
  const hash = req.params.shareLink;
  const link = await LinkModel.findOne({ hash });

  if (!link) {
    res.status(411).json({ msg: "Sorry incorrect input" });
    return;
  }

  const content = await ContentModel.find({ userId: link.userId })
    .select("-rawText")
    .sort({ createdAt: -1 });
  const user = await UserModel.findOne({ _id: link.userId });

  if (!user) {
    res.status(411).json({ msg: "user not found, error should ideally not happen" });
    return;
  }

  res.json({ username: user.username, content });
};

export const syncBrain = async (req: Request, res: Response) => {
  // @ts-ignore
  const userId = req.userId as string | undefined;
  if (!userId) {
    res.status(403).json({ message: "You are not logged in" });
    return;
  }
  try {
    const result = await syncPendingContent(userId);
    res.json(result);
  } catch (err) {
    console.error("[brain.controller] syncBrain failed:", err);
    res.status(500).json({ message: "Failed to sync content for search" });
  }
};

const askSchema = z.object({
  question: z.string().trim().min(1, "question is required").max(1000),
  sessionId: z.string().optional(),
});

export const ask = async (req: Request, res: Response) => {
  const parsed = askSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: parsed.error.issues[0]?.message ?? "Invalid request" });
    return;
  }
  // @ts-ignore
  const userId = req.userId as string | undefined;
  if (!userId) {
    res.status(403).json({ message: "You are not logged in" });
    return;
  }

  const { question, sessionId } = parsed.data;
  if (sessionId && !mongoose.isValidObjectId(sessionId)) {
    res.status(400).json({ message: "Invalid sessionId" });
    return;
  }

  try {
    let session = sessionId
      ? await ChatSessionModel.findOne({ _id: sessionId, userId })
      : null;

    if (sessionId && !session) {
      res.status(404).json({ message: "Chat session not found" });
      return;
    }

    const history: ChatTurn[] = session
      ? session.messages.slice(-6).map((m) => ({
          role: m.role as "user" | "assistant",
          text: m.text,
        }))
      : [];

    const result = await askBrain(userId, question, history);

    if (!session) {
      session = new ChatSessionModel({
        userId,
        title: question.slice(0, 60),
        messages: [],
      });
    }

    session.messages.push(
      { role: "user", text: question },
      { role: "assistant", text: result.answer, sources: result.sources }
    );
    await session.save();

    res.json({
      sessionId: session._id.toString(),
      answer: result.answer,
      sources: result.sources,
    });
  } catch (err) {
    console.error("[brain.controller] ask failed:", err);
    res.status(500).json({ message: "Failed to answer question" });
  }
};

export const listChats = async (req: Request, res: Response) => {
  // @ts-ignore
  const userId = req.userId as string;
  const sessions = await ChatSessionModel.find({ userId })
    .select("title updatedAt createdAt messages")
    .sort({ updatedAt: -1 })
    .limit(20)
    .lean();

  res.json({
    chats: sessions.map((s) => ({
      _id: s._id.toString(),
      title: s.title,
      updatedAt: s.updatedAt,
      messageCount: s.messages.length,
    })),
  });
};

export const getChat = async (req: Request, res: Response) => {
  const id = req.params.id as string;
  if (!mongoose.isValidObjectId(id)) {
    res.status(400).json({ message: "Invalid chat id" });
    return;
  }
  // @ts-ignore
  const session = await ChatSessionModel.findOne({ _id: id, userId: req.userId }).lean();
  if (!session) {
    res.status(404).json({ message: "Chat session not found" });
    return;
  }
  res.json({
    chat: {
      _id: session._id.toString(),
      title: session.title,
      messages: session.messages,
      updatedAt: session.updatedAt,
    },
  });
};

export const deleteChat = async (req: Request, res: Response) => {
  const id = req.params.id as string;
  if (!mongoose.isValidObjectId(id)) {
    res.status(400).json({ message: "Invalid chat id" });
    return;
  }
  // @ts-ignore
  const deleted = await ChatSessionModel.findOneAndDelete({ _id: id, userId: req.userId });
  if (!deleted) {
    res.status(404).json({ message: "Chat session not found" });
    return;
  }
  res.json({ message: "Deleted" });
};
