/* Tiny static blog. No build step, no dependencies: drop this file into any site.
 *
 * Posts are Markdown files listed in a JSON index:
 *   posts.json  [{ "slug": "hello", "title": "Hello", "date": "2026-11-30", "summary": "…",
 *                  "author": "…", "tags": ["…"], "draft": false }, …]
 *   posts/<slug>.md
 *
 * Mount it on any element:
 *   <div data-blog data-index="/blog/posts.json" data-posts="/blog/posts/" data-page="/blog/"></div>
 *     data-index   URL of the JSON index (required)
 *     data-posts   folder holding <slug>.md (default: next to the index, "posts/")
 *     data-page    the page that shows single posts as <page>?post=<slug> (default: this page)
 *     data-limit   show only the newest N posts, list only (e.g. a "latest news" box on a home page)
 *     data-mode    "list" = never open a post here (links go to data-page)
 *     data-title   suffix for document.title on a post page (e.g. " — Theames")
 *     data-hide-empty  CSS selector of an ancestor to hide while there are no posts (e.g. ".news")
 * Drafts are hidden unless the page URL has ?drafts (a blog service then only sends them to a
 * logged-in writer; see _server/blog/server.js).
 *
 * Markdown supported: # headings, paragraphs, **bold**, *italic*, `code`, ``` fenced code ```,
 * [links](url), ![images](url), - / * / 1. lists, > quotes, --- rules. All HTML in posts is shown as
 * text (escaped); links and images only allow http(s), mailto and site-relative URLs.
 * Markup uses blog-* classes only, so each site styles it its own way.
 */
