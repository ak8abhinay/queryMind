# QueryMind — Multi-Tenant Hybrid RAG Second Brain

QueryMind is a full-stack TypeScript knowledge base and Retrieval-Augmented Generation (RAG) engine. Users can save notes, code files, PDFs (including scanned PDFs via multimodal OCR), web links, tweets, and YouTube videos, then query their personal knowledge base with multi-turn grounded Q&A and inline source citations.

## Live Application

- **Frontend:** [https://query-mind-sable.vercel.app](https://query-mind-sable.vercel.app)
- **Backend API:** [https://querymind-backend-r1hg.onrender.com](https://querymind-backend-r1hg.onrender.com)
- **Repository:** [github.com/ak8abhinay/queryMind](https://github.com/ak8abhinay/queryMind)

The frontend is hosted on Vercel and the API is deployed on Render. The backend connects to MongoDB Atlas, with its `vector_index` search index verified as ready during deployment.

## Architecture Diagram

```mermaid
flowchart TB
    User([User]) --> FE["React 19 + TypeScript Frontend<br/>(Vite · Tailwind CSS v4 · React Query)"]
    FE <-->|"HTTPS · httpOnly JWT Cookie"| API["Express 5 API<br/>(Auth · Zod Validation · Rate Limiters)"]

    subgraph Ingestion ["1. Multi-Format Ingestion & Fault-Tolerant Sync"]
        direction TB
        Upload["Notes · Code · PDFs · URLs · Tweets · YouTube"] --> Policy["SHA-256 Dedupe & Locking<br/>Binary/Corruption Checks"]
        Policy --> Extract["Extraction<br/>pdf-parse + Gemini OCR · SSRF-guarded URL/oEmbed/Captions"]
        Extract --> Chunk["Token-Aware Chunking<br/>(js-tiktoken · 450 tok / 60 overlap)"]
        Chunk --> Embed["Gemini Embeddings<br/>(gemini-embedding-001 · 768-dim)"]
    end

    subgraph Storage ["MongoDB Atlas + GridFS"]
        direction TB
        GridFS[("GridFS<br/>Raw Uploaded Files")]
        Meta[("MongoDB Collections<br/>User · Content · Link · ChatSession")]
        Chunks[("Chunks Collection<br/>Atomic syncId Replacement")]
        VIdx["Atlas $vectorSearch<br/>(768-dim Cosine · userId Filter)"]
        TIdx["MongoDB $text +<br/>Exact Identifier/Error Match"]
        Chunks --- VIdx
        Chunks --- TIdx
    end

    subgraph RAG ["2. Hybrid RAG & Grounded Q&A"]
        direction TB
        Rewrite["Query Rewriter<br/>(ChatSession History)"] --> Hybrid["Hybrid Retrieval + RRF (k = 60)<br/>Vector + Lexical + Exact Match"]
        Hybrid --> Pack["Similarity Threshold &<br/>Token-Budget Packing (js-tiktoken)"]
        Pack --> Gen["Gemini Generator<br/>Structured JSON Output"]
    end

    API --> Upload
    API --> Rewrite
    Policy -.-> GridFS
    API <--> Meta
    Embed --> Chunks
    VIdx --> Hybrid
    TIdx --> Hybrid
    Meta -.->|"Recent Turns"| Rewrite
    Gen -->|"{ answerable, answer, citedSources }"| FE
```

## Architecture & Key Engineering

- **Hybrid Search + Reciprocal Rank Fusion (RRF):** Combines MongoDB Atlas `$vectorSearch` (`gemini-embedding-001`, 768-dim cosine, `userId` pre-filtered) with MongoDB `$text` lexical search and exact identifier/error-code matching, fused via RRF (`k = 60`).
- **Multi-Turn Conversation Memory:** Persists `ChatSession` histories in MongoDB, rewrites follow-up questions into standalone retrieval queries, and feeds recent turns to the generator while strictly grounding claims in retrieved context.
- **Anti-Hallucination Citation Grounding:** Enforces similarity thresholds, token-budgeted context packing (`js-tiktoken`), and structured JSON output (`{ answerable, answer, citedSources }`) so unsupported near-miss queries return empty citations.
- **Multi-Format Ingestion:**
  - **Documents & Code:** `pdf-parse` (with sub-1KB XRef fix) + Gemini multimodal PDF OCR fallback for scanned PDFs, binary/corruption checks, and GridFS storage.
  - **Web Links, Tweets & YouTube:** SSRF-guarded extraction (`urlExtraction.service.ts`) pulling page text, Twitter oEmbed content, and YouTube video captions/transcripts with graceful metadata fallback.
- **Fault-Tolerant Sync & Deduplication:** Per-user SHA-256 file deduplication with concurrency locking, atomic `syncId` chunk replacement (new chunks inserted before old ones are deleted), hash-based incremental re-sync, and exponential-backoff retries.
- **Security & Rate Limiting:** `httpOnly` JWT cookie auth (`bcrypt`), Zod request validation, and tiered sliding-window rate limiters on auth, AI (`/brain/ask`, `/brain/sync`), and general API routes.

## How It Works

1. **Capture content:** A user signs in and saves a note, link, tweet, YouTube URL, code item, or document.
2. **Store and extract:** Content metadata is stored in MongoDB, uploaded files go to GridFS, and text is extracted for supported formats.
3. **Chunk and embed:** The sync pipeline splits extracted text into token-aware chunks and generates 768-dim embeddings with `gemini-embedding-001`.
4. **Index:** Chunks and metadata are stored in MongoDB using atomic `syncId` replacement, indexed for both Atlas `$vectorSearch` (pre-filtered by `userId`) and lexical `$text` search.
5. **Retrieve:** Follow-up questions are rewritten using `ChatSession` history, then searched semantically, lexically, and via exact identifier matching before being fused with RRF (`k = 60`).
6. **Generate:** Relevant chunks are threshold-filtered, packed within the token budget (`MAX_CONTEXT_TOKENS`), and sent to Gemini with recent chat turns to produce grounded answers and inline citations.
7. **Respond & share:** The frontend renders the grounded answer, cited sources, and persisted chat session. Users can also generate or revoke read-only share links for saved content.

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
git clone [https://github.com/ak8abhinay/queryMind.git](https://github.com/ak8abhinay/queryMind.git)
cd queryMind
```

### 2. Backend

```bash
cd backend
npm ci
```

Create `backend/.env`:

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

## Environment Variables

### Backend

| Variable | Required | Default / Description |
| :--- | :---: | :--- |
| `MONGO_URL` | Yes | MongoDB Atlas connection string |
| `JWT_SECRET` | Yes | Secret used to sign authentication tokens |
| `GEMINI_API_KEY` | Yes | Google Gemini API key |
| `PORT` | No | `3000` locally; Render supplies its port in production |
| `CORS_ORIGIN` | No | `http://localhost:5173`; set to the deployed frontend origin in production |
| `VECTOR_INDEX_NAME` | No | `vector_index` |
| `EMBEDDING_MODEL` | No | `gemini-embedding-001` |
| `EMBEDDING_DIMENSIONS` | No | `768` |
| `EMBEDDING_BATCH_SIZE` | No | `20` |
| `EMBEDDING_CONCURRENCY` | No | `3` |
| `GEMINI_CHAT_MODEL` | No | `gemini-4-hydrogen` (as configured in current source) |
| `ENABLE_GEMINI_PDF_OCR` | No | Enabled unless set to `false` |
| `VECTOR_SIMILARITY_THRESHOLD` | No | `0.76` |
| `VECTOR_TOP_K` | No | `8` |
| `VECTOR_CANDIDATE_POOL` | No | `max(120, VECTOR_TOP_K × 15)` |
| `CHUNK_SIZE_TOKENS` | No | `450` |
| `CHUNK_OVERLAP_TOKENS` | No | `60` |
| `MAX_CONTEXT_TOKENS` | No | `6000` |

### Frontend

| Variable | Required | Description |
| :--- | :---: | :--- |
| `VITE_API_URL` | No | Backend API base URL; defaults to `http://localhost:3000/api/v1` |

Do not commit `.env` files or expose API keys and JWT secrets in the frontend.

## Deployment

### Backend — Render

- **Root directory:** `backend`
- **Build command:** `npm ci --include=dev && npm run build`
- **Start command:** `npm start`
- Configure `MONGO_URL`, `JWT_SECRET`, and `GEMINI_API_KEY` in Render's environment settings.
- Set `CORS_ORIGIN` to the deployed Vercel frontend origin.

### Frontend — Vercel

- **Root directory:** `frontend`
- **Framework preset:** Vite
- **Build command:** `npm run build`
- **Output directory:** `dist`
- Set `VITE_API_URL` to the Render backend URL followed by `/api/v1`.

## Future Improvements

- Add automated end-to-end tests for authentication, ingestion, retrieval, and multi-user isolation.
- Improve observability for ingestion jobs, embedding failures, and AI request latency.
- Add background job processing for large document collections.
- Expand retrieval evaluation with a repeatable relevance and no-context test suite.
- Add configurable sharing permissions and expiry controls.

## Author

**Abhinay Kakunuri**  
[GitHub](https://github.com/ak8abhinay)
````[cite: 1]
