"use strict";

const { buildDigest } = require("./xlist");

const KILO_URL = "https://ai-gateway.kilo.ai/api/v1/chat/completions";
const MODEL = process.env.KILO_MODEL || "kilo-auto/free";
const FALLBACK_MODEL = process.env.KILO_FALLBACK_MODEL || "reflection/beam-contributor";
const ON_VERCEL = Boolean(process.env.VERCEL);
const PRIMARY_TIMEOUT = Number(
  process.env.KILO_TIMEOUT_MS || (ON_VERCEL ? 42000 : 180000)
);
const FALLBACK_TIMEOUT = Number(
  process.env.KILO_FALLBACK_TIMEOUT_MS || (ON_VERCEL ? 13000 : 90000)
);
const MAX_TOKENS = Number(process.env.KILO_MAX_TOKENS || 12000);
const FALLBACK_MAX_TOKENS = Number(process.env.KILO_FALLBACK_MAX_TOKENS || 5000);
const CACHE_TTL = 30 * 60 * 1000;
const DIGEST_TTL = 120 * 1000;

const digestCache = new Map();
const digestInflight = new Map();
const cache = new Map();
const lastGood = new Map();
const inflight = new Map();

function clean(value) {
  return String(value == null ? "" : value)
    .replace(/\r/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function oneLine(value, max) {
  return clean(value).replace(/\s+/g, " ").slice(0, max || 400).trim();
}

function stripRetweetPrefix(text) {
  return String(text || "").replace(/^RT @[A-Za-z0-9_]+:\s*/, "");
}

async function getDigest(listId, hours) {
  const key = `${listId}:${hours}`;
  const cached = digestCache.get(key);
  if (cached && Date.now() - cached.at < DIGEST_TTL) return cached.data;

  let pending = digestInflight.get(key);
  if (!pending) {
    pending = buildDigest({ listId, hours })
      .then((data) => {
        digestCache.set(key, { at: Date.now(), data });
        return data;
      })
      .finally(() => digestInflight.delete(key));
    digestInflight.set(key, pending);
  }
  return pending;
}

function collectPosts(data, windowHours) {
  const cutoff = Date.now() - windowHours * 3600 * 1000;
  const all = [
    ...(data.posts || []).map((post) => ({ post, kind: post.is_self_reply ? "thread" : "post" })),
    ...(data.replies || []).map((post) => ({ post, kind: "reply" })),
    ...(data.reposts || []).map((post) => ({ post, kind: "repost" })),
  ]
    .filter(({ post }) => Date.parse(post.created_at) >= cutoff)
    .sort((a, b) => Date.parse(b.post.created_at) - Date.parse(a.post.created_at));

  const seen = new Set();
  const picked = [];
  for (const item of all) {
    const { post, kind } = item;
    const retweet = post.retweet_of || {};
    const author = kind === "repost" ? retweet.handle || post.author.handle : post.author.handle;
    const text = oneLine(kind === "repost" ? retweet.text || stripRetweetPrefix(post.text) : post.text, 420);
    if (!text) continue;
    const fingerprint = `${author}:${text.toLowerCase().replace(/https?:\/\/\S+/g, "").slice(0, 160)}`;
    if (seen.has(fingerprint)) continue;
    seen.add(fingerprint);
    const stamp = new Date(post.created_at);
    const label = stamp.toISOString().slice(5, 16).replace("T", " ") + " UTC";
    const via = kind === "repost" ? `reposted by @${post.author.handle}` : kind;
    picked.push(`@${author} [${via} · ${label}] ${text}`);
    if (picked.length >= 200) break;
  }
  return { lines: picked, total: all.length };
}

function buildPrompt(data, windowHours, collected) {
  const now = new Date();
  const start = new Date(now.getTime() - windowHours * 3600 * 1000);
  const listName = (data.list && data.list.name) || "the list";
  const system = [
    "You are a precise news editor writing a briefing from public X/Twitter posts.",
    "Use ONLY facts stated in the posts. Never invent products, numbers, dates, or quotes.",
    "If posts disagree, say so plainly instead of picking a winner.",
    "Mention the relevant @handles inline and spell them exactly as given.",
    "No hype, no speculation, no markdown headings, no code fences.",
    "Return valid JSON only.",
  ].join(" ");
  const user = [
    `List: ${listName}.`,
    `Window: ${start.toISOString()} to ${now.toISOString()} (${windowHours}h maximum).`,
    `${collected.lines.length} unique posts / reposts / replies are included below, newest first.`,
    "",
    "Write a compact news briefing that covers the whole window:",
    "- headline: one line, under 90 characters, naming the single biggest development.",
    "- bullets: 4 or 5 bullets, one sentence each, max 26 words per bullet. Group related posts by theme. Lead with concrete releases, benchmarks, product changes, funding, or policy. Include handles.",
    "- bottom_line: one sentence that captures the overall state of play.",
    "",
    'Return exactly this JSON shape: {"headline":"...","bullets":["...","..."],"bottom_line":"..."}',
    "Do not wrap the JSON in code fences. Do not add any other keys.",
    "",
    "POSTS:",
    ...collected.lines,
  ].join("\n");

  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

function toText(value) {
  if (value == null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "object") {
    return value.text || value.point || value.bullet || value.content || "";
  }
  return String(value);
}

function cleanOutput(value) {
  return clean(toText(value))
    .replace(/```[a-z]*/gi, "")
    .replace(/\*\*/g, "")
    .replace(/^[-•*]\s+/, "")
    .trim();
}

function parseBrief(content) {
  const text = String(content || "").trim();
  let parsed = null;
  const first = text.indexOf("{");
  const last = text.lastIndexOf("}");
  if (first >= 0 && last > first) {
    try {
      parsed = JSON.parse(text.slice(first, last + 1));
    } catch {
      parsed = null;
    }
  }

  if (parsed && typeof parsed === "object") {
    const headline = cleanOutput(parsed.headline || parsed.title).slice(0, 160);
    const rawBullets = Array.isArray(parsed.bullets)
      ? parsed.bullets
      : Array.isArray(parsed.points)
        ? parsed.points
        : [];
    const bullets = rawBullets.map(cleanOutput).filter(Boolean).slice(0, 7);
    const bottom = cleanOutput(parsed.bottom_line || parsed.bottomLine || parsed.takeaway);
    if (bullets.length) return { headline, bullets, bottom_line: bottom };
  }

  const lines = text
    .replace(/```[a-z]*/gi, "")
    .split(/\n+/)
    .map((line) => line.replace(/^\s*(?:[-•*]|\d+[.)])\s+/, "").trim())
    .filter(Boolean);
  if (!lines.length) throw new Error("Kilo returned an empty briefing");

  const headline = cleanOutput(lines[0]).slice(0, 160);
  const bottomLine = lines.length > 2 ? cleanOutput(lines[lines.length - 1]) : "";
  const bullets = lines
    .slice(1, bottomLine ? -1 : undefined)
    .map(cleanOutput)
    .filter(Boolean)
    .slice(0, 6);

  if (!bullets.length) throw new Error("Kilo returned no usable bullet points");
  return { headline, bullets, bottom_line: bottomLine };
}

async function callKilo(messages, options) {
  const model = (options && options.model) || MODEL;
  const timeout = Number(options && options.timeout) || PRIMARY_TIMEOUT;
  const maxTokens = Number(options && options.maxTokens) || 3000;
  const reasoning = options && options.reasoning;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const body = {
      model,
      messages,
      max_tokens: maxTokens,
      temperature: 0.25,
    };
    if (reasoning) body.reasoning = reasoning;
    const response = await fetch(KILO_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "User-Agent": "x-list-pulse/1.0",
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const raw = await response.text();
    let payload;
    try {
      payload = JSON.parse(raw);
    } catch {
      throw new Error(`Kilo returned HTTP ${response.status}: ${raw.slice(0, 200)}`);
    }
    if (!response.ok) {
      let detail =
        (payload.error && (payload.error.message || payload.error.code)) ||
        payload.message ||
        JSON.stringify(payload).slice(0, 200);
      if (response.status === 429) {
        detail =
          "Kilo free limit reached for this server (HTTP 429). Use the key field in the briefing card to generate it with your own free key.";
      }
      throw new Error(`Kilo HTTP ${response.status}: ${detail}`);
    }
    const choice = (payload.choices && payload.choices[0]) || {};
    const content = choice.message && choice.message.content;
    if (!content) {
      const finish = choice.finish_reason || "unknown";
      throw new Error(`${payload.model || model} returned no text (finish: ${finish})`);
    }
    return {
      content,
      model: payload.model || model,
      usage: payload.usage || null,
    };
  } catch (error) {
    if (error.name === "AbortError") {
      throw new Error(`${model} took too long to answer`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function normalizeForClient(payload, listId, windowHours) {
  return {
    ok: true,
    source: "kilo",
    list: payload.list || { id: listId },
    model: payload.model || MODEL,
    route: payload.route || "auto",
    summary: payload.summary,
    generated_at: payload.generated_at,
    window_hours: windowHours,
    post_count: payload.post_count,
    coverage_hours: payload.coverage_hours,
    cached: Boolean(payload.cached),
    stale: Boolean(payload.stale),
    warning: payload.warning || null,
  };
}

async function buildBrief(options) {
  const listId = (options && options.listId) || process.env.X_LIST_ID || "2123123840767439066";
  const windowHours = Math.min(72, Math.max(24, Number(options && options.hours) || 72));
  const bucket = Math.floor(Date.now() / CACHE_TTL);
  const key = `${listId}:${windowHours}:${bucket}`;

  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL) {
    return normalizeForClient({ ...cached.data, cached: true }, listId, windowHours);
  }

  let pending = inflight.get(key);
  if (!pending) {
    pending = (async () => {
      const data = await getDigest(listId, windowHours);
      const collected = collectPosts(data, windowHours);

      if (!collected.lines.length) {
        return {
          ok: true,
          source: "kilo",
          list: data.list,
          model: null,
          summary: {
            headline: "No posts in this window",
            bullets: ["The list has been quiet for the selected time window."],
            bottom_line: "Nothing to brief yet.",
          },
          generated_at: new Date().toISOString(),
          post_count: 0,
          coverage_hours: data.coverage_hours || 0,
        };
      }

      const messages = buildPrompt(data, windowHours, collected);
      const attempts = [
        {
          model: MODEL,
          timeout: PRIMARY_TIMEOUT,
          maxTokens: MAX_TOKENS,
          reasoning: { effort: "low" },
        },
        {
          model: FALLBACK_MODEL,
          timeout: FALLBACK_TIMEOUT,
          maxTokens: FALLBACK_MAX_TOKENS,
          reasoning: { enabled: false },
        },
      ];
      let result = null;
      let summary = null;
      let lastError = null;
      for (const attempt of attempts) {
        try {
          result = await callKilo(messages, attempt);
          summary = parseBrief(result.content);
          break;
        } catch (error) {
          lastError = error;
          console.warn("briefing attempt failed:", attempt.model, String(error.message || error).slice(0, 160));
        }
      }
      if (!result || !summary) throw lastError || new Error("Kilo returned no briefing");
      return {
        ok: true,
        source: "kilo",
        list: data.list,
        model: result.model,
        route: result.model === FALLBACK_MODEL ? "fallback" : "auto",
        summary,
        generated_at: new Date().toISOString(),
        post_count: collected.lines.length,
        coverage_hours: data.coverage_hours || 0,
        usage: result.usage,
      };
    })().finally(() => inflight.delete(key));
    inflight.set(key, pending);
  }

  try {
    const data = await pending;
    cache.set(key, { at: Date.now(), data });
    lastGood.set(listId, { at: Date.now(), data });
    return normalizeForClient(data, listId, windowHours);
  } catch (error) {
    const fallback = lastGood.get(listId);
    if (fallback) {
      return normalizeForClient(
        {
          ...fallback.data,
          cached: true,
          stale: true,
          warning: `Could not refresh the briefing: ${String(error.message || error).slice(0, 180)}`,
        },
        listId,
        windowHours
      );
    }
    throw error;
  }
}

module.exports = { buildBrief, parseBrief, collectPosts };
