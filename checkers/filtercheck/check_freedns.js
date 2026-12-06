"use strict";
const fs = require("fs");
const https = require("https");
const { FILTERS } = require("./check_filters.js");

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36";

const SQUID_IPS = ["204.110.222.113", "204.110.222.11", "204.110.223.111", "204.110.223.104", "204.110.221.103", "204.110.221.100", "67.226.223.10", "67.226.223.100", "67.226.221.106", "67.226.221.99"];
const SEC_BITS = [
  [0x1n, "Search Engines"], [0x2n, "YouTube"], [0x8n, "Inappropriate Adult Content"], [0x10n, "Drugs/Alcohol"],
  [0x20n, "Gambling"], [0x40n, "Other Adult Content"], [0x80n, "Social Media"], [0x100n, "Anonymous Proxies"],
  [0x200n, "Chat/Messaging"], [0x1000n, "Other Search Engines (no safe search)"], [0x2000n, "Social Networking"],
  [0x4000n, "Web Ads"], [0x8000n, "Streaming Media"], [0x10000n, "Games"], [0x20000n, "Health"], [0x880000n, "Education"],
  [0x40000000000n, "Shopping"], [0x80000000n, "Reference"],
];
const SEC_EDU = 0x880000n;
const SEC_MASK = 0x2n | 0x8n | 0x10n | 0x20n | 0x40n | 0x80n | 0x100n | 0x200n | 0x1000n | 0x2000n | 0x8000n | 0x10000n;

const squidAgent = new https.Agent({ keepAlive: true, maxSockets: 64, rejectUnauthorized: false });
function squidProbe(host, ip) {
  return new Promise((resolve) => {
    const req = https.request({ host: ip, port: 443, servername: host, path: "/", method: "GET", agent: squidAgent, headers: { Host: host, "User-Agent": UA, Accept: "*/*", Connection: "keep-alive" }, rejectUnauthorized: false, timeout: 6000 }, (res) => {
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
let liveSquids = null, squidsPicked = null, squidRR = 0;
function pickSquids() {
  if (squidsPicked) return squidsPicked;
  squidsPicked = (async () => {
    const res = await Promise.all(SQUID_IPS.map(async (ip) => ({ ip, ok: (await squidProbe("itcode.vip", ip)) !== undefined })));
    const live = res.filter((x) => x.ok).map((x) => x.ip);
    liveSquids = live.length ? live : [SQUID_IPS[0]];
    process.stderr.write("[freedns] live Securly squids (" + liveSquids.length + "): " + liveSquids.join(", ") + "\n");
    return liveSquids;
  })();
  return squidsPicked;
}
async function securly(host) {
  const squids = await pickSquids();
  let r = await squidProbe(host, squids[squidRR++ % squids.length]);
  if (r === undefined) r = await squidProbe(host, squids[squidRR++ % squids.length]);
  if (r === undefined) return { filter: "Securly", category: "(no response)", blocked: null };
  if (r === null) return { filter: "Securly", category: "uncategorized", blocked: false };
  const cid = r;
  const c = BigInt(cid);
  const tags = SEC_BITS.filter(([b]) => (c & b) !== 0n).map(([, n]) => n);
  const proxy = (c & 0x100n) !== 0n;
  let blocked;
  if ((c & SEC_EDU) !== 0n) blocked = false; else if ((c & SEC_MASK) !== 0n) blocked = true; else blocked = false;
  return { filter: "Securly", category: (tags.join(", ") || "uncategorized") + (proxy ? " (proxy)" : ""), blocked };
}

const LS_WS = "wss://production-gc.lsfilter.com?a=0ef9b862-b74f-4e8d-8aad-be549c5f452a&customer_id=00-0000-0000&agentType=chrome&agentVersion=4.3.3.1778959937";
const LS_BLOCKED = new Set([0, 2, 4, 8, 12, 13, 21, 28, 31, 32, 33, 38, 39, 42, 60, 66, 67, 70, 71, 72, 94, 100, 101, 102, 112, 113, 116, 117, 118, 126, 133, 134, 135, 137, 139, 144, 200, 201, 202, 203, 1009]);
const LS_ASR = new Set([11, 19, 61]);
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
const MAX_PAGES = 400;
const PAGE_CONCURRENCY = Number(process.env.FREEDNS_PAGE_CONCURRENCY || 6);
const CONC = {
  securly: 64, lightspeed: 64, goguardian: 40, blocksi: 32, blocksiai: 32,
  deledao: 32, fortiguard: 40, linewize: 16, lanschool: 16, senso: 16,
  contentkeeper: 12, aristotle: 16,
};
function concurrencyFor(key) { return Number(process.env.FREEDNS_CONCURRENCY) || CONC[key] || 24; }
const DOMAIN_RE = /edit_domain_id=\d+>([^<]+)<\/a>/g;
const VALID_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i;

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function getPage(page, retryEmpty) {
  const url = REGISTRY + "?page=" + page + "&sort=2&q=";
  for (let attempt = 0; attempt < 4; attempt++) {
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
      if (out.length === 0 && retryEmpty && attempt < 3) { await sleep(700 + Math.random() * 900); continue; }
      return { domains: out, total };
    } catch (e) {
      if (attempt === 3) return { domains: [], total: 0 };
      await sleep(1200 + Math.random() * 800);
    }
  }
  return { domains: [], total: 0 };
}

async function collectDomains(limit) {
  const seen = new Set();
  const first = await getPage(1, false);
  for (const d of first.domains) seen.add(d);
  let totalPages = first.total > 0 ? Math.min(first.total, MAX_PAGES) : MAX_PAGES;
  if (limit) totalPages = Math.min(totalPages, Math.ceil(limit / 100) + 1);

  const queue = [];
  for (let p = 2; p <= totalPages; p++) queue.push(p);
  let qi = 0, pagesScanned = 1;
  async function worker() {
    while (qi < queue.length) {
      const p = queue[qi++];
      const { domains } = await getPage(p, true);
      pagesScanned++;
      for (const d of domains) seen.add(d);
      if (pagesScanned % 20 === 0) process.stderr.write("[freedns] fetched " + pagesScanned + "/" + totalPages + " pages — " + seen.size + " domains\n");
    }
  }
  await Promise.all(Array.from({ length: Math.min(PAGE_CONCURRENCY, queue.length || 1) }, worker));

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

  const concurrency = concurrencyFor(filterKey);
  const rows = await runPool(domains, async (d) => {
    try {
      const r = await filter.fn(d);
      return { domain: d, category: r.category, blocked: r.blocked };
    } catch (e) {
      return { domain: d, category: "(error: " + (e && e.message || e) + ")", blocked: null };
    }
  }, concurrency);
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
    concurrency,
    total: rows.length,
    allowed: allowed.length,
    blocked: blocked.length,
    unknown: unknown.length,
    file: outFile || null,
  }) + "\n");
})().catch((e) => { console.error(JSON.stringify({ error: String(e && e.message || e) })); process.exit(1); });
