import { ChunkModel } from "../models/chunk.model";
import { EMBEDDING_DIMENSIONS, VECTOR_INDEX_NAME } from "../config";

interface SearchIndexField {
  type?: string;
  path?: string;
  numDimensions?: number;
  similarity?: string;
}

interface SearchIndexInfo {
  name?: string;
  status?: string;
  queryable?: boolean;
  latestDefinition?: {
    fields?: SearchIndexField[];
  };
}

export interface VectorIndexCheckResult {
  exists: boolean;
  queryable: boolean;
  status: string;
  created?: boolean;
  warnings: string[];
}

export async function ensureVectorSearchIndex(): Promise<VectorIndexCheckResult> {
  const collection = ChunkModel.collection;
  const existing = (await collection.listSearchIndexes(VECTOR_INDEX_NAME).toArray()) as SearchIndexInfo[];
  const idx = existing.find((item) => item.name === VECTOR_INDEX_NAME);

  if (!idx) {
    console.warn(`[vectorIndex] "${VECTOR_INDEX_NAME}" not found on ${collection.collectionName}; creating it...`);
    await collection.createSearchIndex({
      name: VECTOR_INDEX_NAME,
      type: "vectorSearch",
      definition: {
        fields: [
          {
            type: "vector",
            path: "embedding",
            numDimensions: EMBEDDING_DIMENSIONS,
            similarity: "cosine",
          },
          {
            type: "filter",
            path: "userId",
          },
        ],
      },
    });
    console.log(`[vectorIndex] Created "${VECTOR_INDEX_NAME}" on ${collection.collectionName} (${EMBEDDING_DIMENSIONS}d cosine, filter: userId)`);
    return {
      exists: true,
      queryable: false,
      status: "BUILDING",
      created: true,
      warnings: [],
    };
  }

  const warnings: string[] = [];
  const fields = idx.latestDefinition?.fields ?? [];
  const vectorField = fields.find((f) => f.type === "vector" && f.path === "embedding");
  const userFilterField = fields.find((f) => f.type === "filter" && f.path === "userId");

  if (!vectorField) {
    warnings.push(`Missing vector field "embedding" in index "${VECTOR_INDEX_NAME}".`);
  } else if (vectorField.numDimensions !== EMBEDDING_DIMENSIONS) {
    warnings.push(
      `Vector dimension mismatch in "${VECTOR_INDEX_NAME}": index has ${vectorField.numDimensions}, expected ${EMBEDDING_DIMENSIONS}.`
    );
  }

  if (!userFilterField) {
    warnings.push(`Missing filter field "userId" in index "${VECTOR_INDEX_NAME}"; user-isolated $vectorSearch queries will fail.`);
  }

  if (warnings.length > 0) {
    console.warn(`[vectorIndex] Configuration warnings for "${VECTOR_INDEX_NAME}":`, warnings.join(" "));
  } else {
    console.log(
      `[vectorIndex] "${VECTOR_INDEX_NAME}" verified (status=${idx.status ?? "unknown"}, queryable=${Boolean(idx.queryable)})`
    );
  }

  return {
    exists: true,
    queryable: Boolean(idx.queryable),
    status: idx.status ?? "UNKNOWN",
    warnings,
  };
}
