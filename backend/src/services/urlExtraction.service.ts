import dns from "node:dns/promises";
import net from "node:net";

const FETCH_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 1_500_000;
const MAX_EXTRACTED_CHARS = 50_000;
const USER_AGENT = "QueryMindBot/1.0 (+https://github.com/queryMind)";

export interface UrlExtractionResult {
  text: string;
  fetched: boolean;
  note?: string;
}

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split(".").map(Number);
    const a = parts[0] ?? 0;
    const b = parts[1] ?? 0;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const normalized = ip.toLowerCase();
    if (normalized === "::1" || normalized === "::") return true;
    if (normalized.startsWith("fc") || normalized.startsWith("fd")) return true;
    if (normalized.startsWith("fe80")) return true;
    if (normalized.startsWith("::ffff:")) {
      return isPrivateIp(normalized.slice("::ffff:".length));
    }
  }
  return false;
}

async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  const url = new URL(rawUrl);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Only http and https URLs are supported");
  }
  const host = url.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    throw new Error("Local or internal hostnames are not allowed");
  }
  if (net.isIP(host) && isPrivateIp(host)) {
    throw new Error("Private IP addresses are not allowed");
  }

  try {
    const resolved = await dns.lookup(host, { all: true });
    if (resolved.some((r) => isPrivateIp(r.address))) {
      throw new Error("URL resolves to a private network address");
    }
  } catch (err) {
    if (err instanceof Error && /private network|not allowed/i.test(err.message)) {
      throw err;
    }
    // Let fetch surface DNS errors cleanly if lookup fails transiently
  }

  return url;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function cleanText(raw: string): string {
  return decodeHtmlEntities(raw)
    .replace(/\u0000/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_EXTRACTED_CHARS);
}

function htmlToReadableText(html: string): { title?: string; description?: string; body: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch?.[1] ? cleanText(titleMatch[1].replace(/<[^>]+>/g, "")) : undefined;

  const descMatch =
    html.match(/<meta[^>]+(?:name=["']description["']|property=["']og:description["'])[^>]+content=["']([\s\S]*?)["'][^>]*>/i) ??
    html.match(/<meta[^>]+content=["']([\s\S]*?)["'][^>]+(?:name=["']description["']|property=["']og:description["'])[^>]*>/i);
  const description = descMatch?.[1] ? cleanText(descMatch[1]) : undefined;

  const articleMatch = html.match(/<article[^>]*>([\s\S]*?)<\/article>/i);
  const mainMatch = html.match(/<main[^>]*>([\s\S]*?)<\/main>/i);
  const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);

  const candidateHtml =
    (articleMatch?.[1] && articleMatch[1].length > 300 ? articleMatch[1] : undefined) ??
    (mainMatch?.[1] && mainMatch[1].length > 300 ? mainMatch[1] : undefined) ??
    bodyMatch?.[1] ??
    html;

  const stripped = candidateHtml
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<nav[\s\S]*?<\/nav>/gi, " ")
    .replace(/<footer[\s\S]*?<\/footer>/gi, " ")
    .replace(/<\/(p|div|li|h[1-6]|tr|section|blockquote|br)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ");

  return {
    ...(title ? { title } : {}),
    ...(description ? { description } : {}),
    body: cleanText(stripped),
  };
}

async function fetchTextWithLimit(url: string, headers: Record<string, string> = {}): Promise<{ text: string; contentType: string }> {
  const res = await fetch(url, {
    headers: {
      "User-Agent": USER_AGENT,
      Accept: "text/html,application/xhtml+xml,application/json,text/plain;q=0.9,*/*;q=0.5",
      ...headers,
    },
    redirect: "follow",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }

  const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
  if (
    contentType &&
    !contentType.includes("text/") &&
    !contentType.includes("html") &&
    !contentType.includes("json") &&
    !contentType.includes("xml")
  ) {
    throw new Error(`Unsupported content-type: ${contentType}`);
  }

  const buf = Buffer.from(await res.arrayBuffer());
  const limited = buf.length > MAX_RESPONSE_BYTES ? buf.subarray(0, MAX_RESPONSE_BYTES) : buf;
  return { text: limited.toString("utf-8"), contentType };
}

function extractYouTubeVideoId(url: URL): string | null {
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (host === "youtu.be") {
    return url.pathname.split("/").filter(Boolean)[0] ?? null;
  }
  if (host === "youtube.com" || host === "m.youtube.com") {
    const v = url.searchParams.get("v");
    if (v) return v;
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts[0] === "shorts" || parts[0] === "embed" || parts[0] === "live") {
      return parts[1] ?? null;
    }
  }
  return null;
}

function extractBalancedJson(source: string, marker: string): string | null {
  const idx = source.indexOf(marker);
  if (idx === -1) return null;
  const start = source.indexOf("{", idx + marker.length);
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < source.length; i++) {
    const ch = source[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) {
        return source.slice(start, i + 1);
      }
    }
  }
  return null;
}

