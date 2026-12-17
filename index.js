require("dotenv").config();

const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { handleFirebasePanel, handleGenerateButton } = require("./firebasegen");
const lsadmin = require("./lsadmin");

const {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  Client,
  EmbedBuilder,
  Events,
  GatewayIntentBits,
  PermissionFlagsBits,
  StringSelectMenuBuilder
} = require("discord.js");

const linksPath = path.join(__dirname, "links.json");
// Discord limits: 4096 chars per embed description, 10 embeds and 6000 embed
// chars per message. Links are listed in descriptions and split to fit.
const EMBED_DESC_MAX = 4000;
const MESSAGE_EMBED_CHARS_MAX = 5800;
const MESSAGE_EMBEDS_MAX = 10;
const MAX_CATEGORIES = 25; // Discord select menus allow at most 25 options.

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages]
});

function loadCategories() {
  const data = JSON.parse(fs.readFileSync(linksPath, "utf8"));

  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("links.json must contain a JSON object of categories.");
  }

  return data;
}

function saveCategories(categories) {
  fs.writeFileSync(linksPath, `${JSON.stringify(categories, null, 2)}\n`);
}

function makeCategoryMenu(categories) {
  const options = Object.keys(categories).map((category) => ({
    label: category.slice(0, 100),
    value: category
  }));

  const menu = new StringSelectMenuBuilder()
    .setCustomId("panel_category")
    .setPlaceholder("Choose a category")
    .addOptions(options);

  return new ActionRowBuilder().addComponents(menu);
}

// A link entry in links.json is either a URL string or { "url": ..., "note": ... }.
const linkUrl = (entry) => (typeof entry === "string" ? entry : entry && entry.url) || "";
const linkNote = (entry) => (entry && typeof entry === "object" && entry.note ? String(entry.note) : "");

function renderOne(categories, catIdx, index) {
  const category = Object.keys(categories)[catIdx] || "";
  const all = (categories[category] || []).filter((entry) => linkUrl(entry));
  const len = all.length;
  const i = ((index % len) + len) % len;
  const entry = all[i];
  const note = linkNote(entry);
  const embed = new EmbedBuilder()
    .setTitle(category.slice(0, 256))
    .setDescription(`<${linkUrl(entry)}>${note ? `\n${note}` : ""}`)
    .setFooter({ text: `Link ${i + 1} of ${len}` });
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`dispense:${catIdx}:${(i + 1) % len}`)
      .setLabel(len > 1 ? "Another link" : "Reload")
      .setStyle(ButtonStyle.Secondary)
  );
  return { embeds: [embed], components: [row] };
}

// Build the link list as embeds, grouped into messages that fit Discord's limits.
function buildLinkMessages(category, links) {
  const lines = links
    .filter((entry) => linkUrl(entry))
    .map((entry, i) => {
      const note = linkNote(entry);
      return `${i + 1}. <${linkUrl(entry)}>${note ? ` (${note})` : ""}`;
    });
  const descriptions = [];
  let current = "";
  for (const line of lines) {
    const piece = line.slice(0, EMBED_DESC_MAX);
    if (current && current.length + 1 + piece.length > EMBED_DESC_MAX) {
      descriptions.push(current);
      current = "";
    }
    current = current ? `${current}\n${piece}` : piece;
  }
  if (current) descriptions.push(current);

  const messages = [];
  let embeds = [];
  let chars = 0;
  descriptions.forEach((desc, i) => {
    const title = i === 0 ? category.slice(0, 256) : `${category.slice(0, 240)} (cont.)`;
    const size = title.length + desc.length;
    if (embeds.length && (embeds.length >= MESSAGE_EMBEDS_MAX || chars + size > MESSAGE_EMBED_CHARS_MAX)) {
      messages.push(embeds);
      embeds = [];
      chars = 0;
    }
    embeds.push(new EmbedBuilder().setTitle(title).setDescription(desc));
    chars += size;
  });
  if (embeds.length) messages.push(embeds);
  return messages;
}

function isHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

