// Download checksums come from the hashes server (a different server from these downloads), so the
// page always shows what Theames itself checks its updates against. Each .hash line names its file.
(function () {
    "use strict";
    var LIST = "https://hashes.pophosting.xyz/theames/SHA256SUMS.txt";
    var lines = document.querySelectorAll(".hash[data-file]");
    if (!lines.length) return;
    fetch(LIST, { cache: "no-cache" })
        .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.text(); })
        .then(function (text) {
            var sums = {};
            text.split(/\r?\n/).forEach(function (l) {
                var m = /^([0-9a-f]{64})\s+\*?(\S+)\s*$/i.exec(l);
                if (m) sums[m[2]] = m[1].toLowerCase();
            });
            [].forEach.call(lines, function (el) {
                var h = sums[el.getAttribute("data-file")];
                el.textContent = h ? "SHA-256 " + h : "SHA-256 not published yet";
            });
        })
        .catch(function () {
            [].forEach.call(lines, function (el) { el.textContent = "SHA-256: see hashes.pophosting.xyz"; });
        });
})();
