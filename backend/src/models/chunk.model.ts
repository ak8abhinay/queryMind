import mongoose, { model, Schema } from "mongoose";

const ChunkSchema = new Schema(
  {
    contentId: { type: mongoose.Types.ObjectId, ref: "Content", required: true },
    userId: { type: mongoose.Types.ObjectId, ref: "User", required: true },
    text: { type: String, required: true },
    chunkIndex: { type: Number, required: true },
    embedding: { type: [Number], default: undefined }, // absent until embedded
    title: { type: String },
    contentType: { type: String },
    tags: { type: [String], default: undefined },
    tokenCount: { type: Number },
    contentHash: { type: String },
    embeddingModel: { type: String },
    embeddingDimensions: { type: Number },
    syncId: { type: String },
  },
  { timestamps: true }
);

ChunkSchema.index({ contentId: 1, chunkIndex: 1 });
ChunkSchema.index({ userId: 1, contentId: 1 });
ChunkSchema.index({ text: "text", title: "text", tags: "text" });

export const ChunkModel = model("Chunk", ChunkSchema);
