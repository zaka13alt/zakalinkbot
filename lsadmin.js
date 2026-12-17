const fs = require("node:fs");
const path = require("node:path");

let EmbedBuilder, PermissionFlagsBits, ChannelType, ActionRowBuilder, ButtonBuilder, ButtonStyle;
try { ({ EmbedBuilder, PermissionFlagsBits, ChannelType, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require("discord.js")); } catch (e) {}

const spoke = new Map();
function markSpoke(gid, uid) { let s = spoke.get(gid); if (!s) { s = new Set(); spoke.set(gid, s); } s.add(uid); }
function hasSpoke(gid, uid) { const s = spoke.get(gid); return !!(s && s.has(uid)); }

function suspicion(member, gid) {
  const now = Date.now();
  const acctDays = Math.floor((now - ((member.user && member.user.createdTimestamp) || now)) / 86400000);
  const joinedDays = member.joinedTimestamp ? Math.floor((now - member.joinedTimestamp) / 86400000) : 0;
  const roleCount = (member.roles && member.roles.cache) ? member.roles.cache.filter((r) => r.id !== member.guild.id && !r.managed).size : 0;
  const talked = hasSpoke(gid, member.id);
  const reasons = [];
  if (!talked) reasons.push("never said a word here");
  if (acctDays < 30) reasons.push(`account only ${acctDays}d old`);
  if (joinedDays < 7) reasons.push(`joined ${joinedDays}d ago`);
  if (roleCount === 0) reasons.push("no roles");
  const suspicious = !talked || acctDays < 30 || (joinedDays < 7 && roleCount === 0);
  return { suspicious, reasons, acctDays, joinedDays, talked, roleCount };
}

const CONFIG_PATH = path.join(__dirname, "lsconfig.json");
const DEFAULT_KEYWORDS = ["lightspeed", "lightspeedsystems", "lightspeed systems", "ls admin", "lsadmin", "ls_admin", "lightspeed relay", "lightspeed filter", "lightspeed systems admin"];

function loadAll() { try { return JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8")); } catch (_) { return {}; } }
function saveAll(d) { fs.writeFileSync(CONFIG_PATH, JSON.stringify(d, null, 2) + "\n"); }
function getCfg(gid) { const a = loadAll(); return a[gid] || null; }
function setCfg(gid, patch) { const a = loadAll(); a[gid] = { ...(a[gid] || {}), ...patch }; saveAll(a); return a[gid]; }

function looksLikeLS(names, keywords) {
  const kws = (keywords && keywords.length ? keywords : DEFAULT_KEYWORDS).map((k) => String(k).toLowerCase());
  for (const n of names) {
    if (!n) continue;
    const s = String(n).toLowerCase();
    for (const k of kws) { if (k && s.includes(k)) return k; }
  }
  return null;
}

const GENERIC_NAMES = ["ls", "admin", "user", "guest", "student", "test", "tester", "bob", "bobby", "tom", "tommy", "tim", "timmy", "jim", "jimmy", "jimothy", "john", "johnny", "bill", "billy", "joe", "joey", "sam", "sammy", "dave", "david", "dan", "danny", "mike", "mikey", "steve", "greg", "gary", "larry", "barry", "jerry", "kenny", "benny", "donny", "ronny", "kevin", "brian", "alan", "frank", "fred", "hank", "carl", "roy", "ray", "stan", "norm", "pete", "pat", "rick", "ricky", "nick", "nicky", "tony", "vince", "vinny"];
function isGenericName(names, list) {
  const l = (list && list.length ? list : GENERIC_NAMES).map((x) => String(x).toLowerCase());
  for (const n of names) {
    if (!n) continue;
    const s = String(n).trim().toLowerCase();
    if (!s) continue;
    if (s.length <= 2) return s;
    if (l.includes(s)) return s;
  }
  return null;
}

function isProtected(member) {
  if (!member || !member.user) return true;
  if (member.user.bot) return true;
  if (member.id === member.guild.ownerId) return true;
  if (member.permissions && (member.permissions.has(PermissionFlagsBits.Administrator) || member.permissions.has(PermissionFlagsBits.ManageGuild) || member.permissions.has(PermissionFlagsBits.ManageRoles))) return true;
  return false;
}

async function applyLockdown(guild, cfg) {
  const loser = guild.roles.cache.get(cfg.loserRoleId);
  if (!loser) return 0;
  let count = 0;
  for (const [, ch] of guild.channels.cache) {
    try {
      if (!ch.permissionOverwrites) continue;
      if (ch.id === cfg.channelId) {
        await ch.permissionOverwrites.edit(loser.id, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true });
        await ch.permissionOverwrites.edit(guild.id, { ViewChannel: false });
      } else {
        await ch.permissionOverwrites.edit(loser.id, { ViewChannel: false });
      }
      count++;
    } catch (_) {}
  }
  return count;
}

async function setupGuild(guild) {
  let cfg = getCfg(guild.id) || {};
  let loser = (cfg.loserRoleId && guild.roles.cache.get(cfg.loserRoleId)) || guild.roles.cache.find((r) => r.name === "Loser");
  if (!loser) loser = await guild.roles.create({ name: "Loser", color: 0x95a5a6, hoist: false, mentionable: false, reason: "LS-admin quarantine role" });
  let chan = (cfg.channelId && guild.channels.cache.get(cfg.channelId)) || guild.channels.cache.find((c) => c.name === "lightspeed-jail" && c.type === ChannelType.GuildText);
  if (!chan) chan = await guild.channels.create({
    name: "lightspeed-jail",
    type: ChannelType.GuildText,
    reason: "LS-admin quarantine channel",
    permissionOverwrites: [
      { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
      { id: loser.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] },
    ],
  });
  cfg = setCfg(guild.id, { loserRoleId: loser.id, channelId: chan.id, keywords: cfg.keywords || DEFAULT_KEYWORDS, auto: cfg.auto !== undefined ? cfg.auto : true, grabGate: cfg.grabGate !== undefined ? cfg.grabGate : true, grabAgeDays: cfg.grabAgeDays || 60, grabMaxRoles: cfg.grabMaxRoles != null ? cfg.grabMaxRoles : 2, genericNames: cfg.genericNames || GENERIC_NAMES });
  const locked = await applyLockdown(guild, cfg);
  return { loser, chan, cfg, locked };
}

async function quarantineMember(member, cfg, reason) {
  const guild = member.guild;
  const loser = guild.roles.cache.get(cfg.loserRoleId);
  const chan = guild.channels.cache.get(cfg.channelId);
  if (!loser || !chan) throw new Error("Not set up — run /config setup first.");
  const removable = member.roles.cache.filter((r) => r.id !== guild.id && !r.managed).map((r) => r.id);
  const keepManaged = member.roles.cache.filter((r) => r.managed).map((r) => r.id);
  const all = loadAll();
  all[guild.id] = all[guild.id] || {};
  all[guild.id].jailed = all[guild.id].jailed || {};
  all[guild.id].jailed[member.id] = removable;
  saveAll(all);
  await member.roles.set([...keepManaged, loser.id], reason || "LS-admin quarantine");
  try { await chan.permissionOverwrites.edit(loser.id, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true }); } catch (_) {}
  try { await chan.permissionOverwrites.edit(guild.id, { ViewChannel: false }); } catch (_) {}
  try { await chan.send(`<@${member.id}> 🔒 You've been flagged as a Lightspeed admin and quarantined${reason ? ` — ${reason}` : ""}. You now hold the **Loser** role and this is the only channel you can see. Enjoy your stay.`); } catch (_) {}
  return true;
}

async function releaseMember(member, cfg) {
  const all = loadAll();
  const saved = (all[member.guild.id] && all[member.guild.id].jailed && all[member.guild.id].jailed[member.id]) || [];
  const roleIds = saved.filter((id) => member.guild.roles.cache.has(id));
  const keepManaged = member.roles.cache.filter((r) => r.managed).map((r) => r.id);
  await member.roles.set([...keepManaged, ...roleIds], "LS-admin release");
  if (all[member.guild.id] && all[member.guild.id].jailed) { delete all[member.guild.id].jailed[member.id]; saveAll(all); }
}

async function onMemberJoin(member) {
  const cfg = getCfg(member.guild.id);
  if (!cfg || !cfg.auto || !cfg.loserRoleId) return;
  if (isProtected(member)) return;
  const hit = looksLikeLS([member.user.username, member.user.globalName, member.displayName], cfg.keywords);
  if (hit) { try { await quarantineMember(member, cfg, `auto-detected (name contains "${hit}")`); } catch (_) {} }
}

async function onMessage(message) {
  if (!message.guild || !message.author || message.author.bot) return;
  markSpoke(message.guild.id, message.author.id);
  const cfg = getCfg(message.guild.id);
  if (!cfg || !cfg.auto || !cfg.loserRoleId) return;
  const member = message.member;
  if (!member) return;
  if (member.roles.cache.has(cfg.loserRoleId)) return;
  if (isProtected(member)) return;
  const mnames = [message.author.username, message.author.globalName, member.displayName, member.nickname];
  const hit = looksLikeLS(mnames, cfg.keywords);
  const gen = hit ? null : isGenericName(mnames, cfg.genericNames);
  if (hit || gen) { try { await quarantineMember(member, cfg, hit ? `auto-detected (name contains "${hit}")` : `auto-detected (super-generic name "${gen}")`); } catch (_) {} }
}

function isGrabInteraction(interaction) {
  try {
    if (interaction.isButton && interaction.isButton()) { const c = interaction.customId || ""; return c === "fb_generate" || c.startsWith("dispense:"); }
    if (interaction.isStringSelectMenu && interaction.isStringSelectMenu()) return interaction.customId === "panel_category";
    if (interaction.isChatInputCommand && interaction.isChatInputCommand()) return interaction.commandName === "panel";
  } catch (_) {}
  return false;
}

async function gateGrab(interaction) {
  if (!interaction.guild || !isGrabInteraction(interaction)) return false;
  const cfg = getCfg(interaction.guild.id);
  if (!cfg || !cfg.loserRoleId || cfg.grabGate === false) return false;
  let member;
  try { member = await interaction.guild.members.fetch(interaction.user.id); } catch (_) { return false; }
  if (isProtected(member)) return false;
  if (member.roles.cache.has(cfg.loserRoleId)) return false;
  const now = Date.now();
  const acctDays = Math.floor((now - ((member.user && member.user.createdTimestamp) || now)) / 86400000);
  const joinedDays = member.joinedTimestamp ? Math.floor((now - member.joinedTimestamp) / 86400000) : 0;
  const nonBase = (member.roles && member.roles.cache) ? member.roles.cache.filter((r) => r.id !== member.guild.id && !r.managed) : null;
  const roleCount = nonBase ? nonBase.size : 0;
  const hasLSRole = nonBase ? !!looksLikeLS(nonBase.map((r) => r.name), cfg.keywords) : false;
  const generic = isGenericName([member.user && member.user.username, member.user && member.user.globalName, member.displayName, member.nickname], cfg.genericNames);
  const talked = hasSpoke(interaction.guild.id, member.id);
  const thr = cfg.grabAgeDays || 60;
  const maxRoles = (cfg.grabMaxRoles != null) ? cfg.grabMaxRoles : 2;
  const freshSilent = !talked && acctDays < thr && roleCount <= maxRoles;
  if (hasLSRole || generic || freshSilent) {
    const reasons = [];
    if (hasLSRole) reasons.push("has a Lightspeed-named role");
    if (generic) reasons.push(`super-generic name "${generic}"`);
    reasons.push(`account ${acctDays}d old`, `${roleCount} role(s)`, talked ? "has spoken" : "never spoken here", `joined ${joinedDays}d ago`);
    try { await quarantineMember(member, cfg, `grabbed links — ${reasons.join(", ")}`); } catch (_) {}
    try { if (interaction.isRepliable && interaction.isRepliable()) await interaction.reply({ content: "🔒 " + (hasLSRole ? "A **Lightspeed** role, and here grabbing links? Caught." : generic ? `A throwaway name like **${generic}**, grabbing links? Nobody real is called that here. Caught.` : "Fresh account, barely any roles, never said a word, straight here for links — that's the Lightspeed-admin starter pack.") + " Jailed.", ephemeral: true }); } catch (_) {}
    return true;
  }
  return false;
}

async function onInteraction(interaction) {
  if (!interaction.guild || !interaction.member || !interaction.user) return;
  const cfg = getCfg(interaction.guild.id);
  if (!cfg || !cfg.auto || !cfg.loserRoleId) return;
  const member = interaction.member;
  if (typeof member.roles?.cache?.has === "function" && member.roles.cache.has(cfg.loserRoleId)) return;
  if (member.permissions && typeof member.permissions.has === "function" && isProtected(member)) return;
  const inames = [interaction.user.username, interaction.user.globalName, member.displayName, member.nickname];
  const hit = looksLikeLS(inames, cfg.keywords);
  const gen = hit ? null : isGenericName(inames, cfg.genericNames);
  if (hit || gen) {
    try {
      const full = await interaction.guild.members.fetch(interaction.user.id);
      if (!isProtected(full) && !full.roles.cache.has(cfg.loserRoleId)) await quarantineMember(full, cfg, hit ? `auto-detected (name contains "${hit}")` : `auto-detected (super-generic name "${gen}")`);
    } catch (_) {}
  }
}

async function onMemberUpdate(oldM, newM) {
  const cfg = getCfg(newM.guild.id);
  if (!cfg || !cfg.auto || !cfg.loserRoleId) return;
  if (isProtected(newM)) return;
  if (newM.roles.cache.has(cfg.loserRoleId)) return;
  const unames = [newM.user.username, newM.user.globalName, newM.displayName, newM.nickname];
  const hit = looksLikeLS(unames, cfg.keywords);
  const gen = hit ? null : isGenericName(unames, cfg.genericNames);
  if (hit || gen) { try { await quarantineMember(newM, cfg, hit ? `auto-detected (name contains "${hit}")` : `auto-detected (super-generic name "${gen}")`); } catch (_) {} }
}

function trapMessage() {
  const embed = new EmbedBuilder()
    .setTitle("🔗 zaka links")
    .setColor(0x2ecc71)
    .setDescription("Fresh working proxy links are here. Click **Reveal links** to get them.");
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("ls_trap").setLabel("Reveal links").setEmoji("🔗").setStyle(ButtonStyle.Success)
  );
  return { embeds: [embed], components: [row] };
}

