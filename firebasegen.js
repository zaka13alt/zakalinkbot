const { execFile } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const FB = "/home/ubuntu/node_modules/.bin/firebase";
const PROJECT = "zaka13";
const STATIC_DIR = "/home/ubuntu/work-zaka-static";
const FJSON = path.join(STATIC_DIR, "firebase.json");
const KEEP = new Set(["zaka13"]);
const LS_PY = "/home/ubuntu/.lstmp/v/bin/python";
const LS_SCRIPT = "/home/ubuntu/.lstmp/check_url.py";
const ENV = { ...process.env, HOME: "/home/ubuntu" };

const A = ["study", "class", "quiz", "lesson", "learn", "scholar", "homework", "notes", "campus", "tutor", "library", "exam", "course", "honors", "reading", "science", "history", "algebra", "geometry", "biology", "civics", "grammar", "spelling"];
const B = ["desk", "prep", "hub", "portal", "zone", "room", "lab", "space", "center", "board", "guide", "corner", "connect", "access", "online", "class", "notes"];

function randName() {
  const a = A[Math.floor(Math.random() * A.length)];
  const b = B[Math.floor(Math.random() * B.length)];
  const h = Math.random().toString(16).slice(2, 8);
  return `${a}-${b}-${h}`.slice(0, 30).replace(/-+$/, "");
}

function run(cmd, args, timeout) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { env: ENV, cwd: STATIC_DIR, timeout, maxBuffer: 16 * 1024 * 1024 }, (e, stdout, stderr) => {
      if (e) { e.stdout = stdout; e.stderr = stderr; return reject(e); }
      resolve({ stdout, stderr });
    });
  });
}

async function listSites() {
  const { stdout } = await run(FB, ["hosting:sites:list", "--project", PROJECT, "--json"], 60000);
  const d = JSON.parse(stdout);
  return ((d.result && d.result.sites) || []).map((s) => ({ id: s.name.split("/").pop(), url: s.defaultUrl }));
}
async function createSite(id) { await run(FB, ["hosting:sites:create", id, "--project", PROJECT, "--non-interactive", "--json"], 60000); }
async function deleteSite(id) { await run(FB, ["hosting:sites:delete", id, "--project", PROJECT, "--force"], 60000); }
async function deploySites(ids) {
  const only = ids.map((i) => "hosting:" + i).join(",");
  await run(FB, ["deploy", "--only", only, "--project", PROJECT, "--non-interactive"], 240000);
}

function lsCheck(host) {
  return new Promise((resolve) => {
    execFile(LS_PY, [LS_SCRIPT, host], { env: ENV, timeout: 35000 }, (e, stdout) => {
      const line = String(stdout || "").trim();
      const m = line.match(/cat\s+(\d+)\s+(.+?)\s+(EXPLICITLY ALLOWED|\*\* BLOCKED \*\*|~school-hours only|allowed)\s*$/i);
      if (!m) return resolve({ cat: null, name: "uncategorized", blocked: false });
      resolve({ cat: m[1], name: m[2].trim(), blocked: /BLOCKED|school-hours/i.test(m[3]) });
    });
  });
}

function readFJ() { return JSON.parse(fs.readFileSync(FJSON, "utf8")); }
function writeFJ(j) { fs.writeFileSync(FJSON, JSON.stringify(j, null, 2) + "\n"); }
function ensureEntries(ids) {
  const j = readFJ();
  if (!Array.isArray(j.hosting)) j.hosting = [j.hosting];
  const have = new Set(j.hosting.map((h) => h.site));
  const tmpl = j.hosting.find((h) => h.site === "zaka13") || j.hosting[0];
  for (const id of ids) {
    if (have.has(id)) continue;
    const e = JSON.parse(JSON.stringify(tmpl));
    e.site = id;
    j.hosting.push(e);
  }
  writeFJ(j);
}
function removeEntries(ids) {
  const j = readFJ();
  if (!Array.isArray(j.hosting)) return;
  const del = new Set(ids);
  j.hosting = j.hosting.filter((h) => !del.has(h.site));
  writeFJ(j);
}

