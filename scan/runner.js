#!/usr/bin/env node
"use strict";
const puppeteer = require("puppeteer");
const fs = require("fs");
const path = require("path");

const LS_PATH = path.join(__dirname, "vnd.min.js");
const LS_SRC = fs.readFileSync(LS_PATH, "utf8");
// Wrap as a single call-expression so Runtime.evaluate accepts it (one expression,
// internal function declarations still hoist) and CSP never applies.
const WRAPPED = "(function(){\n" + LS_SRC + "\n})();";

// Runs in every page BEFORE page scripts: fakes the minimal chrome.* surface the
// content script needs, makes GET_CONFIG fall back to default config (so detection
// still runs), and captures the DETECTION_REPORT it would send its service worker.
function STUB() {
  try { window.__lsReports = []; } catch (e) {}
  var noop = function () {};
  var later = function (args, cb) { if (typeof cb === "function") setTimeout(function () { try { cb.apply(null, args); } catch (e) {} }, 0); };
  var c = {
    runtime: {
      id: "lsaicheck",
      lastError: undefined,
      getURL: function (p) { return "https://lsaicheck.local/" + p; },
      getManifest: function () { return {}; },
      sendMessage: function (msg, a, b) {
        try {
          if (msg && msg.data && (msg.data.proxy || msg.data.game)) window.__lsReports.push(msg.data);
        } catch (e) {}
        var cb = typeof a === "function" ? a : (typeof b === "function" ? b : null);
        if (cb) later([undefined], cb);
      },
      onMessage: { addListener: noop, removeListener: noop },
      onChanged: { addListener: noop }
    },
    storage: {
      local: {
        get: function (keys, cb) { if (typeof cb === "function") { later([{}], cb); return; } return Promise.resolve({}); },
        set: function (o, cb) { if (typeof cb === "function") later([], cb); return Promise.resolve(); },
        remove: function (k, cb) { if (typeof cb === "function") later([], cb); return Promise.resolve(); }
      },
      onChanged: { addListener: noop }
    },
    tabs: { query: function (q, cb) { if (typeof cb === "function") later([[]], cb); }, sendMessage: noop },
    scripting: { executeScript: function () { return Promise.resolve([]); }, getRegisteredContentScripts: function () { return Promise.resolve([]); } },
    webNavigation: { onCommitted: { addListener: noop } },
    dom: {}
  };
  try { window.chrome = c; } catch (e) { try { Object.defineProperty(window, "chrome", { value: c, configurable: true }); } catch (e2) {} }
}

function out(obj) { process.stdout.write(JSON.stringify(obj) + "\n"); }

(async function () {
  var url = process.argv[2];
  if (!url) { out({ error: "no url" }); process.exit(1); return; }

  var browser = null;
  var done = false;
  var hard = setTimeout(function () {
    if (done) return;
    done = true;
    try { if (browser && browser.process()) browser.process().kill("SIGKILL"); } catch (e) {}
    out({ error: "timeout" });
    process.exit(0);
  }, 60000);

  try {
    browser = await puppeteer.launch({
      headless: true,
      args: [
        "--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage",
        "--disable-gpu", "--no-zygote", "--mute-audio", "--no-first-run",
        "--disable-background-networking", "--disable-extensions",
        "--js-flags=--max-old-space-size=512"
      ]
    });
    var page = await browser.newPage();
    await page.setUserAgent("Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36");
    await page.setViewport({ width: 1280, height: 800 });
    await page.evaluateOnNewDocument(STUB);

    try {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
    } catch (e) { /* keep going even if nav slow/aborted */ }

    await new Promise(function (r) { setTimeout(r, 1500); });

    try {
      await page.evaluate(WRAPPED);
    } catch (e) {
      try {
        await page.evaluate(function (src) {
          var s = document.createElement("script");
          s.textContent = src;
          (document.head || document.documentElement).appendChild(s);
          s.remove();
        }, WRAPPED);
      } catch (e2) {}
    }

    // LS stages scans at ~0.1s, 2.5s and ~8s after init; wait past the last one.
    await new Promise(function (r) { setTimeout(r, 9500); });

    var reports = [];
    try { reports = await page.evaluate(function () { return window.__lsReports || []; }); } catch (e) {}

    var finalUrl = url, title = "";
    try { finalUrl = page.url(); } catch (e) {}
    try { title = await page.title(); } catch (e) {}

    done = true;
    clearTimeout(hard);
    try { await browser.close(); } catch (e) {}

    var proxy = { detected: false, confidence: 0, level: "none", triggeredDetectors: [] };
    var game = { detected: false, score: 0 };
    for (var i = 0; i < reports.length; i++) {
      var r = reports[i] || {};
      if (r.proxy) {
        if (r.proxy.detected) proxy.detected = true;
        if ((r.proxy.confidence || 0) > proxy.confidence) {
          proxy.confidence = r.proxy.confidence || 0;
          proxy.level = r.proxy.level || proxy.level;
          proxy.triggeredDetectors = r.proxy.triggeredDetectors || proxy.triggeredDetectors;
        }
      }
      if (r.game) {
        if (r.game.detected) game.detected = true;
        if ((r.game.score || 0) > game.score) game.score = r.game.score || 0;
      }
    }
    out({ url: url, finalUrl: finalUrl, title: title, reports: reports.length, proxy: proxy, game: game });
    process.exit(0);
  } catch (e) {
    done = true;
    clearTimeout(hard);
    try { if (browser) await browser.close(); } catch (_) {}
    out({ error: String((e && e.message) || e) });
    process.exit(0);
  }
})();
