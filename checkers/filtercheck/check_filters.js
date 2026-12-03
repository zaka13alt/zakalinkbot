"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const DIR = __dirname;
const ggcats = JSON.parse(fs.readFileSync(path.join(DIR, "goguardian.json"), "utf8"));
const bcats = JSON.parse(fs.readFileSync(path.join(DIR, "blocksi.json"), "utf8"));
const lscats = JSON.parse(fs.readFileSync(path.join(DIR, "lanschool.json"), "utf8"));
const scats = JSON.parse(fs.readFileSync(path.join(DIR, "senso.json"), "utf8"));
const dcats = JSON.parse(fs.readFileSync(path.join(DIR, "deledao.json"), "utf8"));
const fgcats = JSON.parse(fs.readFileSync(path.join(DIR, "fortiguard.json"), "utf8"));
const ckcats = JSON.parse(fs.readFileSync(path.join(DIR, "contentkeeper.json"), "utf8"));
const CK_HOST = process.env.CK_HOST || "ckf01.millsapisd.net";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36";
const TIMEOUT = 15000;

function clean(u) { return u.replace(/^https?:\/\//, "").split("/")[0]; }

async function fetchT(url, opts = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TIMEOUT);
  try { return await fetch(url, { ...opts, signal: ctl.signal }); }
  finally { clearTimeout(t); }
}

function md5(d) { return Uint8Array.from(crypto.createHash("md5").update(Buffer.from(d)).digest()); }
function concat(...a) { let n = a.reduce((s, x) => s + x.length, 0), o = new Uint8Array(n), off = 0; for (const x of a) { o.set(x, off); off += x.length; } return o; }
function evp(pw, salt) { let d = new Uint8Array(0), p = new Uint8Array(0); while (d.length < 48) { p = md5(concat(p, pw, salt)); d = concat(d, p); } return { key: d.slice(0, 32), iv: d.slice(32, 48) }; }
function decOpenSSL(b64, pw) {
  const raw = Uint8Array.from(Buffer.from(b64, "base64"));
  if (Buffer.from(raw.slice(0, 8)).toString() !== "Salted__") throw new Error("bad salt header");
  const salt = raw.slice(8, 16), ct = raw.slice(16);
  const { key, iv } = evp(pw, salt);
  const dc = crypto.createDecipheriv("aes-256-cbc", Buffer.from(key), Buffer.from(iv));
  return Buffer.concat([dc.update(Buffer.from(ct)), dc.final()]).toString("utf8");
}

const GG_ORGRAND = process.env.GOGUARDIAN_ORGRAND || "ccajkibjnganmdhmmbnkljcnfhmkmopj";
const GG_EXTVER = "4.0.7053.1";
let ggTokenCache = process.env.GOGUARDIAN_TOKEN || null;
async function ggToken() {
  if (ggTokenCache) return ggTokenCache;
  const r = await fetchT("https://extapi.goguardian.com/api/v1/ext/register", {
    method: "POST",
    headers: { "Content-Type": "application/json", extensionversion: GG_EXTVER, accept: "*/*" },
    body: JSON.stringify({ orgRands: [GG_ORGRAND] }),
  });
  const j = await r.json();
  if (!j.compRandUuid) throw new Error("register: " + (j.message || "no token"));
  ggTokenCache = j.compRandUuid;
  return ggTokenCache;
}
async function goguardian(url) {
  try {
    const tok = await ggToken();
    const r = await fetchT("https://panther.goguardian.com/api/v1/ext/fullurl/categories?url=" + encodeURIComponent(clean(url)), {
      headers: { authorization: tok, extensionversion: GG_EXTVER, accept: "*/*" },
    });
    const j = await r.json();
    const cats = (j.categories && j.categories[0] && j.categories[0].cats) || [];
    const pairs = cats.filter((c) => ggcats[c]).map((c) => ({ name: ggcats[c][0], blocked: ggcats[c][1] }));
    return { filter: "GoGuardian", category: pairs.map((p) => p.name).join(", ") || "Uncategorized", blocked: pairs.some((p) => p.blocked) };
  } catch (e) { return { filter: "GoGuardian", category: "(error: " + e.message + ")", blocked: null }; }
}

async function blocksiWeb(url) {
  try {
    const j = await (await fetchT("https://service1.blocksi.net/getRating.json?url=" + clean(url))).json();
    const c = bcats.web[String(j.Category)];
    if (!c) return { filter: "Blocksi Web", category: "Unknown (cat " + j.Category + ")", blocked: true };
    return { filter: "Blocksi Web", category: c.cat + ": " + c.name, blocked: c.blocked };
  } catch (e) { return { filter: "Blocksi Web", category: "(error)", blocked: null }; }
}

async function blocksiAI(url) {
  try {
    const j = await (await fetchT("https://api.blocksi.net/url-classifier-llm/predict_url", {
      method: "POST",
      headers: { accept: "*/*", authorization: "Basic QXp6YXo6QmxvY2tzaUthcmlt", "content-type": "application/json" },
      body: JSON.stringify({ url: clean(url) }),
    })).json();
    const cat = ("document" in j) ? j.document.predicted_specific_category : j.predicted_specific_category;
    let blocked = true;
    for (const k in bcats.ai) { if (bcats.ai[k].name === cat && bcats.ai[k].blocked === false) { blocked = false; break; } }
    return { filter: "Blocksi AI", category: (cat === "Specific Category" || !cat) ? "Unknown" : cat, blocked };
  } catch (e) { return { filter: "Blocksi AI", category: "(error)", blocked: null }; }
}

const LW_BLOCK = ["animeandmanga", "dynamicdns", "trackers", "celebrities", "entertainment", "humouranddistractions", "livestreaming", "media", "socialmediaandcommunication", "marijuana", "crypto", "gamestorespublishers", "videogames", "blocklist.proxies", "aitools", "blocklist.dating", "blocklist.piracy", "whatsmyipservices", "p2p", "unsafesearchengines", "porn", "extreme", "malware", "matureandexplicit", "gamingresources", "offensive"];
async function linewize(url) {
  try {
    const j = await (await fetchT("https://mvgateway.syd-1.linewize.net/get/verdict?deviceid=PHYS-SMIC-US-0000-3190&cev=3.3.0&identity=null&requested_website=" + encodeURIComponent(clean(url)))).json();
    const strip = (s) => s ? s.replaceAll("sphirewall.application.", "").replaceAll("sphirewall.category.", "") : s;
    let sub = strip(j.signatures && j.signatures.subCategory) || "Not rated";
    let cat = strip(j.signatures && j.signatures.category);
    let blocked = LW_BLOCK.includes(cat) || LW_BLOCK.includes(sub);
    if (sub === "Not rated") blocked = false;
    if (sub.startsWith("blocklist.")) blocked = true;
    return { filter: "Linewize", category: sub, blocked };
  } catch (e) { return { filter: "Linewize", category: "(error)", blocked: null }; }
}

async function lanschool(url) {
  const base = process.env.LANSCHOOL_URL || "https://filter.wavenetcloud.netsweeper.com:3431";
  try {
    const lookup = Buffer.from("001 https://" + clean(url) + " - - - - 3372822944").toString("base64");
    const text = await (await fetchT(base + "/" + lookup)).text();
    if (text.startsWith("ALLOW")) return { filter: "Lanschool", category: "Allowed", blocked: false };
    const m = text.match(/[?&]cat=([^&\s]+)/);
    const cat = m ? m[1].split(",").map((id) => lscats[id] || id).join(", ") : "Unknown";
    return { filter: "Lanschool", category: cat, blocked: true };
  } catch (e) { return { filter: "Lanschool", category: "(error)", blocked: null }; }
}

async function senso(url) {
  try {
    const arr = await (await fetchT("https://filtering.senso.cloud/filter/lookup?url=https://" + clean(url))).json();
    const names = []; let blocked = false;
    for (const c of arr) { if (scats[c]) { names.push(scats[c][0]); if (scats[c][1]) blocked = true; } }
    if (!names.length) return { filter: "Senso", category: "Uncategorized", blocked: true };
    return { filter: "Senso", category: [...new Set(names)].join(", "), blocked };
  } catch (e) { return { filter: "Senso", category: "(error)", blocked: null }; }
}

const DELEDAO_AUTH = "56afc0786f82c9e6fc4d49b5e63789dd";
const dblock = {}; for (const id in dcats) dblock[dcats[id][0]] = dcats[id][1];
async function deledao(url) {
  try {
    const host = clean(url);
    const g = await (await fetchT("https://cc.deledao.com/GetCategory", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ version: "1.2", auth: DELEDAO_AUTH, hostlist: [host] }),
    })).json();
    const dcl = g.DomainCategoryList || [];
    if (dcl.length && dcl[0].Cats && dcl[0].Cats[0] !== 0) {
      const names = dcl[0].Cats.filter((c) => dcats[c]).map((c) => dcats[c][0]);
      const blocked = dcl[0].Cats.some((c) => dcats[c] && dcats[c][1]);
      return { filter: "Deledao", category: names.join(", ") || "cat " + dcl[0].Cats[0], blocked };
    }
    let text = "";
    try {
      const html = await (await fetchT("https://" + host)).text();
      text = html.replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<style[\s\S]*?<\/style>/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 8000);
    } catch (e) {}
    if (!text) return { filter: "Deledao", category: "Uncategorized", blocked: false };
    const t = await (await fetchT("https://tx.deledao.com/GetTextCategory", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ version: "1.2", auth: DELEDAO_AUTH, url: "https://" + host, textArray: [{ text, lang: "en" }] }),
    })).json();
    const c = t.Results && t.Results[0] && t.Results[0].Categories && t.Results[0].Categories[0];
    if (c && c.Label && c.Label !== "Unclassified") {
      return { filter: "Deledao", category: c.Label + " (text " + Math.round(c.Prob * 100) + "%)", blocked: dblock[c.Label] !== undefined ? dblock[c.Label] : true };
    }
    return { filter: "Deledao", category: "Uncategorized", blocked: false };
  } catch (e) { return { filter: "Deledao", category: "(error)", blocked: null }; }
}

