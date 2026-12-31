import dotenv from "dotenv";

dotenv.config();

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`${name} is not set in .env`);
  }
  return value;
}

function numberEnv(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    throw new Error(`${name} must be a number between ${min} and ${max} (got "${raw}")`);
  }
  return parsed;
}

export const JWT_PASSWORD = requireEnv("JWT_SECRET");
export const MONGO_URL = requireEnv("MONGO_URL");
export const GEMINI_API_KEY = requireEnv("GEMINI_API_KEY");

export const PORT = numberEnv("PORT", 3000, 1, 65535);
export const CORS_ORIGIN = process.env.CORS_ORIGIN?.trim() || "http://localhost:5173";

export const VECTOR_INDEX_NAME = process.env.VECTOR_INDEX_NAME?.trim() || "vector_index";
export const EMBEDDING_MODEL = process.env.EMBEDDING_MODEL?.trim() || "gemini-embedding-001";
export const EMBEDDING_DIMENSIONS = numberEnv("EMBEDDING_DIMENSIONS", 768, 128, 3072);
export const EMBEDDING_BATCH_SIZE = numberEnv("EMBEDDING_BATCH_SIZE", 20, 1, 100);
export const EMBEDDING_CONCURRENCY = numberEnv("EMBEDDING_CONCURRENCY", 3, 1, 10);

export const GEMINI_CHAT_MODEL = process.env.GEMINI_CHAT_MODEL?.trim() || "gemini-4-hydrogen";
export const ENABLE_GEMINI_PDF_OCR = process.env.ENABLE_GEMINI_PDF_OCR !== "false";

// Atlas cosine vectorSearchScore maps [-1, 1] -> (1 + cos)/2 in [0, 1].
// 0.76 corresponds to raw cosine similarity 0.52: filters unrelated noise while keeping paraphrased matches.
export const SIMILARITY_THRESHOLD = numberEnv("VECTOR_SIMILARITY_THRESHOLD", 0.76, 0, 1);
export const VECTOR_TOP_K = numberEnv("VECTOR_TOP_K", 8, 1, 25);
export const VECTOR_CANDIDATE_POOL = numberEnv(
  "VECTOR_CANDIDATE_POOL",
  Math.max(120, VECTOR_TOP_K * 15),
  VECTOR_TOP_K,
  1000
);

export const CHUNK_SIZE_TOKENS = numberEnv("CHUNK_SIZE_TOKENS", 450, 100, 1500);
export const CHUNK_OVERLAP_TOKENS = numberEnv("CHUNK_OVERLAP_TOKENS", 60, 0, CHUNK_SIZE_TOKENS - 1);
export const MAX_CONTEXT_TOKENS = numberEnv("MAX_CONTEXT_TOKENS", 6000, 500, 32000);