// Accept "https://itcode.vip" with optional comment text around it: pull out
// the first http(s) URL, and whatever else was typed becomes the note. Returns
// null when there's no URL in the input.
const stripWrap = (s) =>
  s.replace(/^[([{<"']+/, "").replace(/[)\]}>"'.,]+$/, "");

function parseLinkInput(raw) {
  const tokens = String(raw).split(/\s+/).filter(Boolean);
  const i = tokens.findIndex((t) => isHttpUrl(stripWrap(t)));
  if (i === -1) return null;
  const url = stripWrap(tokens[i]);
  const note = tokens
    .filter((_, j) => j !== i)
    .join(" ")
    .replace(/^[([{<]\s*/, "")
    .replace(/\s*[)\]}>]$/, "")
    .trim();
  return { url, note };
}

client.once(Events.ClientReady, (readyClient) => {
  console.log(`Logged in as ${readyClient.user.tag}`);
});

client.on(Events.GuildMemberAdd, (member) => { lsadmin.onMemberJoin(member).catch(() => {}); });
client.on(Events.GuildMemberUpdate, (oldM, newM) => { lsadmin.onMemberUpdate(oldM, newM).catch(() => {}); });
client.on(Events.MessageCreate, (message) => { lsadmin.onMessage(message).catch(() => {}); });

// Serialize headless-browser scans: never run more than one Chromium at a time.
let __lsAiChain = Promise.resolve();
function runLsAiCheck(url) {
  const job = __lsAiChain.then(
    () =>
      new Promise((resolve) => {
        execFile(
          "/usr/bin/node",
          ["/opt/ls-ai-check/runner.js", url],
          { timeout: 75000, maxBuffer: 2 * 1024 * 1024 },
          (err, stdout) => {
            let res = null;
            try {
              const last = String(stdout || "").trim().split("\n").filter(Boolean).pop() || "{}";
              res = JSON.parse(last);
            } catch (e) {
              res = null;
            }
            if (!res) res = { error: err && err.killed ? "timeout" : "no output" };
            resolve(res);
          }
        );
      })
  );
  __lsAiChain = job.catch(() => {});
  return job;
}

client.on(Events.InteractionCreate, async (interaction) => {
  lsadmin.onInteraction(interaction).catch(() => {});
  try { if (await lsadmin.gateGrab(interaction)) return; } catch (_) {}
  if (interaction.isChatInputCommand() && interaction.commandName === "genzakacdn") {
    try { return await require("./genzakacdn.js").handle(interaction); }
    catch (e) {
      try { const m = String(e && e.message || e).slice(0, 1800);
        if (interaction.deferred || interaction.replied) await interaction.editReply("genzakacdn error: " + m);
        else await interaction.reply({ content: "genzakacdn error: " + m }); } catch {}
      return;
    }
  }
  if (interaction.isChatInputCommand() && interaction.commandName === "config") {
    try { return await lsadmin.handleConfig(interaction); }
    catch (e) {
      console.error("[config]", e && e.stack || e);
      try { const m = String(e && e.message || e).slice(0, 1800);
        if (interaction.deferred || interaction.replied) await interaction.editReply("config error: " + m);
        else await interaction.reply({ content: "config error: " + m, ephemeral: true }); } catch {}
      return;
    }
  }
  if (interaction.isChatInputCommand() && interaction.commandName === "lightspeedcheck") {
    const input = interaction.options.getString("url", true).trim();
    let host;
    try {
      host = new URL(input.includes("://") ? input : "https://" + input).hostname;
    } catch (e) {
      await interaction.reply({ content: "Give me a valid URL or domain, e.g. `itcode.vip`.", ephemeral: true });
      return;
    }
    await interaction.deferReply();
    execFile("/home/ubuntu/.lstmp/v/bin/python", ["/home/ubuntu/.lstmp/check_url.py", host], { timeout: 30000 }, async (err, stdout) => {
      try {
        const line = String(stdout || "").trim();
        const m = line.match(/cat\s+(\d+)\s+(.+?)\s+(EXPLICITLY ALLOWED|\*\* BLOCKED \*\*|~school-hours only|allowed)\s*$/i);
        if (!m) {
          await interaction.editReply(`\`${host}\` — Lightspeed returned no category (uncategorized / timeout).`);
          return;
        }
        const status = m[3].trim();
        let verdict, color;
        if (/BLOCKED/i.test(status)) { verdict = "⛔ Blocked"; color = 0xe01e37; }
        else if (/school-hours/i.test(status)) { verdict = "🕘 Blocked during school hours"; color = 0xf39c12; }
        else if (/EXPLICITLY/i.test(status)) { verdict = "✅ Explicitly allowed"; color = 0x2ecc71; }
        else { verdict = "✅ Allowed"; color = 0x2ecc71; }
        const embed = new EmbedBuilder()
          .setTitle(`Lightspeed category — ${host}`)
          .setDescription(`**Category:** ${m[2].trim()} (cat ${m[1]})\n${verdict}`)
          .setColor(color);
        await interaction.editReply({ embeds: [embed] });
      } catch (e2) {
        await interaction.editReply(`Error checking \`${host}\`.`);
      }
    });
    return;
  }

  if (interaction.isChatInputCommand() && interaction.commandName === "securlycheck") {
    const input = interaction.options.getString("url", true).trim();
    let host;
    try {
      host = new URL(input.includes("://") ? input : "https://" + input).hostname;
    } catch (e) {
      await interaction.reply({ content: "Give me a valid URL or domain, e.g. `itcode.vip`.", ephemeral: true });
      return;
    }
    await interaction.deferReply();
    execFile("/home/ubuntu/.lstmp/check_securly.sh", [host], { timeout: 60000 }, async (err, stdout) => {
      try {
        const names = { "us-east": "US-East", "us-west": "US-West", "us-central": "US-Central", "oregon": "Oregon", "uk": "UK" };
        const order = ["us-east", "us-west", "us-central", "oregon", "uk"];
        const byRegion = {};
        let anyBlocked = false, anyData = false;
        for (const raw of String(stdout || "").split("\n")) {
          const l = raw.trim();
          if (!l) continue;
          const m = l.match(/^(us-central|us-east|us-west|oregon|uk)\s+cid=(\d+)\s+(0x[0-9a-f]+)\s+(.+?)\s+=>\s+(likely blocked|likely unblocked)(\s+\(proxy\))?\s*$/i);
          const nr = l.match(/^(us-central|us-east|us-west|oregon|uk)\s+\S+\s+\(no response\)/i);
          if (m) {
            const blocked = /^likely blocked$/i.test(m[5]);
            const proxy = !!m[6];
            if (blocked) anyBlocked = true;
            anyData = true;
            byRegion[m[1]] = { cats: m[4].trim(), blocked, proxy };
          } else if (nr) {
            byRegion[nr[1]] = null;
          }
        }
        if (!anyData) {
          await interaction.editReply(`\`${host}\` — Securly returned no category in any region (uncategorized / never crawled).`);
          return;
        }
        const desc = order
          .filter((r) => r in byRegion)
          .map((r) => {
            const v = byRegion[r];
            if (!v) return `**${names[r]}:** — (no response)`;
            const mark = v.blocked ? "⛔ likely blocked" : "✅ likely unblocked";
            return `**${names[r]}:** ${v.cats} — ${mark}${v.proxy ? " (proxy)" : ""}`;
          })
          .join("\n");
        const embed = new EmbedBuilder()
          .setTitle(`Securly category — ${host}`)
          .setDescription(desc)
          .setColor(anyBlocked ? 0xe01e37 : 0x2ecc71)
          .setFooter({ text: "verdict = typical school policy (blocks YouTube/proxy/social/games/streaming/adult/etc.)" });
        await interaction.editReply({ embeds: [embed] });
      } catch (e2) {
        await interaction.editReply(`Error checking \`${host}\`.`);
      }
    });
    return;
  }

  if (interaction.isChatInputCommand() && interaction.commandName === "lightspeedaicheck") {
    const input = interaction.options.getString("url", true).trim();
    let url, host;
    try {
      const u = new URL(input.includes("://") ? input : "https://" + input);
      if (!/^https?:$/.test(u.protocol)) throw new Error("proto");
      url = u.toString();
      host = u.hostname;
    } catch (e) {
      await interaction.reply({ content: "Give me a valid http(s) URL, e.g. `https://itcode.vip`.", ephemeral: true });
      return;
    }
    await interaction.deferReply();
    try {
      const r = await runLsAiCheck(url);
      if (!r || r.error) {
        await interaction.editReply(`\`${host}\` — on-device scan failed (${(r && r.error) || "no result"}).`);
        return;
      }
      const p = r.proxy || {};
      const g = r.game || {};
      const dets = (p.triggeredDetectors || []).slice(0, 10).join(", ");
      let verdict, color;
      if (p.detected) {
        verdict = "⛔ Flagged as **PROXY** by Lightspeed's on-device detector";
        color = 0xe01e37;
      } else if (g.detected) {
        verdict = "🎮 Flagged as **GAMES** by Lightspeed's on-device detector";
        color = 0xf39c12;
      } else {
        verdict = "✅ Not flagged by Lightspeed's on-device detector";
        color = 0x2ecc71;
      }
      const desc =
        `${verdict}\n` +
        `**Proxy:** ${p.detected ? "yes" : "no"} · confidence ${p.confidence || 0} (${p.level || "none"})` +
        (dets ? `\n**Triggered:** ${dets}` : "") +
        `\n**Games:** ${g.detected ? "yes" : "no"} · score ${g.score || 0}`;
      const embed = new EmbedBuilder()
        .setTitle(`Lightspeed on-device scan — ${host}`)
        .setURL(url)
        .setDescription(desc)
        .setFooter({ text: "Rendered headless; reflects client-side heuristics, not the category DB." })
        .setColor(color);
      await interaction.editReply({ embeds: [embed] });
    } catch (e2) {
      await interaction.editReply(`Error scanning \`${host}\`.`);
    }
    return;
  }

  if (interaction.isChatInputCommand() && interaction.commandName === "checkall") {
    const input = interaction.options.getString("url", true).trim();
    let url, host;
    try {
      const u = new URL(input.includes("://") ? input : "https://" + input);
      url = u.toString();
      host = u.hostname;
    } catch (e) {
      await interaction.reply({ content: "Give me a valid URL or domain, e.g. `itcode.vip`.", ephemeral: true });
      return;
    }
    await interaction.deferReply();
    const run = (cmd, args, timeout) =>
      new Promise((res) => execFile(cmd, args, { timeout, maxBuffer: 2 * 1024 * 1024 }, (err, stdout) => res(String(stdout || ""))));
    const line = (filter, cat, blocked) =>
      `${blocked === true ? "⛔" : blocked === false ? "✅" : "▪️"} **${filter}:** ${cat}`;
    try {
      const [securlyOut, lsOut, filtersOut, ciscoOut, aiRes] = await Promise.all([
        run("/home/ubuntu/.lstmp/check_securly.sh", [host], 60000),
        run("/home/ubuntu/.lstmp/v/bin/python", ["/home/ubuntu/.lstmp/check_url.py", host], 30000),
        run("ip", ["netns", "exec", "mv", "node", "/home/ubuntu/.lstmp/filtercheck/check_filters.js", host], 45000),
        run("node", ["/home/ubuntu/.lstmp/filtercheck/check_cisco.js", host], 95000),
        runLsAiCheck(url).catch(() => null),
      ]);
      const lines = [];
      let anyBlocked = false;

      {
        let cats = null, blocked = false, proxy = false, data = false;
        for (const raw of securlyOut.split("\n")) {
          const m = raw.trim().match(/^(us-central|us-east|us-west|oregon|uk)\s+cid=(\d+)\s+(0x[0-9a-f]+)\s+(.+?)\s+=>\s+(likely blocked|likely unblocked)(\s+\(proxy\))?\s*$/i);
          if (m) { data = true; if (cats === null) cats = m[4].trim(); if (/^likely blocked$/i.test(m[5])) blocked = true; if (m[6]) proxy = true; }
        }
        if (data) { if (blocked) anyBlocked = true; lines.push(line("Securly", (cats || "?") + (proxy ? " (proxy)" : ""), blocked)); }
        else lines.push(line("Securly", "uncategorized", null));
      }

      {
        const m = lsOut.trim().match(/cat\s+(\d+)\s+(.+?)\s+(EXPLICITLY ALLOWED|\*\* BLOCKED \*\*|~school-hours only|allowed)\s*$/i);
        if (m) { const bl = /BLOCKED|school-hours/i.test(m[3]); if (bl) anyBlocked = true; lines.push(line("Lightspeed", `${m[2].trim()} (cat ${m[1]})`, bl)); }
        else lines.push(line("Lightspeed", "uncategorized", null));
      }

      if (aiRes && !aiRes.error) {
        const p = aiRes.proxy || {}, g = aiRes.game || {};
        const hit = !!(p.detected || g.detected);
        if (hit) anyBlocked = true;
        lines.push(line("Lightspeed (on-device)", p.detected ? `proxy ${p.confidence || 0}% (${p.level || "?"})` : g.detected ? `games ${g.score || 0}` : "not flagged", hit));
      } else {
        lines.push(line("Lightspeed (on-device)", "(scan failed)", null));
      }

      try {
        for (const r of JSON.parse(filtersOut.trim() || "[]")) {
          if (r.blocked === true) anyBlocked = true;
          lines.push(line(r.filter, r.category, r.blocked));
        }
      } catch (e) {
        lines.push(line("GoGuardian / Blocksi / Linewize / Lanschool", "(checker error)", null));
      }

      try {
        const r = JSON.parse(ciscoOut.trim() || "{}");
        if (r.filter) { if (r.blocked === true) anyBlocked = true; lines.push(line(r.filter, r.category, r.blocked)); }
      } catch (e) {
        lines.push(line("Cisco (Talos)", "(checker error)", null));
      }

      const embed = new EmbedBuilder()
        .setTitle(`Filter check — ${host}`)
        .setDescription(lines.join("\n"))
        .setColor(anyBlocked ? 0xe01e37 : 0x2ecc71)
        .setFooter({ text: "⛔ blocked · ✅ allowed · ▪️ uncategorized/unknown" });
      await interaction.editReply({ embeds: [embed] });
    } catch (e2) {
      await interaction.editReply(`Error checking \`${host}\`.`);
    }
    return;
  }

  if (interaction.isChatInputCommand() && interaction.commandName === "freedns") {
    const filterKey = interaction.options.getString("filter", true);
    const count = interaction.options.getInteger("count") || 0;
    const labels = {
      securly: "Securly", lightspeed: "Lightspeed",
      goguardian: "GoGuardian", blocksi: "Blocksi Web", blocksiai: "Blocksi AI",
      linewize: "Linewize", lanschool: "Lanschool", senso: "Senso", deledao: "Deledao",
      fortiguard: "FortiGuard", contentkeeper: "ContentKeeper", aristotle: "AristotleK12",
      zscaler: "Zscaler",
    };
    const label = labels[filterKey] || filterKey;
    const channel = interaction.channel;
    await interaction.deferReply();
    await interaction.editReply(`Scanning the full FreeDNS public registry (~208 pages) against **${label}**${count ? ` (first ${count} domains)` : ""}. This runs in the background — I'll post the results file here when it's done (can take several minutes).`);
    const outFile = `/tmp/freedns-${filterKey}-${Date.now()}.txt`;
    const domainsFile = `/tmp/freedns-domains-${filterKey}-${Date.now()}.txt`;
    const fdNetns = filterKey === "securly" ? "warpns" : "mv";
    const baseEnv = filterKey === "securly" ? { ...process.env, MV_SOCKS_BURST: "0" } : process.env;
    const cleanup = () => { try { fs.unlinkSync(outFile); } catch (e) {} try { fs.unlinkSync(domainsFile); } catch (e) {} };
    execFile(
      "node",
      ["/home/ubuntu/.lstmp/filtercheck/check_freedns.js", filterKey, String(count), domainsFile],
      { timeout: 900000, maxBuffer: 1024 * 1024, env: { ...baseEnv, FREEDNS_COLLECT_ONLY: "1" } },
      (cErr, cOut) => {
        let collected = null;
        try { collected = JSON.parse(String(cOut || "").trim().split("\n").pop() || "{}"); } catch (e) {}
        if (!collected || collected.error || !fs.existsSync(domainsFile)) {
          const msg = `FreeDNS scan for **${label}** failed during domain collection: ${(collected && collected.error) || (cErr && cErr.message) || "no domains"}.`;
          (channel ? channel.send(msg) : interaction.followUp(msg)).catch(() => {});
          cleanup();
          return;
        }
        execFile(
          "ip",
          ["netns", "exec", fdNetns, "node", "/home/ubuntu/.lstmp/filtercheck/check_freedns.js", filterKey, String(count), outFile],
          { timeout: 1800000, maxBuffer: 1024 * 1024, env: { ...baseEnv, FREEDNS_DOMAINS_FILE: domainsFile } },
          async (err, stdout) => {
            try {
              let summary = null;
              try { summary = JSON.parse(String(stdout || "").trim().split("\n").pop() || "{}"); } catch (e) {}
              if (!summary || summary.error || !fs.existsSync(outFile)) {
                const msg = `FreeDNS scan for **${label}** failed: ${(summary && summary.error) || (err && err.message) || "no output"}.`;
                if (channel) await channel.send(msg); else await interaction.followUp(msg);
                return;
              }
              const attachment = new AttachmentBuilder(outFile, { name: `freedns-${filterKey}.txt` });
              const content = `**FreeDNS × ${label}** — ${summary.total} domains across ${collected.pagesScanned} pages\n✅ allowed: **${summary.allowed}**  ·  ⛔ blocked: **${summary.blocked}**  ·  ▪️ unknown: **${summary.unknown}**`;
              if (channel) await channel.send({ content, files: [attachment] });
              else await interaction.followUp({ content, files: [attachment] });
            } catch (e) {
              try { if (channel) await channel.send(`FreeDNS scan error: ${e.message}`); } catch (e2) {}
            } finally {
              cleanup();
            }
          }
        );
      }
    );
    return;
  }

  if (interaction.isChatInputCommand() && interaction.commandName === "panel") {
    const subcommand = interaction.options.getSubcommand();

    if (subcommand === "firebase") {
      await handleFirebasePanel(interaction);
      return;
    }

    if (subcommand === "open") {
      const categories = loadCategories();

      if (Object.keys(categories).length === 0) {
        await interaction.reply({
          content: "There are no link categories yet.",
          ephemeral: true
        });
        return;
      }

      // The panel itself is public so anyone can use it; the links each
      // person picks are sent back to them privately (see the select handler).
      await interaction.reply({
        content: "Choose a category. The links are sent only to you.",
        components: [makeCategoryMenu(categories)]
      });
      return;
    }

    if (subcommand === "add") {
      if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
        await interaction.reply({
          content: "You need the Manage Server permission to add links.",
          ephemeral: true
        });
        return;
      }

      const linkInput = interaction.options.getString("link", true).trim();
      const requestedCategory = interaction.options
        .getString("category", true)
        .trim();

      const parsed = parseLinkInput(linkInput);
      if (!parsed) {
        await interaction.reply({
          content: "Please include a valid `http://` or `https://` link. You can add a comment around it, e.g. `https://itcode.vip main site`.",
          ephemeral: true
        });
        return;
      }
      const { url, note } = parsed;

      if (!requestedCategory || requestedCategory.length > 100) {
        await interaction.reply({
          content: "Category names must be between 1 and 100 characters.",
          ephemeral: true
        });
        return;
      }

      const categories = loadCategories();

      const existingCategory = Object.keys(categories).find(
        (name) => name.toLowerCase() === requestedCategory.toLowerCase()
      );
      const category = existingCategory || requestedCategory;

      if (!existingCategory && Object.keys(categories).length >= MAX_CATEGORIES) {
        await interaction.reply({
          content: "The panel has reached Discord's 25-category dropdown limit.",
          ephemeral: true
        });
        return;
      }

      if (!Array.isArray(categories[category])) {
        categories[category] = [];
      }

      if (categories[category].some((entry) => linkUrl(entry) === url)) {
        await interaction.reply({
          content: `That link is already in **${category}**.`,
          ephemeral: true
        });
        return;
      }

      categories[category].push(note ? { url, note } : url);
      saveCategories(categories);

      await interaction.reply({
        content: `Added the link to **${category}** (${categories[category].length} link${categories[category].length === 1 ? "" : "s"}).`,
        ephemeral: true
      });
      return;
    }

    if (subcommand === "remove") {
      if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
        await interaction.reply({
          content: "You need the Manage Server permission to remove links.",
          ephemeral: true
        });
        return;
      }

      const removeInput = interaction.options.getString("link", true).trim();
      const requestedCategory = interaction.options
        .getString("category", true)
        .trim();

      // Match by URL, so pasting the link with or without its comment works.
      const parsedRemove = parseLinkInput(removeInput);
      const link = parsedRemove ? parsedRemove.url : removeInput;

      const categories = loadCategories();
      const category = Object.keys(categories).find(
        (name) => name.toLowerCase() === requestedCategory.toLowerCase()
      );

      if (!category || !Array.isArray(categories[category])) {
        await interaction.reply({
          content: `There's no category named **${requestedCategory}**.`,
          ephemeral: true
        });
        return;
      }

      const before = categories[category].length;
      categories[category] = categories[category].filter(
        (entry) => linkUrl(entry) !== link
      );

      if (categories[category].length === before) {
        await interaction.reply({
          content: `That link isn't in **${category}**.`,
          ephemeral: true
        });
        return;
      }

      // Drop the category entirely once its last link is removed, so the panel
      // dropdown doesn't keep an empty category around.
      const emptied = categories[category].length === 0;
      if (emptied) delete categories[category];
      saveCategories(categories);

      await interaction.reply({
        content: emptied
          ? `Removed the link and the now-empty **${category}** category.`
          : `Removed the link from **${category}** (${categories[category].length} link${categories[category].length === 1 ? "" : "s"} left).`,
        ephemeral: true
      });
      return;
    }
  }

  if (interaction.isChatInputCommand() && interaction.commandName === "category") {
    if (interaction.options.getSubcommand() === "add") {
      if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
        await interaction.reply({
          content: "You need the Manage Server permission to add categories.",
          ephemeral: true
        });
        return;
      }
      const requestedCategory = interaction.options.getString("name", true).trim();
      if (!requestedCategory || requestedCategory.length > 100) {
        await interaction.reply({
          content: "Category names must be between 1 and 100 characters.",
          ephemeral: true
        });
        return;
      }
      const categories = loadCategories();
      const existingCategory = Object.keys(categories).find(
        (name) => name.toLowerCase() === requestedCategory.toLowerCase()
      );
      if (existingCategory) {
        await interaction.reply({
          content: `**${existingCategory}** already exists.`,
          ephemeral: true
        });
        return;
      }
      if (Object.keys(categories).length >= MAX_CATEGORIES) {
        await interaction.reply({
          content: "The panel has reached Discord's 25-category dropdown limit.",
          ephemeral: true
        });
        return;
      }
      categories[requestedCategory] = [];
      saveCategories(categories);
      await interaction.reply({
        content: `Created the empty category **${requestedCategory}**. Add links with \`/panel add\`.`,
        ephemeral: true
      });
      return;
    }

    if (interaction.options.getSubcommand() === "list") {
      const categories = loadCategories();
      const names = Object.keys(categories);
      if (names.length === 0) {
        await interaction.reply({ content: "There are no categories yet.", ephemeral: true });
        return;
      }
      const lines = names.map((name) => {
        const count = Array.isArray(categories[name]) ? categories[name].filter((entry) => linkUrl(entry)).length : 0;
        return `\u2022 **${name}** \u2014 ${count} link${count === 1 ? "" : "s"}`;
      });
      const embed = new EmbedBuilder()
        .setTitle(`Categories (${names.length})`)
        .setDescription(lines.join("\n").slice(0, 4000));
      await interaction.reply({ embeds: [embed], ephemeral: true });
      return;
    }

    if (interaction.options.getSubcommand() === "remove") {
      if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
        await interaction.reply({
          content: "You need the Manage Server permission to remove categories.",
          ephemeral: true
        });
        return;
      }
      const requestedCategory = interaction.options.getString("name", true).trim();
      const categories = loadCategories();
      const existingCategory = Object.keys(categories).find(
        (name) => name.toLowerCase() === requestedCategory.toLowerCase()
      );
      if (!existingCategory) {
        await interaction.reply({
          content: `There's no category named **${requestedCategory}**.`,
          ephemeral: true
        });
        return;
      }
      const count = Array.isArray(categories[existingCategory]) ? categories[existingCategory].length : 0;
      delete categories[existingCategory];
      saveCategories(categories);
      await interaction.reply({
        content: `Removed the **${existingCategory}** category and its ${count} link${count === 1 ? "" : "s"}.`,
        ephemeral: true
      });
      return;
    }
  }

  if (interaction.isChatInputCommand() && interaction.commandName === "help") {
    const help = new EmbedBuilder()
      .setTitle("Link Dispenser — commands")
      .setDescription(
        [
          "**/panel open** — open the panel; the links you pick are sent only to you.",
          "**/panel add** `link` `category` — add a link to a category. *(Manage Server)*",
          "**/panel remove** `link` `category` — remove a link from a category. *(Manage Server)*",
          "**/category add** `name` — create a new empty category. *(Manage Server)*",
          "**/category list** — list all categories and their link counts.",
          "**/category remove** `name` — delete a category and its links. *(Manage Server)*",
          "**/securlycheck** `url` — how Securly categorizes a URL.",
          "**/lightspeedcheck** `url` — how Lightspeed categorizes a URL.",
          "**/lightspeedaicheck** `url` — run Lightspeed's on-device detector headless.",
          "**/checkall** `url` — every filter's verdict for a URL.",
          "**/freedns** `filter` `[count]` — scan the whole FreeDNS public registry against one filter; results as a text file.",
          "**/help** — show this message."
        ].join("\n")
      );

    await interaction.reply({ embeds: [help], ephemeral: true });
    return;
  }

  if (interaction.isButton() && interaction.customId.startsWith("dispense:")) {
    const parts = interaction.customId.split(":");
    const catIdx = Number(parts[1]);
    const index = Number(parts[2]);
    const categories = loadCategories();
    const category = Object.keys(categories)[catIdx];
    const all = category ? (categories[category] || []).filter((entry) => linkUrl(entry)) : [];
    if (!all.length) {
      await interaction.update({ content: "That category is no longer available.", embeds: [], components: [] });
      return;
    }
    await interaction.update(renderOne(categories, catIdx, index));
    return;
  }

  if (interaction.isButton() && interaction.customId === "fb_generate") {
    await handleGenerateButton(interaction);
    return;
  }

  if (interaction.isButton() && interaction.customId === "ls_trap") {
    await lsadmin.onTrapClick(interaction);
    return;
  }

  if (
    !interaction.isStringSelectMenu() ||
    interaction.customId !== "panel_category"
  ) {
    return;
  }

  const categories = loadCategories();
  const category = interaction.values[0];
  const links = categories[category];

  // Re-render the shared public panel with a fresh menu so the dropdown resets
  // (otherwise it stays on the last pick and the same category can't be
  // re-selected), then send the links privately as follow-ups.
  await interaction.update({ components: [makeCategoryMenu(categories)] });

  if (!Array.isArray(links) || links.length === 0) {
    await interaction.followUp({
      content: `No links are configured for **${category}**.`,
      ephemeral: true
    });
    return;
  }

  const catIdx = Object.keys(categories).indexOf(category);
  const all = links.filter((entry) => linkUrl(entry));
  if (!all.length) {
    await interaction.followUp({
      content: `No links are configured for **${category}**.`,
      ephemeral: true
    });
    return;
  }
  const start = Math.floor(Math.random() * all.length);
  await interaction.followUp({
    ...renderOne(categories, catIdx, start),
    ephemeral: true,
    allowedMentions: { parse: [] }
  });
});

client.login(process.env.DISCORD_TOKEN);