async function onTrapClick(interaction) {
  if (!interaction.guild) return;
  const cfg = getCfg(interaction.guild.id);
  if (!cfg || !cfg.loserRoleId) { try { await interaction.reply({ content: "No links here right now.", ephemeral: true }); } catch (_) {} return; }
  let member;
  try { member = await interaction.guild.members.fetch(interaction.user.id); } catch (_) { return; }
  if (isProtected(member)) { try { await interaction.reply({ content: "Nothing to see here.", ephemeral: true }); } catch (_) {} return; }
  if (member.roles.cache.has(cfg.loserRoleId)) { try { await interaction.reply({ content: "You're already in the jail.", ephemeral: true }); } catch (_) {} return; }
  const s = suspicion(member, interaction.guild.id);
  if (!s.suspicious) { try { await interaction.reply({ content: "No links here — check the pinned message for the real one.", ephemeral: true }); } catch (_) {} return; }
  try { await quarantineMember(member, cfg, `took the honeypot bait — ${s.reasons.join(", ")}`); } catch (_) {}
  try { await interaction.reply({ content: "🔒 That link was bait. You went digging for links you were never pointed to. Enjoy the **Loser** role.", ephemeral: true }); } catch (_) {}
}

async function handleConfig(interaction) {
  if (!interaction.inGuild()) { await interaction.reply({ content: "Use this in a server.", ephemeral: true }); return; }
  if (!interaction.memberPermissions || !interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild)) {
    await interaction.reply({ content: "You need the Manage Server permission.", ephemeral: true });
    return;
  }
  const sub = interaction.options.getSubcommand();
  const guild = interaction.guild || (interaction.guildId ? await interaction.client.guilds.fetch(interaction.guildId).catch(() => null) : null);
  if (!guild || !guild.id) { await interaction.reply({ content: "Couldn't resolve this server — try again in a moment.", ephemeral: true }); return; }

  if (sub === "setup") {
    await interaction.deferReply({ ephemeral: true });
    try {
      const { loser, chan, locked } = await setupGuild(guild);
      await interaction.editReply(`✅ Set up. Role: <@&${loser.id}>, channel: <#${chan.id}>. Locked **${locked}** channels so the Loser role sees only the jail. Auto-detection is **on** — tune with \`/config keywords\` and toggle with \`/config auto\`.\n⚠️ Make sure my bot role is **above** "Loser" and above anyone you want to jail, and that I have Manage Roles + Manage Channels.`);
    } catch (e) { await interaction.editReply("Setup failed: `" + String(e.message).slice(0, 180) + "` — check that I have Manage Roles / Manage Channels and a high enough role."); }
    return;
  }

  if (sub === "trap") {
    const cfg0 = getCfg(guild.id);
    if (!cfg0 || !cfg0.loserRoleId) { await interaction.reply({ content: "Run `/config setup` first so clickers can be jailed.", ephemeral: true }); return; }
    try {
      await interaction.channel.send(trapMessage());
      await interaction.reply({ content: "🪤 Honeypot posted. Any suspicious member (never talked here / brand-new account / no roles) who clicks **Reveal links** gets auto-jailed. Drop it in a channel a snooping admin would dig into — regulars should use your real link source.", ephemeral: true });
    } catch (e) { await interaction.reply({ content: "Couldn't post here: `" + String(e.message).slice(0, 150) + "` — I need Send Messages in this channel.", ephemeral: true }); }
    return;
  }

  const cfg = getCfg(guild.id);

  if (sub === "add") {
    const user = interaction.options.getUser("user");
    if (!user || !user.id) { await interaction.reply({ content: "Couldn't read that user.", ephemeral: true }); return; }
    if (!cfg || !cfg.loserRoleId) { await interaction.reply({ content: "Run `/config setup` first.", ephemeral: true }); return; }
    await interaction.deferReply({ ephemeral: true });
    let member;
    try { member = await guild.members.fetch(user.id); } catch (_) { await interaction.editReply("Couldn't find that member in this server."); return; }
    if (isProtected(member)) { await interaction.editReply("Refusing — that user is the owner, a bot, or has admin/manage perms. (Can't jail staff.)"); return; }
    try { await quarantineMember(member, cfg, `added by ${interaction.user.tag}`); await interaction.editReply(`🔒 Quarantined <@${user.id}> — stripped their roles, gave them **Loser**, locked to <#${cfg.channelId}>.`); }
    catch (e) { await interaction.editReply("Failed: `" + String(e.message).slice(0, 180) + "` — my role is probably below theirs."); }
    return;
  }

  if (sub === "release") {
    const user = interaction.options.getUser("user");
    if (!user || !user.id) { await interaction.reply({ content: "Couldn't read that user.", ephemeral: true }); return; }
    if (!cfg || !cfg.loserRoleId) { await interaction.reply({ content: "Run `/config setup` first.", ephemeral: true }); return; }
    await interaction.deferReply({ ephemeral: true });
    let member;
    try { member = await guild.members.fetch(user.id); } catch (_) { await interaction.editReply("Couldn't find that member."); return; }
    try { await releaseMember(member, cfg); await interaction.editReply(`🔓 Released <@${user.id}> and restored their saved roles.`); }
    catch (e) { await interaction.editReply("Failed: `" + String(e.message).slice(0, 180) + "`"); }
    return;
  }

  if (sub === "channel" || sub === "setchannel") {
    const chan = interaction.options.getChannel("channel");
    if (!chan || !chan.id) { await interaction.reply({ content: "Couldn't read that channel — pick a normal text channel I can see.", ephemeral: true }); return; }
    const cur = getCfg(guild.id) || {};
    if (!cur.loserRoleId) { await interaction.reply({ content: "Run `/config setup` first so the Loser role exists.", ephemeral: true }); return; }
    await interaction.deferReply({ ephemeral: true });
    setCfg(guild.id, { channelId: chan.id });
    let locked = 0;
    try { locked = await applyLockdown(guild, getCfg(guild.id)); } catch (_) {}
    await interaction.editReply(`Jail channel set to <#${chan.id}> and re-locked **${locked}** channels — jailed users can see and talk in **only** that channel, nowhere else.`);
    return;
  }

  if (sub === "role") {
    const role = interaction.options.getRole("role");
    if (!role || !role.id) { await interaction.reply({ content: "Couldn't read that role — pick an existing role.", ephemeral: true }); return; }
    setCfg(guild.id, { loserRoleId: role.id });
    await interaction.reply({ content: `Loser role set to <@&${role.id}>. Re-run \`/config setup\` to re-apply the lockdown.`, ephemeral: true });
    return;
  }

  if (sub === "keywords") {
    const raw = interaction.options.getString("words", true);
    const kws = raw.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (!kws.length) { await interaction.reply({ content: "Give me a comma-separated list of keywords.", ephemeral: true }); return; }
    setCfg(guild.id, { keywords: kws });
    await interaction.reply({ content: `Detection keywords set to: \`${kws.join("`, `")}\``, ephemeral: true });
    return;
  }

  if (sub === "auto") {
    const on = interaction.options.getBoolean("enabled", true);
    setCfg(guild.id, { auto: on });
    await interaction.reply({ content: `Name/message auto-detection is now **${on ? "on" : "off"}**.`, ephemeral: true });
    return;
  }

  if (sub === "grabgate") {
    const on = interaction.options.getBoolean("enabled", true);
    setCfg(guild.id, { grabGate: on });
    await interaction.reply({ content: `Link-grab gate is now **${on ? "on" : "off"}** — ${on ? "fresh silent accounts (and anyone with a Lightspeed-named role) get jailed the moment they grab a link." : "grabs are no longer screened."}`, ephemeral: true });
    return;
  }

  if (sub === "grabage") {
    const days = interaction.options.getInteger("days", true);
    setCfg(guild.id, { grabAgeDays: Math.max(1, days) });
    await interaction.reply({ content: `Grab gate now flags accounts younger than **${Math.max(1, days)} days** (that also have ≤${(cfg && cfg.grabMaxRoles != null ? cfg.grabMaxRoles : 2)} roles and have never spoken).`, ephemeral: true });
    return;
  }

  if (sub === "status") {
    if (!cfg) { await interaction.reply({ content: "Not set up yet — run `/config setup`.", ephemeral: true }); return; }
    const jailed = (cfg.jailed && Object.keys(cfg.jailed)) || [];
    const embed = new EmbedBuilder()
      .setTitle("Lightspeed-admin quarantine config")
      .setColor(0x5865f2)
      .setDescription([
        `**Loser role:** ${cfg.loserRoleId ? `<@&${cfg.loserRoleId}>` : "— not set"}`,
        `**Jail channel:** ${cfg.channelId ? `<#${cfg.channelId}>` : "— not set"}`,
        `**Name/message detection:** ${cfg.auto ? "on" : "off"}`,
        `**Link-grab gate:** ${cfg.grabGate === false ? "off" : "on"} (jails on grab if: Lightspeed-named role, OR account < ${cfg.grabAgeDays || 60}d + ≤${cfg.grabMaxRoles != null ? cfg.grabMaxRoles : 2} roles + never spoke)`,
        `**Currently jailed:** ${jailed.length}`,
        `**Keywords:** \`${(cfg.keywords || DEFAULT_KEYWORDS).join("`, `")}\``,
        `**Generic-name block:** on (bare names ≤2 chars or in the generic list, e.g. LS/timmy/jimmy)`,
      ].join("\n"));
    await interaction.reply({ embeds: [embed], ephemeral: true });
    return;
  }
}

module.exports = { handleConfig, onMemberJoin, onMemberUpdate, onMessage, onInteraction, onTrapClick, gateGrab, quarantineMember, releaseMember, setupGuild, looksLikeLS, isProtected, suspicion, DEFAULT_KEYWORDS };
