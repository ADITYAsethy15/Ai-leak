"use strict";

const { buildBrief } = require("../lib/summary");

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function json(res, status, payload, cacheable) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader(
    "Cache-Control",
    cacheable
      ? "public, s-maxage=1800, stale-while-revalidate=1800"
      : "no-store"
  );
  res.end(JSON.stringify(payload));
}

module.exports = async function handler(req, res) {
  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    for (const [name, value] of Object.entries(CORS)) res.setHeader(name, value);
    return res.end();
  }
  if (req.method !== "GET") {
    return json(res, 405, { ok: false, error: "method not allowed" }, false);
  }

  let params;
  try {
    params = new URL(req.url, "http://localhost").searchParams;
  } catch {
    params = new URLSearchParams();
  }

  const listId = process.env.X_LIST_ID || "2123123840767439066";
  const hours = Math.min(72, Math.max(24, Number(params.get("hours")) || 72));

  try {
    const data = await buildBrief({ listId, hours });
    return json(res, 200, data, true);
  } catch (error) {
    console.error("summary failed:", error);
    res.setHeader("Retry-After", "30");
    return json(
      res,
      502,
      {
        ok: false,
        error: "could not generate the AI briefing",
        detail: String(error.message || error).slice(0, 300),
        retry_after: 30,
      },
      false
    );
  }
};
