import express, { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import cors from "cors";
import cookieParser from "cookie-parser";
import routes from "./routes";
import { CORS_ORIGIN, MONGO_URL, PORT } from "./config";
import { ensureVectorSearchIndex } from "./services/vectorIndex.service";
import { ChunkModel } from "./models/chunk.model";
import { apiLimiter } from "./middleware/rateLimit.middleware";

const app = express();
app.use(express.json());
app.use(cors({ origin: CORS_ORIGIN, credentials: true }));
app.use(cookieParser());
app.use("/api/v1", apiLimiter, routes);

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  console.error("[express] Unhandled error:", err);
  if (!res.headersSent) {
    res.status(500).json({ message: "Internal server error" });
  }
});

mongoose.connect(MONGO_URL)
  .then(async () => {
    console.log("Connected to MongoDB");
    try {
      await ChunkModel.init();
      await ensureVectorSearchIndex();
    } catch (err) {
      console.error("[vectorIndex] Verification failed:", err instanceof Error ? err.message : err);
    }
  })
  .catch((err) => {
    console.error("MongoDB connection failed:", err);
    process.exit(1);
  });

mongoose.connection.once("open", () => {
  console.log("Connected to database:", mongoose.connection.name);
});

app.listen(PORT, () => console.log(`Server running on port ${PORT}`));