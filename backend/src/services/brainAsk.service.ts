import mongoose from "mongoose";
import { ChunkModel } from "../models/chunk.model";
import { ContentModel } from "../models/content.model";
import { embedText } from "./embedding.service";
import { answerFromContext, ChatTurn, rewriteFollowUpQuestion } from "./chat.service";
import { syncPendingContent } from "./brainSync.service";
import { countTokens } from "./chunking.service";
import {
  MAX_CONTEXT_TOKENS,
  SIMILARITY_THRESHOLD,
  VECTOR_CANDIDATE_POOL,
  VECTOR_INDEX_NAME,
  VECTOR_TOP_K,
} from "../config";

export interface Source {
  contentId: string;
  title: string;
  link?: string;
  type: string;
}

export interface AskResult {
  answer: string;
  sources: Source[];
}

interface VectorMatch {
  _id: mongoose.Types.ObjectId;
  text: string;
  contentId: mongoose.Types.ObjectId;
  chunkIndex?: number;
  score: number;
}

interface LexicalMatch {
  _id: mongoose.Types.ObjectId;
  text: string;
  contentId: mongoose.Types.ObjectId;
  chunkIndex?: number;
  textScore: number;
}

interface FusedMatch {
  _id: mongoose.Types.ObjectId;
  text: string;
  contentId: mongoose.Types.ObjectId;
  chunkIndex: number;
  vectorScore: number;
  rrfScore: number;
}

const RRF_K = 60;
const MIN_LEXICAL_TEXT_SCORE = 1.0;

const NOTHING_FOUND: AskResult = {
  answer: "Nothing relevant found in your saved content for this question.",
  sources: [],
};