(function () {
    "use strict";

    function esc(s) {
        return String(s).replace(/[&<>"']/g, function (c) {
            return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
        });
    }

    // Only http(s), mailto and scheme-less (site-relative) URLs. Anything with spaces or control
    // characters is refused: browsers drop some of those, which could reveal a scheme like javascript:.
    function safeUrl(url) {
        url = String(url);
        if (!url || /[\u0000-\u0020\u007f]/.test(url)) return "#";
        if (/^(https?:|mailto:)/i.test(url)) return url;
        if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return "#";
        return url;
    }
    function unesc(s) {
        return s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
    }

    // Inline markup on already-escaped text. Code spans, images and links are set aside first so
    // emphasis can't reach into their URLs.
    function inline(s) {
        var held = [];
        function hold(html) { held.push(html); return "\u0000" + (held.length - 1) + "\u0000"; }
        s = s.replace(/`([^`]+)`/g, function (_, c) { return hold("<code>" + c + "</code>"); });
        s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, function (_, alt, src) {
            return hold('<img class="blog-img" src="' + esc(safeUrl(unesc(src))) + '" alt="' + alt + '" loading="lazy">');
        });
        s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (_, text, href) {
            var url = safeUrl(unesc(href));
            var ext = /^https?:/i.test(url) ? ' rel="noopener noreferrer"' : "";
            return hold('<a href="' + esc(url) + '"' + ext + ">" + emphasis(text) + "</a>");
        });
        return emphasis(s).replace(/\u0000(\d+)\u0000/g, function (_, i) { return held[+i]; });
    }
    function emphasis(s) {
        s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
        s = s.replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\w)/g, "$1<em>$2</em>");
        return s.replace(/(^|[^_\w])_([^_\s][^_]*?)_(?!\w)/g, "$1<em>$2</em>");
    }

    // Markdown -> HTML. Headings shift down one level (# = h2) since the page already has an h1.
    function markdown(src) {
        var lines = String(src).replace(/\r\n?/g, "\n").split("\n");
        var out = [], para = [], list = null, quote = [];
        function flushPara() { if (para.length) { out.push("<p>" + inline(esc(para.join(" "))) + "</p>"); para = []; } }
        function flushList() { if (list) { out.push("<" + list.tag + ">" + list.items.map(function (i) { return "<li>" + inline(esc(i)) + "</li>"; }).join("") + "</" + list.tag + ">"); list = null; } }
        function flushQuote() { if (quote.length) { out.push('<blockquote class="blog-quote">' + markdown(quote.join("\n")) + "</blockquote>"); quote = []; } }
        function flush() { flushPara(); flushList(); flushQuote(); }
        for (var i = 0; i < lines.length; i++) {
            var line = lines[i], m;
            if (/^```/.test(line)) {
                flush();
                var code = [];
                for (i++; i < lines.length && !/^```/.test(lines[i]); i++) code.push(lines[i]);
                out.push("<pre><code>" + esc(code.join("\n")) + "</code></pre>");
                continue;
            }
            if (/^>\s?/.test(line)) { flushPara(); flushList(); quote.push(line.replace(/^>\s?/, "")); continue; }
            flushQuote();
            if (!line.trim()) { flushPara(); flushList(); continue; }
            if ((m = /^(#{1,4})\s+(.*)$/.exec(line))) { flush(); var n = Math.min(m[1].length + 1, 5); out.push("<h" + n + ">" + inline(esc(m[2])) + "</h" + n + ">"); continue; }
            if (/^(-{3,}|\*{3,})\s*$/.test(line)) { flush(); out.push("<hr>"); continue; }
            if ((m = /^\s*([-*]|\d+\.)\s+(.*)$/.exec(line))) {
                flushPara();
                var tag = /\d/.test(m[1]) ? "ol" : "ul";
                if (list && list.tag !== tag) flushList();
                if (!list) list = { tag: tag, items: [] };
                list.items.push(m[2]);
                continue;
            }
            if (list && /^\s{2,}\S/.test(line)) { list.items[list.items.length - 1] += " " + line.trim(); continue; }
            flushList();
            para.push(line.trim());
        }
        flush();
        return out.join("\n");
    }

    function formatDate(iso) {
        var d = new Date(iso + "T12:00:00");
        if (isNaN(d)) return esc(iso);
        return d.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
    }

    function meta(p) {
        var bits = ['<time datetime="' + esc(p.date) + '">' + formatDate(p.date) + "</time>"];
        if (p.author) bits.push(esc(p.author));
        if (p.tags && p.tags.length) bits.push(p.tags.map(function (t) { return '<span class="blog-tag">' + esc(t) + "</span>"; }).join(" "));
        if (p.draft) bits.push('<span class="blog-draft">draft</span>');
        return '<p class="blog-meta">' + bits.join(" · ") + "</p>";
    }

    function mount(el) {
        var index = el.getAttribute("data-index");
        if (!index) return;
        var base = new URL(index, location.href);
        var postsDir = new URL(el.getAttribute("data-posts") || "posts/", base);
        var page = el.getAttribute("data-page") || location.pathname;
        var limit = parseInt(el.getAttribute("data-limit"), 10) || 0;
        var listOnly = el.getAttribute("data-mode") === "list";
        var titleSuffix = el.getAttribute("data-title") || "";
        var params = new URLSearchParams(location.search);
        var drafts = params.has("drafts");
        var originalTitle = document.title;

        function link(slug) { return page + "?post=" + encodeURIComponent(slug) + (drafts ? "&drafts" : ""); }

        function showError(msg) {
            el.innerHTML = '<p class="blog-error">' + esc(msg) + "</p>";
        }

        function renderList(posts) {
            document.title = originalTitle;
            if (!posts.length) {
                var hide = el.getAttribute("data-hide-empty");
                var box = hide && el.closest(hide);
                if (box) box.hidden = true;
                else el.innerHTML = '<p class="blog-empty">No posts yet.</p>';
                return;
            }
            var shown = el.getAttribute("data-hide-empty") && el.closest(el.getAttribute("data-hide-empty"));
            if (shown) shown.hidden = false;
            el.innerHTML = '<ul class="blog-list">' + posts.map(function (p) {
                return '<li class="blog-item"><a class="blog-item-title" href="' + esc(link(p.slug)) + '">' + esc(p.title) + "</a>" +
                    meta(p) + (p.summary ? '<p class="blog-summary">' + inline(esc(p.summary)) + "</p>" : "") + "</li>";
            }).join("") + "</ul>";
        }

        function renderPost(p, posts) {
            el.innerHTML = '<p class="blog-loading">Loading…</p>';
            fetch(new URL(encodeURIComponent(p.slug) + ".md", postsDir), { cache: "no-cache", credentials: "same-origin" })
                .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.text(); })
                .then(function (md) {
                    document.title = p.title + titleSuffix;
                    var i = posts.indexOf(p);
                    var newer = posts[i - 1], older = posts[i + 1];
                    el.innerHTML = '<article class="blog-post"><h2 class="blog-post-title">' + esc(p.title) + "</h2>" + meta(p) +
                        '<div class="blog-body">' + markdown(md) + "</div></article>" +
                        '<nav class="blog-pager">' +
                        (older ? '<a class="blog-older" href="' + esc(link(older.slug)) + '">← ' + esc(older.title) + "</a>" : "<span></span>") +
                        '<a class="blog-all" href="' + esc(page + (drafts ? "?drafts" : "")) + '">All posts</a>' +
                        (newer ? '<a class="blog-newer" href="' + esc(link(newer.slug)) + '">' + esc(newer.title) + " →</a>" : "<span></span>") +
                        "</nav>";
                })
                .catch(function () { showError("Couldn't load this post."); });
        }

        // with ?drafts, ask for drafts too (a blog service only returns them to a logged-in writer)
        var indexUrl = new URL(base.href);
        if (drafts) indexUrl.searchParams.set("drafts", "");
        fetch(indexUrl, { cache: "no-cache", credentials: "same-origin" })
            .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
            .then(function (all) {
                var posts = (Array.isArray(all) ? all : all.posts || [])
                    .filter(function (p) { return p && p.slug && p.title && p.date && /^[\w-]+$/.test(p.slug) && (drafts || !p.draft); })
                    .sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
                var slug = params.get("post");
                var want = !listOnly && slug ? posts.filter(function (p) { return p.slug === slug; })[0] : null;
                if (want) return renderPost(want, posts);
                if (!listOnly && slug) { showError("That post doesn't exist."); return; }
                renderList(limit ? posts.slice(0, limit) : posts);
            })
            .catch(function () { showError("Couldn't load the posts."); });
    }

    var els = document.querySelectorAll("[data-blog]");
    for (var i = 0; i < els.length; i++) mount(els[i]);
    window.TinyBlog = { mount: mount, markdown: markdown };
})();
