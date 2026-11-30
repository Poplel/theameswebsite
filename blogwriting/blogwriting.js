// Blog writer for the blog service (_server/blog/server.js). The page holds no secrets: the
// service checks the password and keeps the session in an HttpOnly cookie.
(function () {
    "use strict";
    var root = document.querySelector("[data-api]");
    var API = root.getAttribute("data-api");
    var PAGE = root.getAttribute("data-page");
    var $ = function (id) { return document.getElementById(id); };
    var editing = null; // slug of the post being edited, or null for a new one
    var posts = [];

    function api(method, path, body) {
        return fetch(API + path, {
            method: method,
            credentials: "same-origin",
            cache: "no-store",
            headers: body !== undefined ? { "Content-Type": "application/json", "X-Blog-Request": "1" } : { "X-Blog-Request": "1" },
            body: body !== undefined ? JSON.stringify(body) : undefined
        }).then(function (r) {
            var type = r.headers.get("Content-Type") || "";
            var parse = type.indexOf("json") >= 0 ? r.json() : r.text();
            return parse.then(function (data) {
                if (!r.ok) { var e = new Error((data && data.error) || ("HTTP " + r.status)); e.status = r.status; throw e; }
                return data;
            });
        });
    }

    function msg(id, text, bad) { var el = $(id); el.textContent = text || ""; el.className = "writer-msg" + (bad ? " bad" : ""); }
    function today() { var d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }
    function slugify(s) { return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "post"; }
    function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }

    function show(loggedIn) {
        $("login").hidden = loggedIn;
        $("writer").hidden = !loggedIn;
        if (loggedIn) { loadPosts(); newPost(); } else { $("password").focus(); }
    }

    function loadPosts() {
        return api("GET", "posts.json?drafts").then(function (list) {
            posts = list;
            $("posts").innerHTML = list.length ? list.map(function (p) {
                var view = PAGE + "?post=" + encodeURIComponent(p.slug) + (p.draft ? "&drafts" : "");
                return "<tr><td>" + esc(p.date) + "</td><td>" + esc(p.title) + "</td><td>" + (p.draft ? '<span class="blog-draft">draft</span>' : "published") +
                    '</td><td><button type="button" data-edit="' + esc(p.slug) + '">Edit</button> <a href="' + esc(view) + '" target="_blank" rel="noopener">View</a></td></tr>';
            }).join("") : '<tr><td colspan="4">No posts yet.</td></tr>';
        }).catch(function (e) { if (e.status === 401) show(false); else msg("editor-msg", "Couldn't load the posts: " + e.message, true); });
    }

    function fill(p, body) {
        $("f-title").value = p.title || "";
        $("f-slug").value = p.slug || "";
        $("f-date").value = p.date || today();
        $("f-tags").value = (p.tags || []).join(", ");
        $("f-author").value = p.author || "";
        $("f-summary").value = p.summary || "";
        $("f-body").value = body || "";
        preview();
    }

    function newPost() {
        editing = null;
        $("editor-title").textContent = "New post";
        $("delete").hidden = true;
        fill({}, "");
        msg("editor-msg", "");
    }

    function editPost(slug) {
        var p = posts.filter(function (x) { return x.slug === slug; })[0];
        if (!p) return;
        api("GET", "posts/" + encodeURIComponent(slug) + ".md").then(function (body) {
            editing = slug;
            $("editor-title").textContent = "Editing: " + p.title;
            $("delete").hidden = false;
            fill(p, body);
            msg("editor-msg", "");
            $("editor-title").scrollIntoView({ behavior: "smooth" });
        }).catch(function (e) { msg("editor-msg", "Couldn't open that post: " + e.message, true); });
    }

    function preview() {
        $("preview").innerHTML = window.TinyBlog ? window.TinyBlog.markdown($("f-body").value) : "";
    }

    $("login-form").addEventListener("submit", function (ev) {
        ev.preventDefault();
        msg("login-msg", "Checking…");
        api("POST", "login", { password: $("password").value }).then(function () {
            $("password").value = "";
            msg("login-msg", "");
            show(true);
        }).catch(function (e) { msg("login-msg", e.message, true); });
    });

    $("logout").addEventListener("click", function () { api("POST", "logout", {}).finally(function () { show(false); }); });
    $("new-post").addEventListener("click", newPost);
    $("posts").addEventListener("click", function (ev) { var b = ev.target.closest("[data-edit]"); if (b) editPost(b.getAttribute("data-edit")); });
    $("f-body").addEventListener("input", preview);
    $("f-title").addEventListener("input", function () { if (!editing) $("f-slug").value = slugify($("f-title").value); });

    var submitDraft = true;
    [].forEach.call(document.querySelectorAll("#editor [type=submit]"), function (b) {
        b.addEventListener("click", function () { submitDraft = b.getAttribute("data-draft") === "1"; });
    });
    $("editor").addEventListener("submit", function (ev) {
        ev.preventDefault();
        var post = {
            title: $("f-title").value, slug: $("f-slug").value, date: $("f-date").value, tags: $("f-tags").value,
            author: $("f-author").value, summary: $("f-summary").value, body: $("f-body").value, draft: submitDraft
        };
        if (editing) post.previousSlug = editing;
        msg("editor-msg", "Saving…");
        api("POST", "posts", post).then(function (r) {
            editing = r.post.slug;
            $("editor-title").textContent = "Editing: " + r.post.title;
            $("delete").hidden = false;
            msg("editor-msg", r.post.draft ? "Saved as a draft." : "Published.");
            loadPosts();
        }).catch(function (e) { if (e.status === 401) show(false); msg("editor-msg", e.message, true); });
    });

    $("delete").addEventListener("click", function () {
        if (!editing || !confirm("Delete this post? The server keeps a copy in its trash.")) return;
        api("DELETE", "posts/" + encodeURIComponent(editing)).then(function () { msg("editor-msg", "Deleted."); newPost(); loadPosts(); })
            .catch(function (e) { msg("editor-msg", e.message, true); });
    });

    api("GET", "session").then(function (s) { show(!!s.loggedIn); }).catch(function () { show(false); });
})();