async function runVectorSearch(
  userObjectId: mongoose.Types.ObjectId,
  queryVector: number[]
): Promise<VectorMatch[]> {
  try {
    return await ChunkModel.aggregate<VectorMatch>([
      {
        $vectorSearch: {
          index: VECTOR_INDEX_NAME,
          path: "embedding",
          queryVector,
          numCandidates: VECTOR_CANDIDATE_POOL,
          limit: VECTOR_TOP_K,
          filter: { userId: userObjectId },
        },
      },
      {
        $project: {
          text: 1,
          contentId: 1,
          chunkIndex: 1,
          score: { $meta: "vectorSearchScore" },
        },
      },
    ]);
  } catch (err) {
    console.error(
      `[brainAsk] $vectorSearch failed (index="${VECTOR_INDEX_NAME}", userId=${userObjectId.toString()}):`,
      err instanceof Error ? err.message : err
    );
    throw err;
  }
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function extractExactIdentifiers(query: string): string[] {
  const matches = query.match(/[A-Za-z0-9]+[-_.][A-Za-z0-9]+|\b[A-Z]{2,}\d+\b|\b\d{3,}\b/g);
  if (!matches) return [];
  return [...new Set(matches)].slice(0, 5);
}

async function runLexicalSearch(
  userObjectId: mongoose.Types.ObjectId,
  query: string
): Promise<LexicalMatch[]> {
  const results = new Map<string, LexicalMatch>();

  try {
    const textHits = await ChunkModel.find(
      { userId: userObjectId, $text: { $search: query } },
      { text: 1, contentId: 1, chunkIndex: 1, textScore: { $meta: "textScore" } }
    )
      .sort({ textScore: { $meta: "textScore" } })
      .limit(VECTOR_TOP_K)
      .lean();

    for (const h of textHits) {
      const rawScore = (h as unknown as { textScore?: unknown }).textScore;
      const textScore = typeof rawScore === "number" ? rawScore : 0;
      if (textScore >= MIN_LEXICAL_TEXT_SCORE) {
        results.set(h._id.toString(), {
          _id: h._id as mongoose.Types.ObjectId,
          text: h.text,
          contentId: h.contentId as mongoose.Types.ObjectId,
          ...(h.chunkIndex !== undefined ? { chunkIndex: h.chunkIndex } : {}),
          textScore,
        });
      }
    }
  } catch {
    // Text index might still be building on first boot; fall through to exact-identifier matching
  }

  // Exact identifier/error-code boost (e.g., ERR_404, FALCON-909, 8443)
  const identifiers = extractExactIdentifiers(query);
  if (identifiers.length > 0) {
    const pattern = identifiers.map(escapeRegex).join("|");
    const exactHits = await ChunkModel.find(
      { userId: userObjectId, text: { $regex: pattern, $options: "i" } },
      { text: 1, contentId: 1, chunkIndex: 1 }
    )
      .limit(VECTOR_TOP_K)
      .lean();

    for (const h of exactHits) {
      const id = h._id.toString();
      const existing = results.get(id);
      if (existing) {
        existing.textScore += 3;
      } else {
        results.set(id, {
          _id: h._id as mongoose.Types.ObjectId,
          text: h.text,
          contentId: h.contentId as mongoose.Types.ObjectId,
          ...(h.chunkIndex !== undefined ? { chunkIndex: h.chunkIndex } : {}),
          textScore: 3,
        });
      }
    }
  }

  return [...results.values()].sort((a, b) => b.textScore - a.textScore).slice(0, VECTOR_TOP_K);
}

function fuseHybridMatches(
  vectorMatches: VectorMatch[],
  lexicalMatches: LexicalMatch[]
): FusedMatch[] {
  const fused = new Map<string, FusedMatch>();

  const qualifiedVector = vectorMatches.filter((m) => m.score >= SIMILARITY_THRESHOLD);
  const vectorById = new Map(vectorMatches.map((m) => [m._id.toString(), m]));

  qualifiedVector.forEach((m, rank) => {
    const id = m._id.toString();
    fused.set(id, {
      _id: m._id,
      text: m.text,
      contentId: m.contentId,
      chunkIndex: m.chunkIndex ?? 0,
      vectorScore: m.score,
      rrfScore: 1 / (RRF_K + rank + 1),
    });
  });

  lexicalMatches.forEach((m, rank) => {
    const id = m._id.toString();
    const lexRrf = 1 / (RRF_K + rank + 1);
    const existing = fused.get(id);
    if (existing) {
      existing.rrfScore += lexRrf;
    } else {
      const vecScore = vectorById.get(id)?.score ?? 0;
      fused.set(id, {
        _id: m._id,
        text: m.text,
        contentId: m.contentId,
        chunkIndex: m.chunkIndex ?? 0,
        vectorScore: vecScore,
        rrfScore: lexRrf,
      });
    }
  });

  return [...fused.values()]
    .sort((a, b) => b.rrfScore - a.rrfScore || b.vectorScore - a.vectorScore)
    .slice(0, VECTOR_TOP_K);
}

export async function askBrain(
  userId: string,
  question: string,
  history: ChatTurn[] = []
): Promise<AskResult> {
  if (!mongoose.isValidObjectId(userId)) {
    throw new Error("Invalid userId");
  }
  const cleanQuestion = question.trim();
  if (!cleanQuestion) {
    return NOTHING_FOUND;
  }

  const userObjectId = new mongoose.Types.ObjectId(userId);
  const retrievalQuery = await rewriteFollowUpQuestion(cleanQuestion, history);
  const queryVector = await embedText(retrievalQuery, "RETRIEVAL_QUERY");

  let [vectorMatches, lexicalMatches] = await Promise.all([
    runVectorSearch(userObjectId, queryVector),
    runLexicalSearch(userObjectId, retrievalQuery),
  ]);

  // If the user has saved content that was never synced into chunks yet, sync once and retry retrieval.
  if (vectorMatches.length === 0 && lexicalMatches.length === 0) {
    const [hasChunks, hasContent] = await Promise.all([
      ChunkModel.exists({ userId: userObjectId }),
      ContentModel.exists({ userId: userObjectId }),
    ]);
    if (!hasChunks && hasContent) {
      console.info(`[brainAsk] User ${userId} has unsynced content and 0 chunks; running auto-sync`);
      await syncPendingContent(userId);
      [vectorMatches, lexicalMatches] = await Promise.all([
        runVectorSearch(userObjectId, queryVector),
        runLexicalSearch(userObjectId, retrievalQuery),
      ]);
    }
  }

  const fusedMatches = fuseHybridMatches(vectorMatches, lexicalMatches);
  if (fusedMatches.length === 0) {
    const topScore = vectorMatches[0]?.score;
    console.info(
      `[brainAsk] No chunks met hybrid criteria (threshold=${SIMILARITY_THRESHOLD}, returned=${vectorMatches.length}, topScore=${
        topScore !== undefined ? topScore.toFixed(4) : "none"
      })`
    );
    return NOTHING_FOUND;
  }

  const contentIds = [...new Set(fusedMatches.map((m) => m.contentId.toString()))].map(
    (id) => new mongoose.Types.ObjectId(id)
  );

  // Defense-in-depth: enforce userId filter at ContentModel lookup as well
  const contents = await ContentModel.find({
    _id: { $in: contentIds },
    userId: userObjectId,
  }).select("title link type");

  const contentMap = new Map(contents.map((c) => [c._id.toString(), c]));

  // Discard any chunk whose parent document is missing or not owned by userId
  const ownedMatches = fusedMatches.filter((m) => contentMap.has(m.contentId.toString()));
  if (ownedMatches.length === 0) {
    return NOTHING_FOUND;
  }

  // Rank candidate documents by highest RRF score
  const bestScoreByContent = new Map<string, number>();
  for (const m of ownedMatches) {
    const cid = m.contentId.toString();
    const prev = bestScoreByContent.get(cid) ?? -1;
    if (m.rrfScore > prev) bestScoreByContent.set(cid, m.rrfScore);
  }

  const rankByContentId = new Map<string, number>();
  [...bestScoreByContent.entries()]
    .sort((a, b) => b[1] - a[1])
    .forEach(([cid], i) => rankByContentId.set(cid, i));

  // Order chunks by document relevance rank, then natural chunk order within each document
  const orderedMatches = [...ownedMatches].sort((a, b) => {
    const rankA = rankByContentId.get(a.contentId.toString()) ?? Number.MAX_SAFE_INTEGER;
    const rankB = rankByContentId.get(b.contentId.toString()) ?? Number.MAX_SAFE_INTEGER;
    if (rankA !== rankB) return rankA - rankB;
    return a.chunkIndex - b.chunkIndex;
  });

  // Assign contiguous source numbers 1..K strictly for chunks that fit into context
  const includedSources: Source[] = [];
  const sourceNumberByContentId = new Map<string, number>();
  const contextBlocks: string[] = [];
  let usedTokens = 0;

  for (const m of orderedMatches) {
    const cid = m.contentId.toString();
    const doc = contentMap.get(cid);
    if (!doc) continue;

    let sourceNum = sourceNumberByContentId.get(cid);
    if (sourceNum === undefined) {
      sourceNum = includedSources.length + 1;
      sourceNumberByContentId.set(cid, sourceNum);
      includedSources.push({
        contentId: cid,
        title: doc.title,
        ...(doc.link ? { link: doc.link } : {}),
        type: doc.type,
      });
    }

    const relevanceLabel =
      m.vectorScore > 0 ? m.vectorScore.toFixed(3) : `kw-${m.rrfScore.toFixed(3)}`;
    const block = `[Source ${sourceNum} | Title: "${doc.title}" | Type: ${doc.type} | Relevance: ${relevanceLabel}]\n${m.text}`;
    const blockTokens = countTokens(block);

    if (contextBlocks.length > 0 && usedTokens + blockTokens > MAX_CONTEXT_TOKENS) {
      break;
    }

    contextBlocks.push(block);
    usedTokens += blockTokens;
  }

  if (contextBlocks.length === 0 || includedSources.length === 0) {
    return NOTHING_FOUND;
  }

  const context = contextBlocks.join("\n\n---\n\n");
  const generated = await answerFromContext(cleanQuestion, context, includedSources.length, history);

  if (!generated.hasContextAnswer || generated.citedIndices.length === 0) {
    return { answer: generated.answer, sources: [] };
  }

  const finalSources = generated.citedIndices
    .map((idx) => includedSources[idx - 1])
    .filter((s): s is Source => s !== undefined);

  return { answer: generated.answer, sources: finalSources };
}