async function fortiguard(url) {
  try {
    const r = await (await fetchT("https://wsfgd1.fortiguard.net:3400/service/wfquery?protver=1.0&cltkey=bossbaby&emssn=lol&clttype=ie&type=cate&catver=10&qurl=" + encodeURIComponent(clean(url)))).json();
    const cats = r.data || [];
    if (!cats.length) return { filter: "FortiGuard", category: "Not Rated", blocked: true };
    const pairs = cats.map((c) => fgcats[c] || { category: "Unknown (" + c + ")", blocked: true });
    return { filter: "FortiGuard", category: pairs.map((p) => p.category).join(", "), blocked: pairs.some((p) => p.blocked) };
  } catch (e) { return { filter: "FortiGuard", category: "(error)", blocked: null }; }
}

async function contentkeeper(url) {
  try {
    const d = clean(url);
    const r = await fetchT("https://" + CK_HOST + "/cgi-bin/ck/re_u.cgi", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ USER: "", URL_AREA: d, NUM_SUBMIT_URL: "1", SEL_1: "29", CAT_1: "-1", URL_1: d, DAT_1: "Global", SUBMIT_SITE_SECOND_CANCEL: "Cancel" }).toString(),
    });
    const html = await r.text();
    const m = html.match(/color: ?Blue;?'>([^<]+)<\/td>/) || html.match(/color: ?#ff0000;?'>([^<]+)<\/td>/);
    if (!m) return { filter: "ContentKeeper", category: "(no verdict)", blocked: null };
    const cat = m[1].trim();
    const loc = (html.match(/name='DAT_1' value='([^']*)'/) || [])[1];
    return { filter: "ContentKeeper", category: cat + (loc && loc !== "n/a" ? " (" + loc + ")" : ""), blocked: ckcats[cat] ? ckcats[cat] === "B" : true };
  } catch (e) { return { filter: "ContentKeeper", category: "(error)", blocked: null }; }
}

