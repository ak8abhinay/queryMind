import { Router } from "express";
import {
  shareBrain,
  getShareStatus,
  getSharedBrain,
  syncBrain,
  ask,
  listChats,
  getChat,
  deleteChat,
} from "../controllers/brain.controller";
import { userMiddleware } from "../middleware/auth.middleware";
import { aiLimiter } from "../middleware/rateLimit.middleware";

const router = Router();
router.get("/share", userMiddleware, getShareStatus);
router.post("/share", userMiddleware, shareBrain);
router.post("/sync", userMiddleware, aiLimiter, syncBrain);
router.post("/ask", userMiddleware, aiLimiter, ask);
router.get("/chats", userMiddleware, listChats);
router.get("/chats/:id", userMiddleware, getChat);
router.delete("/chats/:id", userMiddleware, deleteChat);
router.get("/:shareLink", getSharedBrain);

export default router;
