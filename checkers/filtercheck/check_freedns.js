"use strict";
const fs = require("fs");
const { FILTERS } = require("./check_filters.js");

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36";
const REGISTRY = "https://freedns.afraid.org/domain/registry/";
const PAGE_DELAY = 300;
const MAX_PAGES = 400;
const CONCURRENCY = Number(process.env.FREEDNS_CONCURRENCY || 20);
const DOMAIN_RE = /edit_domain_id=\d+>([^<]+)<\/a>/g;
const VALID_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i;

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function getPage(page) {
  const url = REGISTRY + "?page=" + page + "&sort=2&q=";
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 30000);
      let html;
      try { html = await (await fetch(url, { headers: { "User-Agent": UA, "Accept": "text/html" }, signal: ctl.signal })).text(); }
      finally { clearTimeout(t); }
      const out = [];
      let m;
      DOMAIN_RE.lastIndex = 0;
      while ((m = DOMAIN_RE.exec(html))) {
        const d = m[1].trim().toLowerCase();
        if (VALID_RE.test(d)) out.push(d);
      }
      let total = 0;
      const tm = html.match(/Page\s+\d+\s+of\s+(\d+)/i);
      if (tm) total = Number(tm[1]);
      return { domains: out, total };
    } catch (e) {
      if (attempt === 2) return { domains: [], total: 0 };
      await sleep(1500);
    }
  }
  return { domains: [], total: 0 };
}

async function collectDomains(limit) {
  const seen = new Set();
  let pagesScanned = 0;
  let totalPages = MAX_PAGES;
  let emptyStreak = 0;
  for (let page = 1; page <= totalPages && page <= MAX_PAGES; page++) {
    const { domains, total } = await getPage(page);
    pagesScanned++;
    if (page === 1 && total > 0) totalPages = total;
    if (domains.length === 0) {
      emptyStreak++;
      if (emptyStreak >= 2) break;
    } else {
      emptyStreak = 0;
      for (const d of domains) seen.add(d);
    }
    if (limit && seen.size >= limit) break;
    process.stderr.write("[freedns] page " + page + "/" + totalPages + " — " + seen.size + " domains\n");
    await sleep(PAGE_DELAY);
  }
  let arr = [...seen];
  if (limit && arr.length > limit) arr = arr.slice(0, limit);
  return { domains: arr, pagesScanned };
}

async function runPool(items, worker, concurrency) {
  const results = new Array(items.length);
  let i = 0, done = 0;
  async function one() {
    while (i < items.length) {
      const idx = i++;
      results[idx] = await worker(items[idx], idx);
      done++;
      if (done % 250 === 0) process.stderr.write("[freedns] checked " + done + "/" + items.length + "\n");
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, one));
  return results;
}

(async () => {
  const filterKey = (process.argv[2] || "").toLowerCase();
  const limit = Number(process.argv[3] || 0);
  const outFile = process.argv[4];
  const filter = FILTERS[filterKey];
  if (!filter) { console.error(JSON.stringify({ error: "unknown filter: " + filterKey, filters: Object.keys(FILTERS) })); process.exit(1); }

  const { domains, pagesScanned } = await collectDomains(limit);
  if (!domains.length) { console.error(JSON.stringify({ error: "no domains collected from registry" })); process.exit(1); }

  const rows = await runPool(domains, async (d) => {
    try {
      const r = await filter.fn(d);
      return { domain: d, category: r.category, blocked: r.blocked };
    } catch (e) {
      return { domain: d, category: "(error: " + (e && e.message || e) + ")", blocked: null };
    }
  }, CONCURRENCY);

  const allowed = rows.filter((r) => r.blocked === false).sort((a, b) => a.domain.localeCompare(b.domain));
  const blocked = rows.filter((r) => r.blocked === true).sort((a, b) => a.domain.localeCompare(b.domain));
  const unknown = rows.filter((r) => r.blocked !== true && r.blocked !== false).sort((a, b) => a.domain.localeCompare(b.domain));

  const L = [];
  L.push("FreeDNS public-domain scan vs " + filter.label);
  L.push("generated " + new Date().toISOString() + " (routed via mv exit)");
  L.push("pages scanned: " + pagesScanned + "   domains: " + rows.length);
  L.push("ALLOWED: " + allowed.length + "   BLOCKED: " + blocked.length + "   UNKNOWN/ERROR: " + unknown.length);
  L.push("");
  L.push("================ ALLOWED (" + allowed.length + ") ================");
  for (const r of allowed) L.push(r.domain + "  —  " + r.category);
  L.push("");
  L.push("================ BLOCKED (" + blocked.length + ") ================");
  for (const r of blocked) L.push(r.domain + "  —  " + r.category);
  L.push("");
  L.push("================ UNKNOWN / ERROR (" + unknown.length + ") ================");
  for (const r of unknown) L.push(r.domain + "  —  " + r.category);
  L.push("");
  const report = L.join("\n");

  if (outFile) fs.writeFileSync(outFile, report);
  process.stdout.write(JSON.stringify({
    filter: filter.label,
    pagesScanned,
    total: rows.length,
    allowed: allowed.length,
    blocked: blocked.length,
    unknown: unknown.length,
    file: outFile || null,
  }) + "\n");
})().catch((e) => { console.error(JSON.stringify({ error: String(e && e.message || e) })); process.exit(1); });