let EmbedBuilder, PermissionFlagsBits, ActionRowBuilder, ButtonBuilder, ButtonStyle;
try { ({ EmbedBuilder, PermissionFlagsBits, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require("discord.js")); } catch (e) {}

function liveCheck(id) {
  const u = `https://${id}.web.app/`;
  return (async () => {
    for (let t = 0; t < 6; t++) {
      try { const r = await fetch(u, { redirect: "manual" }); if (r.status >= 200 && r.status < 400) return true; } catch (_) {}
      await new Promise((r) => setTimeout(r, 4000));
    }
    return false;
  })();
}

async function generateFresh(count) {
  count = Math.min(Math.max(count || 2, 1), 6);
  const notes = [];

  let sites = await listSites();
  const pruned = [];
  for (const s of sites) {
    if (KEEP.has(s.id)) continue;
    let host;
    try { host = new URL(s.url).hostname; } catch (_) { continue; }
    let ls;
    try { ls = await lsCheck(host); } catch (_) { ls = { blocked: false }; }
    if (ls.blocked) { try { await deleteSite(s.id); pruned.push(s.id); } catch (_) {} }
  }
  if (pruned.length) { try { removeEntries(pruned); } catch (_) {} }

  const made = [];
  for (let i = 0; i < count; i++) {
    let id = null;
    for (let t = 0; t < 3; t++) { const cand = randName(); try { await createSite(cand); id = cand; break; } catch (e) {} }
    if (id) made.push(id);
  }
  if (made.length) { try { ensureEntries(made); await deploySites(made); } catch (e) { notes.push("deploy warning: " + String(e.message).slice(0, 80)); } }

  const liveFlags = {};
  await Promise.all(made.map(async (id) => { liveFlags[id] = await liveCheck(id); }));
  return { made, pruned, liveFlags, notes };
}

function generatePanelMessage() {
  const embed = new EmbedBuilder()
    .setTitle("🔥 Fresh zaka links")
    .setColor(0x5865f2)
    .setDescription("Click **Generate link** below and fresh links are made just for you and sent privately. If the school blocks some, click again — new ones are minted on the fly.");
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("fb_generate").setLabel("Generate link").setEmoji("🔥").setStyle(ButtonStyle.Primary)
  );
  return { embeds: [embed], components: [row] };
}

async function handleFirebasePanel(interaction) {
  if (!interaction.memberPermissions || !interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild)) {
    await interaction.reply({ content: "You need the Manage Server permission to open this panel.", ephemeral: true });
    return;
  }
  await interaction.reply(generatePanelMessage());
}

let fbBusy = false;
const fbCooldown = new Map();
const FB_COOLDOWN_MS = 45000;

async function handleGenerateButton(interaction) {
  const now = Date.now();
  const last = fbCooldown.get(interaction.user.id) || 0;
  if (now - last < FB_COOLDOWN_MS) {
    await interaction.reply({ content: `⏳ Give it a sec — you can generate again in ${Math.ceil((FB_COOLDOWN_MS - (now - last)) / 1000)}s.`, ephemeral: true });
    return;
  }
  if (fbBusy) {
    await interaction.reply({ content: "⏳ Someone's generating right now — try again in a few seconds.", ephemeral: true });
    return;
  }
  fbBusy = true;
  fbCooldown.set(interaction.user.id, now);
  await interaction.deferReply({ ephemeral: true });
  try {
    const { made, pruned, liveFlags, notes } = await generateFresh(2);
    const lines = made.length
      ? made.map((id) => `${liveFlags[id] ? "🟢" : "🟡"} https://${id}.web.app\n\u2003https://${id}.firebaseapp.com`).join("\n")
      : "Couldn't mint new sites right now (project quota or name clash). Try again in a moment.";
    const embed = new EmbedBuilder()
      .setTitle("🔥 Your fresh zaka links")
      .setColor(made.length ? 0x2ecc71 : 0xe67e22)
      .setDescription(lines);
    if (pruned.length || notes.length) embed.setFooter({ text: `${pruned.length} blocked site(s) cleared${notes.length ? " · " + notes.join(" · ") : ""}` });
    await interaction.editReply({ embeds: [embed] });
  } catch (e) {
    await interaction.editReply("⚠️ Generation failed: `" + String(e.message).slice(0, 150) + "`");
  } finally {
    fbBusy = false;
  }
}

module.exports = { FB, PROJECT, STATIC_DIR, KEEP, randName, run, listSites, createSite, deleteSite, deploySites, lsCheck, readFJ, writeFJ, ensureEntries, removeEntries, generateFresh, handleFirebasePanel, handleGenerateButton };
