"use strict";
const fs = require("fs");
const path = require("path");
const ciscoblocked = JSON.parse(fs.readFileSync(path.join(__dirname, "ciscoblocked.json"), "utf8"));
const FS_URL = process.env.FLARESOLVERR_URL || "http://127.0.0.1:8191/v1";

function clean(u) { return u.replace(/^https?:\/\//, "").split("/")[0]; }

(async () => {
  const url = process.argv[2];
  if (!url) { console.error("usage: check_cisco.js <url>"); process.exit(1); }
  const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 90000);
    let r;
    try {
      r = await fetch(FS_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cmd: "request.get", url: "https://talosintelligence.com/reputation_center/lookup?search=" + clean(url), maxTimeout: 60000 }),
        signal: ctl.signal,
      });
    } finally { clearTimeout(t); }
    const j = await r.json();
    const html = (j.solution && j.solution.response) || "";
    const txt = html.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    const m = txt.match(/Content Category\s+([A-Za-z0-9 &/,'\-]+?)\s+(Think|Owner|Content Details|Web Category|$)/);
    const cat = m ? m[1].trim() : "Not rated";
    const blocked = (cat === "Not rated") ? true : ciscoblocked.includes(cat);
    out({ filter: "Cisco (Talos)", category: cat, blocked });
  } catch (e) {
    out({ filter: "Cisco (Talos)", category: "(error: " + String((e && e.message) || e) + ")", blocked: null });
  }
})();
