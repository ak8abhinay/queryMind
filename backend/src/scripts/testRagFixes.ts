import assert from "node:assert/strict";
import crypto from "node:crypto";
import express from "express";
import cookieParser from "cookie-parser";
import mongoose from "mongoose";
import routes from "../routes";
import { MONGO_URL, VECTOR_INDEX_NAME } from "../config";
import { UserModel } from "../models/user.model";
import { ContentModel } from "../models/content.model";
import { ChunkModel } from "../models/chunk.model";
import { ensureVectorSearchIndex } from "../services/vectorIndex.service";
import { extractCitedIndices } from "../services/chat.service";
import { extractText, TextExtractionError } from "../services/textExtraction.service";
import { syncContent, syncPendingContent } from "../services/brainSync.service";

function buildTextPdf(lines: string[]): Buffer {
  const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  const textOps = lines
    .map((l, i) => `${i === 0 ? "72 740 Td" : "0 -16 Td"} (${esc(l)}) Tj`)
    .join("\n");
  const stream = `BT\n/F1 11 Tf\n${textOps}\nET\n`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}endstream`,
  ];
  let body = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(body, "latin1"));
    body += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(body, "latin1");
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    body += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
}

async function apiReq(
  baseUrl: string,
  method: string,
  pathName: string,
  opts: { cookie?: string; body?: unknown; formData?: FormData } = {}
) {
  const headers: Record<string, string> = {};
  if (opts.cookie) headers["Cookie"] = opts.cookie;
  let reqBody: BodyInit | undefined;
  if (opts.formData) {
    reqBody = opts.formData;
  } else if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    reqBody = JSON.stringify(opts.body);
  }
  const res = await fetch(`${baseUrl}${pathName}`, {
    method,
    headers,
    ...(reqBody !== undefined ? { body: reqBody } : {}),
    signal: AbortSignal.timeout(90_000),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, any>;
  return { status: res.status, json, setCookie: res.headers.get("set-cookie") };
}

function makePdfForm(title: string, filename: string, pdfBuf: Buffer): FormData {
  const fd = new FormData();
  fd.append("type", "document");
  fd.append("title", title);
  fd.append("file", new Blob([new Uint8Array(pdfBuf)], { type: "application/pdf" }), filename);
  return fd;
}

async function main() {
  const runId = crypto.randomBytes(3).toString("hex");
  const createdUsers: mongoose.Types.ObjectId[] = [];
  await mongoose.connect(MONGO_URL, { serverSelectionTimeoutMS: 10_000 });
  await ContentModel.init();
  const idxInfo = await ensureVectorSearchIndex();
  console.log("Vector index:", idxInfo);

  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use("/api/v1", routes);
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("Failed to bind test server");
  const baseUrl = `http://127.0.0.1:${addr.port}/api/v1`;

  try {
    // ------------------------------------------------------------------
    // TEST 3A: Unit test citation format extraction ([1], [Source 1], invalid)
    // ------------------------------------------------------------------
    assert.deepEqual(extractCitedIndices("Port is 8443 [1].", 3), [1]);
    assert.deepEqual(extractCitedIndices("Prefix is FALCON-909 [Source 1].", 3), [1]);
    assert.deepEqual(extractCitedIndices("Facts [Source 1, 2] and [3] ignoring [99] and [Title: X].", 3), [1, 2, 3]);
    assert.deepEqual(extractCitedIndices("Bogus [0] and [42].", 3), []);
    console.log("PASS [3A]: extractCitedIndices supports [N], [Source N], multi-citations, and filters invalid indices");

    // ------------------------------------------------------------------
    // TEST 5: Small < 1KB PDF reliability + corrupt PDF rejection
    // ------------------------------------------------------------------
    const tinyPdf = buildTextPdf([
      "Tiny PDF Compliance Spec",
      "Backup generator fuel reserve lasts 72 hours.",
    ]);
    assert(tinyPdf.length < 1024, `Expected tiny PDF < 1024 bytes, got ${tinyPdf.length}`);
    const tinyExtracted = await extractText("tiny.pdf", tinyPdf);
    assert(tinyExtracted.includes("72 hours"), `Unexpected tiny PDF text: ${tinyExtracted}`);

    const corrupt1 = Buffer.from("%PDF-1.4\ngarbage\n%%EOF\n", "latin1");
    const corrupt2 = Buffer.from(
      "%PDF-1.4\n1 0 obj\n<< /Bad >>\nendobj\nxref\n0 2\n0000000000 65535 f \n0000000999 00000 n \ntrailer\n<< /Size 2 /Root 1 0 R >>\nstartxref\n38\n%%EOF\n",
      "latin1"
    );
    await assert.rejects(() => extractText("bad1.pdf", corrupt1), TextExtractionError);
    await assert.rejects(() => extractText("bad2.pdf", corrupt2), TextExtractionError);
    await assert.rejects(() => extractText("notpdf.pdf", Buffer.from("plain text")), TextExtractionError);
    console.log(`PASS [5]: Tiny ${tinyPdf.length}-byte PDF extracted cleanly; 3 corrupt PDFs rejected with TextExtractionError`);

    // ------------------------------------------------------------------
    // Auth User A and User B
    // ------------------------------------------------------------------
    const uA = `fix_a_${runId}`;
    const uB = `fix_b_${runId}`;
    const pw = "Pass123456!";
    assert.equal((await apiReq(baseUrl, "POST", "/signup", { body: { username: uA, password: pw } })).status, 200);
    assert.equal((await apiReq(baseUrl, "POST", "/signup", { body: { username: uB, password: pw } })).status, 200);
    const sA = await apiReq(baseUrl, "POST", "/signin", { body: { username: uA, password: pw } });
    const sB = await apiReq(baseUrl, "POST", "/signin", { body: { username: uB, password: pw } });
    const cA = sA.setCookie!.split(";")[0]!;
    const cB = sB.setCookie!.split(";")[0]!;
    const userA = (await UserModel.findOne({ username: uA }))!;
    const userB = (await UserModel.findOne({ username: uB }))!;
    createdUsers.push(userA._id, userB._id);

    // ------------------------------------------------------------------
    // TEST 1: Duplicate document uploads (sequential, concurrent, cross-user)
    // ------------------------------------------------------------------
    const cryoPdf = buildTextPdf([
      "Cryo Cold Storage Policy",
      "Liquid helium tanks must remain below 4.2 Kelvin during transit.",
      "Pressure relief valves are inspected every 30 days by safety engineering.",
    ]);
    const gatewayPdf = buildTextPdf([
      "Orbital Gateway Architecture",
      "The telemetry gateway listens on TCP port 8443 using mTLS certificates.",
      "Heartbeat packets are dispatched every 15 seconds to the ground relay.",
    ]);

    const seq1 = await apiReq(baseUrl, "POST", "/content", { cookie: cA, formData: makePdfForm("Cryo Storage Policy", "cryo.pdf", cryoPdf) });
    const seq2 = await apiReq(baseUrl, "POST", "/content", { cookie: cA, formData: makePdfForm("Cryo Storage Policy", "cryo.pdf", cryoPdf) });
    assert.equal(seq1.status, 201);
    assert.equal(seq1.json.deduplicated, false);
    assert.equal(seq2.status, 200);
    assert.equal(seq2.json.deduplicated, true);
    assert.equal(seq2.json.content._id, seq1.json.content._id);

    // Concurrent duplicate upload for User A
    const conc = await Promise.all([
      apiReq(baseUrl, "POST", "/content", { cookie: cA, formData: makePdfForm("Orbital Gateway Spec", "gateway.pdf", gatewayPdf) }),
      apiReq(baseUrl, "POST", "/content", { cookie: cA, formData: makePdfForm("Orbital Gateway Spec", "gateway.pdf", gatewayPdf) }),
      apiReq(baseUrl, "POST", "/content", { cookie: cA, formData: makePdfForm("Orbital Gateway Spec", "gateway.pdf", gatewayPdf) }),
    ]);
    const concStatuses = conc.map((r) => r.status).sort();
    assert.deepEqual(concStatuses, [200, 200, 201], `Expected [200, 200, 201], got ${JSON.stringify(concStatuses)}`);
    const gatewayIds = new Set(conc.map((r) => r.json.content._id));
    assert.equal(gatewayIds.size, 1, "Concurrent duplicate uploads must map to a single Content record");

    // Cross-user upload of identical cryo.pdf MUST NOT deduplicate across users
    const userBCryo = await apiReq(baseUrl, "POST", "/content", { cookie: cB, formData: makePdfForm("User B Cryo Copy", "cryo.pdf", cryoPdf) });
    assert.equal(userBCryo.status, 201);
    assert.equal(userBCryo.json.deduplicated, false);
    assert.notEqual(userBCryo.json.content._id, seq1.json.content._id);

    const aContentCount = await ContentModel.countDocuments({ userId: userA._id });
    const aChunkCount = await ChunkModel.countDocuments({ userId: userA._id });
    assert.equal(aContentCount, 2);
    assert.equal(aChunkCount, 2);
    console.log("PASS [1]: User-scoped sequential & concurrent file deduplication verified; cross-user upload kept separate");

    // Wait for Atlas Vector Search indexing
    await new Promise((r) => setTimeout(r, 8000));

    // ------------------------------------------------------------------
    // TEST 2 & 3B: Grounded citations + NO sources on unsupported/no-context answers
    // ------------------------------------------------------------------
    const singleAsk = await apiReq(baseUrl, "POST", "/brain/ask", {
      cookie: cA,
      body: { question: "What TCP port does the orbital telemetry gateway use and how often are heartbeats sent?" },
    });
    assert.equal(singleAsk.status, 200);
    console.log("Single PDF Ask:", singleAsk.json);
    assert(singleAsk.json.answer.includes("8443") && singleAsk.json.answer.includes("15"));
    assert.equal(singleAsk.json.sources.length, 1);
    assert.equal(singleAsk.json.sources[0].title, "Orbital Gateway Spec");

    const multiAsk = await apiReq(baseUrl, "POST", "/brain/ask", {
      cookie: cA,
      body: { question: "What port does Orbital Gateway use, and below what temperature must liquid helium tanks remain?" },
    });
    assert.equal(multiAsk.status, 200);
    console.log("Multi PDF Ask:", multiAsk.json);
    assert(multiAsk.json.answer.includes("8443") && multiAsk.json.answer.includes("4.2"));
    assert.equal(multiAsk.json.sources.length, 2);

    // Query intentionally overlapping "orbital telemetry gateway" terms so vector search scores >= 0.76,
    // asking for a detail NOT present in the PDF -> must return answerable=false and sources: []!
    const nearMissAsk = await apiReq(baseUrl, "POST", "/brain/ask", {
      cookie: cA,
      body: { question: "What is the backup battery voltage and vendor model of the orbital telemetry gateway?" },
    });
    assert.equal(nearMissAsk.status, 200);
    console.log("Near-miss unsupported Ask:", nearMissAsk.json);
    assert.deepEqual(nearMissAsk.json.sources, [], "Unsupported near-miss answer MUST return empty sources[]");

    console.log("PASS [2 & 3B]: Grounded single/multi-PDF citations verified; unsupported near-miss returned sources=[]");

    // ------------------------------------------------------------------
    // TEST 4: Legacy embedding migration (no re-embed solely for L2 norm)
    // ------------------------------------------------------------------
    const legacyDoc = await ContentModel.create({
      type: "note",
      title: "Legacy Note",
      rawText: "Legacy Note content created before v2 metadata.",
      userId: userB._id,
    });
    const rawUnnormalized = Array.from({ length: 768 }, () => 0.58 / Math.sqrt(768));
    const legacyChunk = await ChunkModel.create({
      contentId: legacyDoc._id,
      userId: userB._id,
      text: "Legacy Note\n\nLegacy Note content created before v2 metadata.",
      chunkIndex: 0,
      embedding: rawUnnormalized,
      createdAt: new Date(Date.now() + 5000),
    });

    const mig1 = await syncPendingContent(userB._id.toString());
    console.log("Legacy migration pass 1:", mig1);
    assert.equal(mig1.synced, 0, "Compatible 768d legacy chunk must NOT be re-embedded");
    assert.equal(mig1.metadataBackfilled, 1, "Expected metadata backfill without re-embedding");
    const afterBackfill = await ChunkModel.findById(legacyChunk._id);
    assert(afterBackfill && afterBackfill.embedding);
    assert(Math.abs(afterBackfill.embedding[0]! - rawUnnormalized[0]!) < 1e-12, "Original vector must remain untouched");
    assert.equal(afterBackfill.embeddingModel, "gemini-embedding-001");

    const mig2 = await syncPendingContent(userB._id.toString());
    assert.equal(mig2.synced, 0);
    assert.equal(mig2.metadataBackfilled, 0);

    // Incompatible 384d chunk MUST trigger re-embed
    const badDimDoc = await ContentModel.create({
      type: "note",
      title: "Old Dim Note",
      rawText: "Old 384-dim chunk requiring migration.",
      userId: userB._id,
    });
    await ChunkModel.create({
      contentId: badDimDoc._id,
      userId: userB._id,
      text: "Old 384-dim chunk",
      chunkIndex: 0,
      embedding: Array.from({ length: 384 }, () => 0.01),
      createdAt: new Date(Date.now() + 5000),
    });
    const mig3 = await syncPendingContent(userB._id.toString());
    console.log("Incompatible dim migration:", mig3);
    assert.equal(mig3.synced, 1);
    const fixedChunks = await ChunkModel.find({ contentId: badDimDoc._id });
    assert.equal(fixedChunks[0]?.embedding?.length, 768);
    console.log("PASS [4]: Legacy 768d unnormalized chunk preserved (0 Gemini calls); 384d incompatible chunk migrated to 768d");

    // ------------------------------------------------------------------
    // TEST 6: Sync reliability on failed embedding & failed chunk insertion
    // ------------------------------------------------------------------
    const gatewayDoc = (await ContentModel.findById(conc[0]!.json.content._id))!;
    const beforeFail = await ChunkModel.find({ contentId: gatewayDoc._id });
    assert.equal(beforeFail.length, 1);
    const origSyncId = beforeFail[0]!.syncId;

    await assert.rejects(
      () =>
        syncContent(gatewayDoc, {
          embedFn: async () => {
            throw new Error("Simulated Gemini 503 failure");
          },
        }),
      /Simulated Gemini 503 failure/
    );
    const afterEmbedFail = await ChunkModel.find({ contentId: gatewayDoc._id });
    assert.equal(afterEmbedFail.length, 1);
    assert.equal(afterEmbedFail[0]!.syncId, origSyncId, "Old chunk must remain intact on failed embedding");

    await assert.rejects(
      () =>
        syncContent(gatewayDoc, {
          insertChunksFn: async () => {
            throw new Error("Simulated MongoDB insertMany failure");
          },
        }),
      /Simulated MongoDB insertMany failure/
    );
    const afterInsertFail = await ChunkModel.find({ contentId: gatewayDoc._id });
    assert.equal(afterInsertFail.length, 1);
    assert.equal(afterInsertFail[0]!.syncId, origSyncId, "Old chunk must remain intact on failed chunk insertion");

    console.log("PASS [6]: Failed embedding and failed chunk insertion both preserve existing chunks intact");
    console.log("\nALL REGRESSION & E2E FIX TESTS PASSED!");
  } finally {
    const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db!, { bucketName: "uploads" });
    for (const uid of createdUsers) {
      const docs = await ContentModel.find({ userId: uid });
      for (const d of docs) {
        if (d.fileId) await bucket.delete(new mongoose.Types.ObjectId(d.fileId)).catch(() => {});
      }
      await ChunkModel.deleteMany({ userId: uid });
      await ContentModel.deleteMany({ userId: uid });
      await UserModel.deleteOne({ _id: uid });
    }
    await new Promise((r) => server.close(r));
    await mongoose.disconnect();
    console.log(`Cleanup complete (index=${VECTOR_INDEX_NAME}).`);
  }
}

main().catch((err) => {
  console.error("TEST SUITE FAILED:", err);
  process.exit(1);
});
