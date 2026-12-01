// Blog service for blog.js sites: stores posts and serves them, with a password-protected writer.
// Zero dependencies (Node 20+). One service can hold several blogs ("sites"), each with its own
// password and origin, so other sites (e.g. poplel.xyz) can use it later.
//
// Data (BLOG_DATA, default /data):
//   sites.json                 { "<site>": { "origin": "https://…", "password": "scrypt$…", "title": "…" } }
//   <site>/posts.json          [{ slug, title, date, summary, tags, author, draft }]
//   <site>/posts/<slug>.md
//   <site>/trash/<slug>.<time>.json   every overwritten or deleted version, so nothing is lost
//
// Public (no login):
//   GET  /<site>/posts.json          published posts (drafts too, for a logged-in writer)
//   GET  /<site>/posts/<slug>.md     a published post (or a draft, for a logged-in writer)
//   GET  /<site>/feed.xml            RSS of published posts
//   GET  /<site>/sitemap.xml         sitemap of the blog page + published posts (for search engines)
// Writer:
//   POST /<site>/login {password}    -> HttpOnly session cookie (12 h)
//   POST /<site>/logout
//   GET  /<site>/session             { loggedIn }
//   POST /<site>/posts {slug, title, date, summary, tags, author, draft, body, previousSlug?}
//   DELETE /<site>/posts/<slug>
// Every writer request needs the session cookie, the header X-Blog-Request: 1 and (when sent) an
// Origin equal to the site's origin. Logins are rate-limited per client and overall.
//
// Set or change a password:  printf '%s' 'the password' | node server.js set-password <site> [origin]
"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const DATA = process.env.BLOG_DATA || "/data";
const PORT = Number(process.env.PORT || 8080);
const SESSION_MS = 12 * 3600 * 1000;
const MAX_BODY = 512 * 1024;
const SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/;
const SITE = /^[a-z0-9-]{1,40}$/;

// ---- storage -----------------------------------------------------------------------------
function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}
function writeAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + ".tmp-" + process.pid;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}
const sitesFile = () => path.join(DATA, "sites.json");
const sites = () => readJSON(sitesFile(), {});
const siteDir = (site) => path.join(DATA, site);
const index = (site) => readJSON(path.join(siteDir(site), "posts.json"), []);
const saveIndex = (site, posts) => {
  posts.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  writeAtomic(path.join(siteDir(site), "posts.json"), JSON.stringify(posts, null, 2) + "\n");
};
const mdFile = (site, slug) => path.join(siteDir(site), "posts", slug + ".md");
function trash(site, slug, entry) {
  const body = fs.existsSync(mdFile(site, slug)) ? fs.readFileSync(mdFile(site, slug), "utf8") : "";
  writeAtomic(path.join(siteDir(site), "trash", `${slug}.${Date.now()}.json`), JSON.stringify({ entry, body }, null, 2));
}

// ---- passwords + sessions ----------------------------------------------------------------
const SCRYPT = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(pw, salt, 32, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64")}$${h.toString("base64")}`;
}
function checkPassword(pw, stored) {
  const parts = String(stored || "").split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, N, r, p, salt, hash] = parts;
  const want = Buffer.from(hash, "base64");
  const got = crypto.scryptSync(String(pw), Buffer.from(salt, "base64"), want.length, { N: +N, r: +r, p: +p, maxmem: 64 * 1024 * 1024 });
  return crypto.timingSafeEqual(got, want);
}
const sessions = new Map(); // token hash -> { site, expires }
const tokenKey = (t) => crypto.createHash("sha256").update(t).digest("hex");
function newSession(site) {
  const token = crypto.randomBytes(32).toString("base64url");
  sessions.set(tokenKey(token), { site, expires: Date.now() + SESSION_MS });
  return token;
}
function sessionOf(req, site) {
  const m = /(?:^|;\s*)blog_session=([A-Za-z0-9_-]{20,})/.exec(req.headers.cookie || "");
  if (!m) return null;
  const s = sessions.get(tokenKey(m[1]));
  if (!s || s.site !== site || s.expires < Date.now()) return null;
  return { key: tokenKey(m[1]) };
}
setInterval(() => { const now = Date.now(); for (const [k, s] of sessions) if (s.expires < now) sessions.delete(k); }, 600000).unref();

// login rate limits: 5 failures per client per 15 min, 30 per site per hour
const fails = new Map();
function limited(key, max, windowMs) {
  const now = Date.now();
  const list = (fails.get(key) || []).filter((t) => now - t < windowMs);
  fails.set(key, list);
  return list.length >= max;
}
const fail = (key) => fails.set(key, [...(fails.get(key) || []), Date.now()]);

