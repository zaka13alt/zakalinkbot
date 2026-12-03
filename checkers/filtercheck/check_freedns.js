"use strict";
const fs = require("fs");
const https = require("https");
const { FILTERS } = require("./check_filters.js");

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36";

const SQUID_IPS = ["67.226.221.106", "67.226.221.99", "204.110.222.11", "204.110.223.104", "204.110.221.100"];
const SEC_BITS = [
  [0x1n, "Search Engines"], [0x2n, "YouTube"], [0x8n, "Inappropriate Adult Content"], [0x10n, "Drugs/Alcohol"],
  [0x20n, "Gambling"], [0x40n, "Other Adult Content"], [0x80n, "Social Media"], [0x100n, "Anonymous Proxies"],
  [0x200n, "Chat/Messaging"], [0x1000n, "Other Search Engines (no safe search)"], [0x2000n, "Social Networking"],
  [0x4000n, "Web Ads"], [0x8000n, "Streaming Media"], [0x10000n, "Games"], [0x880000n, "Education"],
  [0x40000000000n, "Shopping"], [0x80000000n, "Reference"],
];
const SEC_EDU = 0x880000n;
const SEC_MASK = 0x2n | 0x8n | 0x10n | 0x20n | 0x40n | 0x80n | 0x100n | 0x200n | 0x1000n | 0x2000n | 0x8000n | 0x10000n;

function squidProbe(host, ip) {
  return new Promise((resolve) => {
    const req = https.request({ host: ip, port: 443, servername: host, path: "/", method: "GET", headers: { Host: host, "User-Agent": UA, Accept: "*/*" }, rejectUnauthorized: false, timeout: 6000 }, (res) => {
      const loc = res.headers["location"] || "";
      res.resume();
      const m = /categoryid=(\d+)/.exec(loc);
      resolve(m ? m[1] : null);
    });
    req.on("timeout", () => { req.destroy(); resolve(undefined); });
    req.on("error", () => resolve(undefined));
    req.end();
  });
}
async function securly(host) {
  let cid = undefined, reached = false;
  for (const ip of SQUID_IPS) {
    const r = await squidProbe(host, ip);
    if (r === null) { reached = true; break; }
    if (typeof r === "string") { cid = r; reached = true; break; }
  }
  if (!reached) return { filter: "Securly", category: "(no response)", blocked: null };
  if (cid === undefined) return { filter: "Securly", category: "uncategorized", blocked: false };
  const c = BigInt(cid);
  const tags = SEC_BITS.filter(([b]) => (c & b) !== 0n).map(([, n]) => n);
  const proxy = (c & 0x100n) !== 0n;
  let blocked;
  if ((c & SEC_EDU) !== 0n) blocked = false; else if ((c & SEC_MASK) !== 0n) blocked = true; else blocked = false;
  return { filter: "Securly", category: (tags.join(", ") || "uncategorized") + (proxy ? " (proxy)" : ""), blocked };
}

