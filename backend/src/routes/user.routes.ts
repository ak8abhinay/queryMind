import { Router } from "express";
import { signup, signin, logout, me } from "../controllers/user.controller";
import { userMiddleware } from "../middleware/auth.middleware";
import { authLimiter } from "../middleware/rateLimit.middleware";

const router = Router();
router.post("/signup", authLimiter, signup);
router.post("/signin", authLimiter, signin);
router.post("/logout", logout);
router.get("/me", userMiddleware, me);

export default router;