// ---- http helpers ------------------------------------------------------------------------
function send(res, status, body, headers = {}) {
  const isText = typeof body === "string";
  const data = isText ? body : JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": headers["Content-Type"] || (isText ? "text/plain; charset=utf-8" : "application/json"),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...headers,
  });
  res.end(data);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on("data", (c) => { size += c.length; if (size > MAX_BODY) { reject(new Error("too large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")); } catch { reject(new Error("bad json")); } });
    req.on("error", reject);
  });
}
const clientIp = (req) => String(req.headers["cf-connecting-ip"] || req.headers["x-real-ip"] || req.socket.remoteAddress || "");
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[c]));

function cleanPost(b) {
  const tags = Array.isArray(b.tags) ? b.tags : String(b.tags || "").split(",");
  const post = {
    slug: String(b.slug || "").trim().toLowerCase(),
    title: String(b.title || "").trim().slice(0, 200),
    date: String(b.date || "").trim(),
    summary: String(b.summary || "").trim().slice(0, 500),
    tags: tags.map((t) => String(t).trim().slice(0, 40)).filter(Boolean).slice(0, 10),
    author: String(b.author || "").trim().slice(0, 80),
    draft: !!b.draft,
  };
  if (!SLUG.test(post.slug)) throw new Error("the slug may only have lower-case letters, digits and -");
  if (!post.title) throw new Error("a title is needed");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(post.date) || isNaN(Date.parse(post.date))) throw new Error("the date must be YYYY-MM-DD");
  if (!post.tags.length) delete post.tags;
  if (!post.author) delete post.author;
  if (!post.summary) delete post.summary;
  return post;
}

