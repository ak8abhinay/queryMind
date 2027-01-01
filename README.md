# QueryMind — Multi-Tenant Hybrid RAG Second Brain

QueryMind is a full-stack TypeScript knowledge base and Retrieval-Augmented Generation (RAG) engine. Users can save notes, code files, PDFs (including scanned PDFs via multimodal OCR), web links, tweets, and YouTube videos, then query their personal knowledge base with multi-turn grounded Q&A and inline source citations.

## Architecture & Key Engineering

- **Hybrid Search + Reciprocal Rank Fusion (RRF):** Combines MongoDB Atlas `$vectorSearch` (`gemini-embedding-001`, 768-dim cosine, `userId` pre-filtered) with MongoDB `$text` lexical search and exact identifier/error-code matching, fused via RRF (`k = 60`).
- **Multi-Turn Conversation Memory:** Persists `ChatSession` histories in MongoDB, rewrites follow-up questions into standalone retrieval queries, and feeds recent turns to the generator while strictly grounding claims in retrieved context.
- **Anti-Hallucination Citation Grounding:** Enforces similarity thresholds, token-budgeted context packing (`js-tiktoken`), and structured JSON output (`{ answerable, answer, citedSources }`) so unsupported near-miss queries return empty citations.
- **Multi-Format Ingestion:**
  - **Documents & Code:** `pdf-parse` (with sub-1KB XRef fix) + Gemini multimodal PDF OCR fallback for scanned PDFs, binary/corruption checks, and GridFS storage.
  - **Web Links, Tweets & YouTube:** SSRF-guarded extraction (`urlExtraction.service.ts`) pulling page text, Twitter oEmbed content, and YouTube video captions/transcripts with graceful metadata fallback.
- **Fault-Tolerant Sync & Deduplication:** Per-user SHA-256 file deduplication with concurrency locking, atomic `syncId` chunk replacement (new chunks inserted before old ones are deleted), hash-based incremental re-sync, and exponential-backoff retries.
- **Security & Rate Limiting:** `httpOnly` JWT cookie auth (`bcrypt`), Zod request validation, and tiered sliding-window rate limiters on auth, AI (`/brain/ask`, `/brain/sync`), and general API routes.

## Tech Stack

- **Backend:** Node.js, TypeScript, Express 5, MongoDB / Mongoose, GridFS, `@google/genai`, `js-tiktoken`, `pdf-parse`, Multer, Zod
- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, TanStack React Query, React Router v7, Lucide Icons

## Project Structure

```text
queryMind/
├── backend/
│   └── src/
│       ├── controllers/     # Auth, content CRUD + detail/edit, brain sync/ask/share/chats
│       ├── middleware/      # JWT auth, Multer upload, sliding-window rate limiters
│       ├── models/          # User, Content, Chunk (vector + text index), Link, ChatSession
│       ├── routes/          # /api/v1/{signup,signin,logout,me,content,brain}
│       ├── services/        # Hybrid ask, sync, chunking, embeddings, OCR, URL extraction, GridFS
│       └── scripts/         # Regression & integration test scripts (testRagFixes.ts, etc.)
└── frontend/
    └── src/
        ├── api/             # Typed API clients
        ├── components/      # Content cards/modals, FileDropzone, ChatDrawer, ShareToggle, Toasts
        ├── hooks/           # React Query hooks
        └── pages/           # Dashboard, SharedBrain, Signin, Signup
```

## Setup

### 1. Backend
```bash
cd backend
npm install
```
Create `backend/.env`:
```env
MONGO_URL=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/<db>
JWT_SECRET=your_jwt_secret
GEMINI_API_KEY=your_gemini_api_key
PORT=3000
CORS_ORIGIN=http://localhost:5173
```
Run in development or production:
```bash
npm run build
npm run start
```
*(Atlas `$vectorSearch` index `vector_index` is verified/created automatically on startup.)*

### 2. Frontend
```bash
cd frontend
npm install
npm run dev
```
Optional `frontend/.env`:
```env
VITE_API_URL=http://localhost:3000/api/v1
```