async function extractYouTubeContent(url: URL): Promise<UrlExtractionResult> {
  const videoId = extractYouTubeVideoId(url);
  if (!videoId) {
    return extractWebPageContent(url.toString());
  }

  const watchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
  try {
    const { text: html } = await fetchTextWithLimit(watchUrl, {
      "Accept-Language": "en-US,en;q=0.9",
    });

    const parts: string[] = [];
    const playerJsonRaw = extractBalancedJson(html, "ytInitialPlayerResponse =");
    if (playerJsonRaw) {
      try {
        const player = JSON.parse(playerJsonRaw) as {
          videoDetails?: { title?: string; author?: string; shortDescription?: string };
          captions?: {
            playerCaptionsTracklistRenderer?: {
              captionTracks?: { baseUrl?: string; languageCode?: string }[];
            };
          };
        };

        if (player.videoDetails?.title) parts.push(`Video Title: ${player.videoDetails.title}`);
        if (player.videoDetails?.author) parts.push(`Channel: ${player.videoDetails.author}`);
        if (player.videoDetails?.shortDescription) {
          parts.push(`Video Description:\n${player.videoDetails.shortDescription}`);
        }

        const tracks = player.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
        const preferredTrack =
          tracks.find((t) => t.languageCode?.startsWith("en") && t.baseUrl) ??
          tracks.find((t) => Boolean(t.baseUrl));

        if (preferredTrack?.baseUrl) {
          const { text: captionXml } = await fetchTextWithLimit(preferredTrack.baseUrl);
          const transcript = cleanText(
            captionXml
              .replace(/<\/text>/gi, " ")
              .replace(/<[^>]+>/g, " ")
          );
          if (transcript) {
            parts.push(`Transcript:\n${transcript}`);
          }
        }
      } catch {
        // Ignore malformed player JSON and fall back below
      }
    }

    if (parts.length > 0) {
      return { text: cleanText(parts.join("\n\n")), fetched: true };
    }
  } catch {
    // Fall through to oEmbed metadata fallback
  }

  try {
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`;
    const { text } = await fetchTextWithLimit(oembedUrl);
    const meta = JSON.parse(text) as { title?: string; author_name?: string };
    const summary = [
      meta.title ? `Video Title: ${meta.title}` : "",
      meta.author_name ? `Channel: ${meta.author_name}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    if (summary) {
      return {
        text: summary,
        fetched: true,
        note: "Extracted YouTube title/channel (captions unavailable).",
      };
    }
  } catch {
    // Fall back gracefully
  }

  return {
    text: "",
    fetched: false,
    note: "Could not fetch YouTube transcript or metadata; indexed title and description only.",
  };
}

async function extractTweetContent(url: URL): Promise<UrlExtractionResult> {
  try {
    const oembedUrl = `https://publish.twitter.com/oembed?url=${encodeURIComponent(url.toString())}&omit_script=true`;
    const { text } = await fetchTextWithLimit(oembedUrl);
    const data = JSON.parse(text) as { author_name?: string; html?: string };
    const tweetText = data.html ? htmlToReadableText(data.html).body : "";
    const combined = [
      data.author_name ? `Author: ${data.author_name}` : "",
      tweetText,
    ]
      .filter(Boolean)
      .join("\n\n");
    if (combined) {
      return { text: cleanText(combined), fetched: true };
    }
  } catch {
    // Fall back to direct HTML extraction
  }

  return extractWebPageContent(url.toString());
}

async function extractWebPageContent(url: string): Promise<UrlExtractionResult> {
  try {
    const { text, contentType } = await fetchTextWithLimit(url);
    if (contentType.includes("text/plain") || contentType.includes("application/json")) {
      const cleaned = cleanText(text);
      return cleaned
        ? { text: cleaned, fetched: true }
        : { text: "", fetched: false, note: "URL returned empty text." };
    }

    const parsed = htmlToReadableText(text);
    const parts = [
      parsed.title ? `Page Title: ${parsed.title}` : "",
      parsed.description ? `Meta Description: ${parsed.description}` : "",
      parsed.body,
    ].filter(Boolean);
    const combined = cleanText(parts.join("\n\n"));

    if (combined.length < 40) {
      return {
        text: combined,
        fetched: false,
        note: "Site returned minimal readable text (may require JavaScript or login).",
      };
    }

    return { text: combined, fetched: true };
  } catch (err) {
    const reason = err instanceof Error ? err.message : "Fetch failed";
    return {
      text: "",
      fetched: false,
      note: `Could not fetch URL (${reason}); indexed title and description only.`,
    };
  }
}

export async function extractUrlText(
  type: "link" | "tweet" | "youtube",
  rawUrl: string
): Promise<UrlExtractionResult> {
  let parsedUrl: URL;
  try {
    parsedUrl = await assertSafePublicUrl(rawUrl);
  } catch (err) {
    return {
      text: "",
      fetched: false,
      note: err instanceof Error ? err.message : "URL blocked for safety",
    };
  }

  if (type === "youtube") {
    return extractYouTubeContent(parsedUrl);
  }
  if (type === "tweet") {
    return extractTweetContent(parsedUrl);
  }
  return extractWebPageContent(parsedUrl.toString());
}