// ---- routes ------------------------------------------------------------------------------
async function handle(req, res) {
  const url = new URL(req.url, "http://x");
  const parts = url.pathname.split("/").filter(Boolean);
  const site = parts[0];
  const all = sites();
  if (!site || !SITE.test(site) || !all[site]) return send(res, 404, { error: "no such blog" });
  const cfg = all[site];
  const rest = parts.slice(1);
  const writer = sessionOf(req, site);
  const method = req.method;

  // public reads
  if (method === "GET" && rest.length === 1 && rest[0] === "posts.json") {
    const showDrafts = writer && url.searchParams.has("drafts");
    return send(res, 200, index(site).filter((p) => showDrafts || !p.draft));
  }
  if (method === "GET" && rest.length === 2 && rest[0] === "posts" && rest[1].endsWith(".md")) {
    const slug = rest[1].slice(0, -3);
    const p = SLUG.test(slug) && index(site).find((x) => x.slug === slug);
    if (!p || (p.draft && !writer)) return send(res, 404, "Not found");
    return send(res, 200, fs.readFileSync(mdFile(site, slug), "utf8"), { "Content-Type": "text/markdown; charset=utf-8" });
  }
  if (method === "GET" && rest.length === 1 && rest[0] === "feed.xml") {
    const page = `${cfg.origin}${cfg.page || "/blog/"}`;
    const items = index(site).filter((p) => !p.draft).slice(0, 30).map((p) => {
      const link = `${page}?post=${p.slug}`;
      return `    <item>\n      <title>${esc(p.title)}</title>\n      <link>${esc(link)}</link>\n      <guid isPermaLink="true">${esc(link)}</guid>\n` +
        `      <pubDate>${new Date(p.date + "T12:00:00Z").toUTCString()}</pubDate>\n      <description>${esc(p.summary || "")}</description>\n    </item>`;
    }).join("\n");
    const title = esc(cfg.title || site + " blog");
    return send(res, 200, `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0">\n  <channel>\n    <title>${title}</title>\n    <link>${esc(page)}</link>\n    <description>${title}</description>\n${items ? items + "\n" : ""}  </channel>\n</rss>\n`,
      { "Content-Type": "application/rss+xml; charset=utf-8" });
  }
  if (method === "GET" && rest.length === 1 && rest[0] === "sitemap.xml") {
    const page = `${cfg.origin}${cfg.page || "/blog/"}`;
    const posts = index(site).filter((p) => !p.draft && /^\d{4}-\d{2}-\d{2}$/.test(p.date));
    const entry = (loc, lastmod) => `  <url>\n    <loc>${esc(loc)}</loc>\n` + (lastmod ? `    <lastmod>${lastmod}</lastmod>\n` : "") + `  </url>`;
    const newest = posts.reduce((m, p) => (p.date > m ? p.date : m), "");
    const urls = [entry(page, newest)].concat(posts.map((p) => entry(`${page}?post=${p.slug}`, p.date)));
    return send(res, 200, `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`,
      { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "no-cache" });
  }
  if (method === "GET" && rest.length === 1 && rest[0] === "session") return send(res, 200, { loggedIn: !!writer });

  // everything else is a writer request: same-origin only, with our header (blocks cross-site forms)
  if (method !== "POST" && method !== "DELETE") return send(res, 405, { error: "method not allowed" });
  const origin = req.headers.origin;
  if ((origin && origin !== cfg.origin) || req.headers["x-blog-request"] !== "1") return send(res, 403, { error: "forbidden" });
  const cookieBase = `Path=/blog-api/${site}/; HttpOnly; Secure; SameSite=Strict`;

  if (method === "POST" && rest.length === 1 && rest[0] === "login") {
    const ip = clientIp(req);
    if (limited("ip:" + ip, 5, 15 * 60000) || limited("site:" + site, 30, 3600000)) return send(res, 429, { error: "too many attempts; try again later" });
    let body; try { body = await readBody(req); } catch { return send(res, 400, { error: "bad request" }); }
    if (!checkPassword(body.password, cfg.password)) {
      fail("ip:" + ip); fail("site:" + site);
      await new Promise((r) => setTimeout(r, 400));
      return send(res, 401, { error: "wrong password" });
    }
    const token = newSession(site);
    console.log(new Date().toISOString(), site, "login from", ip);
    return send(res, 200, { ok: true }, { "Set-Cookie": `blog_session=${token}; ${cookieBase}; Max-Age=${SESSION_MS / 1000}` });
  }
  if (method === "POST" && rest.length === 1 && rest[0] === "logout") {
    if (writer) sessions.delete(writer.key);
    return send(res, 200, { ok: true }, { "Set-Cookie": `blog_session=; ${cookieBase}; Max-Age=0` });
  }
  if (!writer) return send(res, 401, { error: "log in first" });

  if (method === "POST" && rest.length === 1 && rest[0] === "posts") {
    let body; try { body = await readBody(req); } catch (e) { return send(res, 400, { error: e.message }); }
    let post; try { post = cleanPost(body); } catch (e) { return send(res, 400, { error: e.message }); }
    const text = String(body.body || "");
    if (!text.trim()) return send(res, 400, { error: "the post is empty" });
    const posts = index(site);
    const prev = String(body.previousSlug || post.slug);
    const old = posts.find((p) => p.slug === prev);
    if (prev !== post.slug && posts.some((p) => p.slug === post.slug)) return send(res, 409, { error: "another post already has that slug" });
    if (!old && posts.some((p) => p.slug === post.slug)) return send(res, 409, { error: "a post with that slug already exists" });
    if (old) { trash(site, old.slug, old); if (prev !== post.slug) fs.rmSync(mdFile(site, prev), { force: true }); }
    writeAtomic(mdFile(site, post.slug), text);
    saveIndex(site, [...posts.filter((p) => p.slug !== prev), post]);
    console.log(new Date().toISOString(), site, old ? "updated" : "created", post.slug, post.draft ? "(draft)" : "(published)");
    return send(res, 200, { ok: true, post });
  }
  if (method === "DELETE" && rest.length === 2 && rest[0] === "posts" && SLUG.test(rest[1])) {
    const posts = index(site);
    const old = posts.find((p) => p.slug === rest[1]);
    if (!old) return send(res, 404, { error: "no such post" });
    trash(site, old.slug, old);
    fs.rmSync(mdFile(site, old.slug), { force: true });
    saveIndex(site, posts.filter((p) => p.slug !== old.slug));
    console.log(new Date().toISOString(), site, "deleted", old.slug);
    return send(res, 200, { ok: true });
  }
  return send(res, 404, { error: "not found" });
}

// ---- CLI: set a password -----------------------------------------------------------------
if (process.argv[2] === "set-password") {
  const site = process.argv[3], origin = process.argv[4];
  if (!site || !SITE.test(site)) { console.error("usage: node server.js set-password <site> [origin]  (password on stdin)"); process.exit(1); }
  const pw = fs.readFileSync(0, "utf8").replace(/\r?\n$/, "");
  if (pw.length < 12) { console.error("use a password of at least 12 characters"); process.exit(1); }
  const all = sites();
  all[site] = { ...(all[site] || {}), password: hashPassword(pw) };
  if (origin) all[site].origin = origin.replace(/\/+$/, "");
  if (!all[site].origin) { console.error("give the site's origin the first time, e.g. https://theames.poplel.xyz"); process.exit(1); }
  writeAtomic(sitesFile(), JSON.stringify(all, null, 2) + "\n");
  console.log(`password set for ${site} (${all[site].origin}); existing sessions stay valid until the service restarts`);
  process.exit(0);
}

http.createServer((req, res) => {
  handle(req, res).catch((e) => { console.error(e); if (!res.headersSent) send(res, 500, { error: "server error" }); });
}).listen(PORT, () => console.log(`blog service on :${PORT}, data in ${DATA}`));
