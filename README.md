# QueryMind — Multi-Tenant Hybrid RAG Second Brain

QueryMind is a full-stack TypeScript knowledge base and Retrieval-Augmented Generation (RAG) engine. Users can save notes, code files, PDFs (including scanned PDFs via multimodal OCR), web links, tweets, and YouTube videos, then query their personal knowledge base with multi-turn grounded Q&A and inline source citations.

## Live Application

- **Frontend:** [https://query-mind-sable.vercel.app](https://query-mind-sable.vercel.app)
- **Backend API:** [https://querymind-backend-r1hg.onrender.com](https://querymind-backend-r1hg.onrender.com)

The frontend is hosted on Vercel and the API is deployed on Render. The backend connects to MongoDB Atlas, with its `vector_index` search index verified as ready during deployment.

## Features

- **Multi-format library:** Save notes, code, PDFs, links, tweets, and YouTube videos.
- **GridFS + metadata storage:** Keep files in GridFS and metadata in MongoDB.
- **Smart extraction:** Parse PDFs, web pages, tweets, and transcripts with Gemini OCR and metadata fallbacks.
- **Tenant-scoped hybrid search:** Combine `userId`-filtered Atlas Vector Search, `$text`, and exact-ID matches.
- **Grounded multi-turn Q&A:** Pack context within a token budget, return citations (or an empty/no-match state), and persist chat sessions.
- **Safe sync & sharing:** Deduplicate via hashes, swap chunks with sync IDs, and toggle read-only share links.
- **Security:** `bcrypt` passwords, `httpOnly` JWT cookies, Zod validation, and rate limits.

## Architecture & Key Engineering

- **Hybrid Search + Reciprocal Rank Fusion (RRF):** Combines MongoDB Atlas `$vectorSearch` (`gemini-embedding-001`, 768-dim cosine, `userId` pre-filtered) with MongoDB `$text` lexical search and exact identifier/error-code matching, fused via RRF (`k = 60`).
- **Multi-Turn Conversation Memory:** Persists `ChatSession` histories in MongoDB, rewrites follow-up questions into standalone retrieval queries, and feeds recent turns to the generator while strictly grounding claims in retrieved context.
- **Anti-Hallucination Citation Grounding:** Enforces similarity thresholds, token-budgeted context packing (`js-tiktoken`), and structured JSON output (`{ answerable, answer, citedSources }`) so unsupported near-miss queries return empty citations.
- **Multi-Format Ingestion:**
  - **Documents & Code:** `pdf-parse` (with sub-1KB XRef fix) + Gemini multimodal PDF OCR fallback for scanned PDFs, binary/corruption checks, and GridFS storage.
  - **Web Links, Tweets & YouTube:** SSRF-guarded extraction (`urlExtraction.service.ts`) pulling page text, Twitter oEmbed content, and YouTube video captions/transcripts with graceful metadata fallback.
- **Fault-Tolerant Sync & Deduplication:** Per-user SHA-256 file deduplication with concurrency locking, atomic `syncId` chunk replacement (new chunks inserted before old ones are deleted), hash-based incremental re-sync, and exponential-backoff retries.
- **Security & Rate Limiting:** `httpOnly` JWT cookie auth (`bcrypt`), Zod request validation, and tiered sliding-window rate limiters on auth, AI (`/brain/ask`, `/brain/sync`), and general API routes.

## Architecture Diagram

![QueryMind Architecture](assets/querymind-architecture.svg)

## How It Works

1. **Capture:** Sign in and save notes, code, files, links, tweets, or YouTube URLs.
2. **Store & extract:** Save metadata in MongoDB, files in GridFS, and extract text (with OCR/metadata fallbacks).
3. **Chunk & embed:** Split text into token-aware chunks and embed with `gemini-embedding-001`.
4. **Index:** Store chunks in MongoDB with a 768-dim cosine Atlas vector index filtered by `userId`.
5. **Retrieve:** Fuse vector, lexical, and exact-ID candidates using Reciprocal Rank Fusion.
6. **Generate:** Pack top chunks under the token budget and send them with recent turns to Gemini.
7. **Respond:** Render the answer, citations, and persisted chat history.

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Backend** | Node.js, TypeScript, Express 5, MongoDB / Mongoose, GridFS |
| **AI & Retrieval** | `@google/genai`, Atlas `$vectorSearch`, MongoDB `$text`, Reciprocal Rank Fusion (RRF), `js-tiktoken` |
| **Ingestion** | `pdf-parse`, Multer, custom SSRF-guarded URL/oEmbed/YouTube extraction |
| **Security & Validation** | `bcrypt`, JWT (`httpOnly` cookies), Zod, tiered sliding-window rate limiting |
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS v4, TanStack React Query, React Router v7, Lucide Icons |
| **Deployment** | Vercel (frontend), Render (backend), MongoDB Atlas (database & vector index) |

## Project Structure

```text
queryMind/
├── backend/
│   ├── src/
│   │   ├── config.ts
│   │   ├── controllers/       # Auth, content CRUD + detail/edit, brain sync/ask/share/chats
│   │   ├── middleware/        # JWT auth, Multer upload, sliding-window rate limiters
│   │   ├── models/            # User, Content, Chunk (vector + text index), Link, ChatSession
│   │   ├── routes/            # /api/v1/{signup,signin,logout,me,content,brain}
│   │   ├── scripts/           # Regression & integration tests (testRagFixes.ts, etc.)
│   │   ├── services/          # Hybrid ask, sync, chunking, embeddings, OCR, URL extraction, GridFS
│   │   ├── utils/             # File policy, retry, and helper utilities
│   │   └── validators/        # Zod request schemas
│   ├── package.json
│   └── tsconfig.json
├── frontend/
│   ├── src/
│   │   ├── api/               # Typed API clients
│   │   ├── components/        # Content cards/modals, FileDropzone, ChatDrawer, ShareToggle, Toasts
│   │   ├── hooks/             # React Query hooks
│   │   ├── lib/               # API client and shared utilities
│   │   └── pages/             # Dashboard, SharedBrain, Signin, Signup
│   ├── package.json
│   └── vite.config.ts
└── README.md
```

## Local Setup

### Prerequisites

- Node.js and npm
- A MongoDB Atlas cluster with network access configured
- A Google Gemini API key

### 1. Clone the repository

```bash
git clone https://github.com/ak8abhinay/queryMind.git
cd queryMind
```

### 2. Backend

```bash
cd backend
npm ci
```

Create `backend/.env` with your local configuration:

```env
MONGO_URL=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/<db>
JWT_SECRET=<long-random-secret>
GEMINI_API_KEY=<your-gemini-api-key>
PORT=3000
CORS_ORIGIN=http://localhost:5173
```

Build and start:

```bash
npm run build
npm run start
```

The API is served under `/api/v1`. On startup, it initializes chunk collection indexes and verifies/creates the Atlas `$vectorSearch` index (`vector_index`).

### 3. Frontend

In a second terminal:

```bash
cd frontend
npm ci
```

Optional `frontend/.env`:

```env
VITE_API_URL=http://localhost:3000/api/v1
```

Start the dev server:

```bash
npm run dev
```

The frontend runs at `http://localhost:5173` by default.

## Author

**Abhinay Kakunuri**  
[GitHub](https://github.com/ak8abhinay)