const ARISTOTLE_TENANT = process.env.ARISTOTLE_TENANT || "hamiltoncstn.aristotleinsight.com";
const ARISTOTLE_KEY = "aristotle-chrome-agent";
const ARISTOTLE_SECRET = "bc49421b5659aa068f58f37986e8485bfb9d0de3c8b7bc52bdbcae18903a443c0b039339039440f943fb8bc42019ffa8a2658fc1a149ee686f18bf830b47ee85";
function aUuid() { return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => { const r = Math.random() * 16 | 0; return (c === "x" ? r : (r & 0x3 | 0x8)).toString(16); }); }
async function aristotlek12(url) {
  return new Promise((resolve) => {
    try {
      const ws = new WebSocket("wss://" + ARISTOTLE_TENANT + "/wss/wf?ssId=" + aUuid());
      const to = setTimeout(() => { try { ws.close(); } catch (e) {} resolve({ filter: "AristotleK12", category: "(timeout)", blocked: null }); }, TIMEOUT);
      ws.onopen = () => ws.send(JSON.stringify({ cmd: 0, auth: true, key: ARISTOTLE_KEY, secret: ARISTOTLE_SECRET, guid: aUuid(), os: "win", user_id: "checker", connect_time: new Date().toUTCString(), version: "1.0.0" }));
      ws.onmessage = (ev) => {
        let d; try { d = JSON.parse(ev.data.toString()); } catch (e) { return; }
        if (d.authenticated !== undefined) {
          if (!d.authenticated) { clearTimeout(to); ws.close(); return resolve({ filter: "AristotleK12", category: "(auth failed)", blocked: null }); }
          return ws.send(JSON.stringify({ cmd: 2, msgId: aUuid(), url: clean(url), type: "main_frame" }));
        }
        if (d.msgId) { clearTimeout(to); ws.close(); resolve({ filter: "AristotleK12", category: d.category || d.block_type || "Uncategorized", blocked: !!d.block }); }
      };
      ws.onerror = (e) => { clearTimeout(to); resolve({ filter: "AristotleK12", category: "(error)", blocked: null }); };
    } catch (e) { resolve({ filter: "AristotleK12", category: "(error)", blocked: null }); }
  });
}

