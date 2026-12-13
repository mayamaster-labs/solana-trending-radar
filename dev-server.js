// Local preview only: serves the static files and routes /api/radar to the serverless handler.
const http = require("http");
const fs = require("fs");
const path = require("path");
const handler = require("./api/radar.js");
const root = __dirname;
const types = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".png": "image/png" };
http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://localhost");
  if (u.pathname === "/api/radar") {
    req.query = Object.fromEntries(u.searchParams);
    res.status = (c) => { res.statusCode = c; return res; };
    res.send = (b) => res.end(b);
    return handler(req, res);
  }
  let f = u.pathname === "/" ? "/index.html" : u.pathname;
  const p = path.join(root, f);
  if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.statusCode = 404; return res.end("not found"); }
  res.setHeader("content-type", types[path.extname(p)] || "application/octet-stream");
  fs.createReadStream(p).pipe(res);
}).listen(3077, "127.0.0.1", () => console.log("local http://127.0.0.1:3077"));
