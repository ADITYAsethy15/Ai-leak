"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const digestHandler = require("./api/digest");
const summaryHandler = require("./api/summary");

const PORT = Number(process.env.PORT || 3000);
const INDEX = path.join(__dirname, "index.html");

const server = http.createServer(async (req, res) => {
  let pathname;
  try {
    pathname = new URL(req.url, "http://localhost").pathname;
  } catch {
    pathname = "/";
  }

  if (pathname === "/api/digest") {
    return digestHandler(req, res);
  }

  if (pathname === "/api/summary") {
    return summaryHandler(req, res);
  }

  if (pathname === "/healthz") {
    res.statusCode = 200;
    res.setHeader("Content-Type", "text/plain");
    return res.end("ok");
  }

  if (pathname === "/" || pathname === "/index.html") {
    try {
      const html = fs.readFileSync(INDEX);
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      return res.end(html);
    } catch (error) {
      res.statusCode = 500;
      res.setHeader("Content-Type", "text/plain");
      return res.end("index.html not found");
    }
  }

  if (pathname === "/favicon.ico" || pathname === "/favicon.svg") {
    res.statusCode = 204;
    return res.end();
  }

  res.statusCode = 404;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify({ ok: false, error: "not found" }));
});

server.listen(PORT, () => {
  console.log(`x-list-pulse running on http://localhost:${PORT}`);
});
