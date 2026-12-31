import pdf from "pdf-parse";
import { GoogleGenAI } from "@google/genai";
import { ENABLE_GEMINI_PDF_OCR, GEMINI_API_KEY, GEMINI_CHAT_MODEL } from "../config";
import { getExtension } from "../utils/filePolicy";
import { withRetry } from "../utils/retry";

const ai = new GoogleGenAI({ apiKey: GEMINI_API_KEY });
const MIN_PDF_PARSE_BYTES = 1200; // pdf.js v1.10 read windows fail with "bad XRef entry" below ~1100 bytes

export class TextExtractionError extends Error {}

function countAlnumChars(text: string): number {
  const matches = text.match(/[\p{L}\p{N}]/gu);
  return matches ? matches.length : 0;
}

function isLikelyBinaryText(text: string): boolean {
  if (!text) return false;
  if (text.includes("\u0000")) return true;
  let controlCount = 0;
  const sampleLen = Math.min(text.length, 4096);
  for (let i = 0; i < sampleLen; i++) {
    const code = text.charCodeAt(i);
    // Allow tab (9), LF (10), CR (13), and printable chars >= 32 (excluding DEL 127)
    if ((code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 127) {
      controlCount++;
    }
  }
  return controlCount / sampleLen > 0.05;
}

function hasPdfHeader(buffer: Buffer): boolean {
  const head = buffer.subarray(0, Math.min(buffer.length, 1024)).toString("latin1");
  return head.includes("%PDF-");
}

function hasPdfTrailer(buffer: Buffer): boolean {
  const tail = buffer.subarray(Math.max(0, buffer.length - 1024)).toString("latin1");
  return tail.includes("%%EOF") && tail.includes("startxref");
}

function isolateBuffer(buffer: Buffer): Buffer {
  return buffer.byteOffset === 0 && buffer.byteLength === buffer.buffer.byteLength
    ? buffer
    : Buffer.from(Uint8Array.from(buffer).buffer);
}

async function parsePdfSafely(buffer: Buffer) {
  const isolated = isolateBuffer(buffer);
  try {
    return await pdf(isolated);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    // Work around pdf.js v1.10's 1024-byte read window failing on valid sub-1.1KB PDFs without modifying stored bytes.
    if (/bad XRef entry/i.test(msg) && isolated.length < MIN_PDF_PARSE_BYTES && hasPdfTrailer(isolated)) {
      const padded = Buffer.concat([
        isolated,
        Buffer.alloc(MIN_PDF_PARSE_BYTES - isolated.length, 0x20),
      ]);
      return await pdf(padded);
    }
    throw err;
  }
}

function isScannedOrEmptyPdfText(text: string, numPages: number): boolean {
  const alnum = countAlnumChars(text);
  if (alnum < 20) return true;
  if (numPages > 1 && alnum / numPages < 15) return true;
  return false;
}

async function extractPdfTextWithGeminiOcr(buffer: Buffer): Promise<string> {
  const response = await withRetry(
    () =>
      ai.models.generateContent({
        model: GEMINI_CHAT_MODEL,
        contents: [
          {
            role: "user",
            parts: [
              {
                inlineData: {
                  mimeType: "application/pdf",
                  data: buffer.toString("base64"),
                },
              },
              {
                text: [
                  "Extract all readable text from this PDF accurately in reading order.",
                  "Include headings, paragraphs, tables (as plain readable text), and captions.",
                  "Do not invent or summarize content.",
                  "If the document is blank or contains no readable text, reply with exactly: NO_EXTRACTABLE_TEXT",
                ].join("\n"),
              },
            ],
          },
        ],
        config: { temperature: 0 },
      }),
    { label: "geminiPdfOcr", maxAttempts: 3 }
  );

  return (response.text ?? "").replace(/\u0000/g, "").trim();
}

export async function extractText(filename: string, buffer: Buffer): Promise<string> {
  if (!buffer || buffer.length === 0) {
    throw new TextExtractionError("Uploaded file is empty");
  }

  const ext = getExtension(filename);

  if (ext === ".pdf") {
    if (!hasPdfHeader(buffer)) {
      throw new TextExtractionError("Invalid PDF file: missing PDF signature");
    }

    let parsedText = "";
    let numPages = 0;
    try {
      const parsed = await parsePdfSafely(buffer);
      parsedText = (parsed.text ?? "").replace(/\u0000/g, "").trim();
      numPages = parsed.numpages ?? 0;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/password|encrypted/i.test(msg)) {
        throw new TextExtractionError("Password-protected or encrypted PDFs are not supported");
      }
      throw new TextExtractionError("Could not read this PDF; the file may be corrupted or unsupported");
    }

    if (numPages <= 0) {
      throw new TextExtractionError("PDF contains no pages");
    }

    if (!isScannedOrEmptyPdfText(parsedText, numPages)) {
      return parsedText;
    }

    if (!ENABLE_GEMINI_PDF_OCR) {
      throw new TextExtractionError(
        "PDF contains no extractable text (it appears to be a scanned or image-only PDF)"
      );
    }

    console.info(
      `[textExtraction] PDF "${filename}" (${numPages} pages) has minimal embedded text (${countAlnumChars(
        parsedText
      )} alnum chars); attempting Gemini OCR fallback`
    );

    try {
      const ocrText = await extractPdfTextWithGeminiOcr(buffer);
      if (
        !ocrText ||
        ocrText === "NO_EXTRACTABLE_TEXT" ||
        countAlnumChars(ocrText) < 10
      ) {
        throw new TextExtractionError(
          "PDF appears to be scanned or image-only with no readable text"
        );
      }
      console.info(
        `[textExtraction] Gemini OCR extracted ${ocrText.length} chars from "${filename}"`
      );
      return ocrText;
    } catch (err) {
      if (err instanceof TextExtractionError) throw err;
      console.warn(
        `[textExtraction] Gemini OCR failed for "${filename}":`,
        err instanceof Error ? err.message : err
      );
      throw new TextExtractionError(
        "PDF contains no extractable text layer and OCR extraction failed"
      );
    }
  }

  const text = buffer.toString("utf-8");
  if (isLikelyBinaryText(text)) {
    throw new TextExtractionError(
      "Unsupported binary content; only UTF-8 text, markdown, code, and readable PDFs are supported"
    );
  }

  const cleaned = text.trim();
  if (!cleaned) {
    throw new TextExtractionError("File is empty");
  }
  return cleaned;
}
