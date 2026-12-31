import mongoose, { model, Schema } from "mongoose";

const ChatSourceSchema = new Schema(
  {
    contentId: { type: String, required: true },
    title: { type: String, required: true },
    link: { type: String },
    type: { type: String, required: true },
  },
  { _id: false }
);

const ChatMessageSchema = new Schema(
  {
    role: { type: String, enum: ["user", "assistant"], required: true },
    text: { type: String, required: true },
    sources: { type: [ChatSourceSchema], default: undefined },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const ChatSessionSchema = new Schema(
  {
    userId: { type: mongoose.Types.ObjectId, ref: "User", required: true, index: true },
    title: { type: String, required: true },
    messages: { type: [ChatMessageSchema], default: [] },
  },
  { timestamps: true }
);

ChatSessionSchema.index({ userId: 1, updatedAt: -1 });

export const ChatSessionModel = model("ChatSession", ChatSessionSchema);