const FILTERS = {
  goguardian: { label: "GoGuardian", fn: goguardian },
  blocksi: { label: "Blocksi Web", fn: blocksiWeb },
  blocksiai: { label: "Blocksi AI", fn: blocksiAI },
  linewize: { label: "Linewize", fn: linewize },
  lanschool: { label: "Lanschool", fn: lanschool },
  senso: { label: "Senso", fn: senso },
  deledao: { label: "Deledao", fn: deledao },
  fortiguard: { label: "FortiGuard", fn: fortiguard },
  contentkeeper: { label: "ContentKeeper", fn: contentkeeper },
  aristotle: { label: "AristotleK12", fn: aristotlek12 },
};

module.exports = { clean, goguardian, blocksiWeb, blocksiAI, linewize, lanschool, senso, deledao, fortiguard, contentkeeper, aristotlek12, FILTERS };

if (require.main === module) {
  (async () => {
    const url = process.argv[2];
    if (!url) { console.error("usage: check_filters.js <url>"); process.exit(1); }
    const results = await Promise.all([goguardian(url), blocksiWeb(url), blocksiAI(url), linewize(url), lanschool(url), senso(url), deledao(url), fortiguard(url), contentkeeper(url), aristotlek12(url)]);
    process.stdout.write(JSON.stringify(results) + "\n");
  })().catch((e) => { console.error(JSON.stringify([{ filter: "fatal", category: String(e && e.message || e), blocked: null }])); process.exit(1); });
}
