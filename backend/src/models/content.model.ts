import mongoose, { model, Schema } from "mongoose";
import { CONTENT_TYPES } from "../validators/content.validator";

const ContentSchema = new Schema(
  {
    type: { type: String, enum: CONTENT_TYPES, required: true },
    title: { type: String, required: true },
    description: String,
    link: String,
    rawText: String,
    fileId: String,
    fileName: String,
    mimeType: String,
    fileHash: String,
    tags: [String],
    userId: { type: mongoose.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true }
);

// User-scoped file deduplication: prevents duplicate Content/GridFS records per user,
// while allowing different users to upload identical files independently.
ContentSchema.index(
  { userId: 1, fileHash: 1 },
  {
    unique: true,
    partialFilterExpression: { fileHash: { $type: "string" } },
  }
);

export const ContentModel = model("Content", ContentSchema);