const LS_WS = "wss://production-gc.lsfilter.com?a=0ef9b862-b74f-4e8d-8aad-be549c5f452a&customer_id=00-0000-0000&agentType=chrome&agentVersion=4.3.3.1778959937";
const LS_BLOCKED = new Set([2, 4, 8, 12, 21, 28, 31, 32, 33, 38, 39, 42, 60, 66, 67, 70, 71, 72, 94, 100, 101, 102, 112, 113, 116, 117, 118, 126, 133, 134, 135, 137, 139, 144, 200, 201, 202, 203, 1009]);
const LS_ASR = new Set([0, 11, 13, 19, 61, 1009]);
const LS_NAMES = { 0: "Unknown/Uncategorized", 3: "Ads", 4: "Mature", 5: "Audio/Video", 6: "Business", 8: "Drugs", 9: "Education", 10: "Finance", 11: "Forums", 12: "Gambling", 13: "Games", 14: "General", 15: "Government", 18: "Jobs", 19: "Email", 20: "News", 21: "Porn", 28: "Security-Proxy", 29: "Shopping", 30: "Sports", 31: "Suspicious", 32: "Violence", 33: "Security-Warez", 36: "Travel", 38: "Newsgroups", 39: "Personals", 40: "Humor", 42: "Alcohol", 43: "Health", 44: "Science", 45: "Entertainment", 46: "Kids & Teens", 47: "Arts", 48: "Literature", 49: "Music", 55: "Spam", 56: "Ham", 57: "Computers", 58: "Religion", 59: "World", 60: "P2P/Filesharing", 61: "Instant Messaging", 66: "Weapons", 67: "Access Denied", 68: "Law", 70: "Mature-Language", 71: "Blogs", 72: "Security", 74: "Education-Games", 83: "Hobby", 85: "SafeSearch", 94: "Porn-Illicit [SEALED]", 97: "Society - Crime", 100: "Mature-Art", 101: "Mature-BodyArt", 102: "Mature-Games", 112: "Plagiarism", 113: "Parked", 116: "Security-Nettools", 117: "Social Networking", 118: "Dating", 126: "Offensive [SEALED]", 127: "File Hosting", 133: "Security-Shorteners", 134: "Security-Malware", 135: "Security-Translators", 136: "Storage", 137: "Violence-Extremism [SEALED]", 139: "Esports", 140: "AI", 141: "AI-Generative", 142: "AI-Detective", 143: "Search", 144: "Security-DomainSharing", 900: "Education-Videos", 1008: "School: Explicitly Allowed", 1009: "School: Explicitly Blocked", 1010: "Suspicious TLD" };
let lsWs = null, lsIp = "", lsReady = null;
const lsPending = new Map();
function lsConnect() {
  if (lsReady) return lsReady;
  lsReady = new Promise((resolve) => {
    const ws = new WebSocket(LS_WS);
    lsWs = ws;
    ws.onopen = () => ws.send(JSON.stringify({ action: "your_ip", customerId: "00-0000-0000" }));
    ws.onmessage = (ev) => {
      let d; try { d = JSON.parse(ev.data.toString()); } catch (e) { return; }
      if (d.action === "your_ip") { lsIp = d.ip || ""; resolve(ws); return; }
      if (d.action === "host_lookup" && d.request && d.request.host) {
        const p = lsPending.get(d.request.host);
        if (p) { lsPending.delete(d.request.host); clearTimeout(p.timer); p.resolve(d.cat); }
      }
    };
    ws.onclose = () => { lsWs = null; lsReady = null; for (const [, p] of lsPending) { clearTimeout(p.timer); p.resolve(null); } lsPending.clear(); };
    ws.onerror = () => { try { ws.close(); } catch (e) {} };
  });
  return lsReady;
}
function lsClose() { try { if (lsWs) lsWs.close(); } catch (e) {} }
async function lightspeed(host) {
  try {
    const ws = await lsConnect();
    const cat = await new Promise((resolve) => {
      const timer = setTimeout(() => { lsPending.delete(host); resolve(null); }, 15000);
      lsPending.set(host, { resolve, timer });
      ws.send(JSON.stringify({ action: "dy_lookup", host, ip: lsIp, customerId: "00-0000-0000", noCache: true, agentVersion: "4.3.3.1778959937", os: "cros" }));
    });
    if (cat === null || cat === undefined) return { filter: "Lightspeed", category: "(timeout)", blocked: null };
    const name = LS_NAMES[cat] || ("cat " + cat);
    const blocked = LS_BLOCKED.has(cat);
    const asr = !blocked && LS_ASR.has(cat);
    return { filter: "Lightspeed", category: name + " (cat " + cat + ")" + (asr ? " [school-hours]" : ""), blocked };
  } catch (e) { return { filter: "Lightspeed", category: "(error)", blocked: null }; }
}

const SPECIAL = {
  securly: { label: "Securly", fn: securly },
  lightspeed: { label: "Lightspeed", fn: lightspeed },
};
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
  const filter = SPECIAL[filterKey] || FILTERS[filterKey];
  if (!filter) { console.error(JSON.stringify({ error: "unknown filter: " + filterKey, filters: Object.keys(FILTERS).concat(Object.keys(SPECIAL)) })); process.exit(1); }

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
  lsClose();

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
