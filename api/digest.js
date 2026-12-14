"use strict";

const { buildDigest } = require("../lib/xlist");

const CACHE_TTL = 120 * 1000;
const cache = new Map();
const inflight = new Map();

function json(res, status, payload) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Cache-Control", "public, s-maxage=120, stale-while-revalidate=600");
  res.end(JSON.stringify(payload));
}

module.exports = async function handler(req, res) {
  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    return res.end();
  }
  if (req.method !== "GET") {
    return json(res, 405, { ok: false, error: "method not allowed" });
  }

  let params;
  try {
    params = new URL(req.url, "http://localhost").searchParams;
  } catch {
    params = new URLSearchParams();
  }

  const listId = process.env.X_LIST_ID || "2123123840767439066";
  const hours = Math.min(120, Math.max(6, Number(params.get("hours")) || 96));
  const key = `${listId}:${hours}`;

  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL) {
    res.setHeader("X-Cache", "HIT");
    return json(res, 200, { ...cached.data, cached: true });
  }

  try {
    let pending = inflight.get(key);
    if (!pending) {
      pending = buildDigest({ listId, hours }).finally(() =>
        inflight.delete(key)
      );
      inflight.set(key, pending);
    }
    const data = await pending;
    cache.set(key, { at: Date.now(), data });
    res.setHeader("X-Cache", "MISS");
    return json(res, 200, data);
  } catch (error) {
    console.error("digest failed:", error);
    return json(res, 502, {
      ok: false,
      error: "could not build the list digest",
      detail: String(error.message || error).slice(0, 300),
    });
  }
};
