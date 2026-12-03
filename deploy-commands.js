require("dotenv").config();

const {
  REST,
  Routes,
  SlashCommandBuilder
} = require("discord.js");

const { DISCORD_TOKEN, CLIENT_ID, GUILD_ID } = process.env;

if (!DISCORD_TOKEN || !CLIENT_ID || !GUILD_ID) {
  throw new Error(
    "Set DISCORD_TOKEN, CLIENT_ID, and GUILD_ID in your .env file."
  );
}

const panelCommand = new SlashCommandBuilder()
  .setName("panel")
  .setDescription("Open the link dispenser or manage its links.")
  .setDMPermission(true)
  .addSubcommand((subcommand) =>
    subcommand
      .setName("open")
      .setDescription("Open your private link dispenser.")
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("add")
      .setDescription("Add a link to a category.")
      .addStringOption((option) =>
        option
          .setName("link")
          .setDescription("The URL, optionally with a comment, e.g. https://itcode.vip main site.")
          .setRequired(true)
      )
      .addStringOption((option) =>
        option
          .setName("category")
          .setDescription("Category name, for example Batch Lightspeed.")
          .setRequired(true)
      )
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("remove")
      .setDescription("Remove a link from a category.")
      .addStringOption((option) =>
        option
          .setName("link")
          .setDescription("The URL to remove.")
          .setRequired(true)
      )
      .addStringOption((option) =>
        option
          .setName("category")
          .setDescription("Category the link is in.")
          .setRequired(true)
      )
  );

const helpCommand = new SlashCommandBuilder()
  .setName("help")
  .setDescription("Show what the link dispenser can do.")
  .setDMPermission(true);

const categoryCommand = new SlashCommandBuilder()
  .setName("category")
  .setDescription("Manage link categories.")
  .setDMPermission(true)
  .addSubcommand((subcommand) =>
    subcommand
      .setName("add")
      .setDescription("Create a new empty category.")
      .addStringOption((option) =>
        option
          .setName("name")
          .setDescription("The category name, for example Batch Lightspeed.")
          .setRequired(true)
      )
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("list")
      .setDescription("List all categories and how many links each has.")
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("remove")
      .setDescription("Delete a category and all of its links.")
      .addStringOption((option) =>
        option
          .setName("name")
          .setDescription("The category to delete.")
          .setRequired(true)
      )
  );

const securlycheckCommand = new SlashCommandBuilder()
  .setName("securlycheck")
  .setDescription("Check how Securly categorizes a URL (flags Anonymous Proxies).")
  .setDMPermission(true)
  .addStringOption((option) =>
    option
      .setName("url")
      .setDescription("The URL or domain to check, e.g. itcode.vip")
      .setRequired(true)
  );

const lightspeedcheckCommand = new SlashCommandBuilder()
  .setName("lightspeedcheck")
  .setDescription("Check how Lightspeed categorizes a URL.")
  .setDMPermission(true)
  .addStringOption((option) =>
    option
      .setName("url")
      .setDescription("The URL or domain to check, e.g. itcode.vip")
      .setRequired(true)
  );

const lightspeedaicheckCommand = new SlashCommandBuilder()
  .setName("lightspeedaicheck")
  .setDescription("Run Lightspeed's on-device detector against a URL in a headless browser.")
  .setDMPermission(true)
  .addStringOption((option) =>
    option
      .setName("url")
      .setDescription("The full URL to render and scan, e.g. https://itcode.vip")
      .setRequired(true)
  );

const checkallCommand = new SlashCommandBuilder()
  .setName("checkall")
  .setDescription("Check how every filter (Securly, Lightspeed, GoGuardian, Blocksi, Linewize, Lanschool) sees a URL.")
  .setDMPermission(true)
  .addStringOption((option) =>
    option
      .setName("url")
      .setDescription("The URL or domain to check, e.g. itcode.vip")
      .setRequired(true)
  );

const freednsCommand = new SlashCommandBuilder()
  .setName("freedns")
  .setDescription("Scan the whole FreeDNS public domain registry against one filter, results as a text file.")
  .setDMPermission(true)
  .addStringOption((option) =>
    option
      .setName("filter")
      .setDescription("Which filter to categorize every FreeDNS domain against.")
      .setRequired(true)
      .addChoices(
        { name: "Securly", value: "securly" },
        { name: "Lightspeed", value: "lightspeed" },
        { name: "GoGuardian", value: "goguardian" },
        { name: "Blocksi Web", value: "blocksi" },
        { name: "Blocksi AI", value: "blocksiai" },
        { name: "Linewize", value: "linewize" },
        { name: "Lanschool", value: "lanschool" },
        { name: "Senso", value: "senso" },
        { name: "Deledao", value: "deledao" },
        { name: "FortiGuard", value: "fortiguard" },
        { name: "ContentKeeper", value: "contentkeeper" },
        { name: "AristotleK12", value: "aristotle" }
      )
  )
  .addIntegerOption((option) =>
    option
      .setName("count")
      .setDescription("Optional cap on how many domains to check (default: all ~20,800).")
      .setMinValue(1)
      .setMaxValue(25000)
      .setRequired(false)
  );

const rest = new REST({ version: "10" }).setToken(DISCORD_TOKEN);

Promise.all([
  rest.put(
    Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID),
    { body: [panelCommand.toJSON(), helpCommand.toJSON(), categoryCommand.toJSON(), securlycheckCommand.toJSON(), lightspeedcheckCommand.toJSON(), lightspeedaicheckCommand.toJSON(), checkallCommand.toJSON(), freednsCommand.toJSON()] }
  ),
  rest.put(
    Routes.applicationCommands(CLIENT_ID),
    { body: [panelCommand.toJSON(), helpCommand.toJSON(), categoryCommand.toJSON(), securlycheckCommand.toJSON(), lightspeedcheckCommand.toJSON(), lightspeedaicheckCommand.toJSON(), checkallCommand.toJSON(), freednsCommand.toJSON()] }
  )
])
  .then(() => console.log("Registered guild (instant) + GLOBAL all 8 commands DM-enabled (/panel /help /category /securlycheck /lightspeedcheck /lightspeedaicheck /checkall /freedns)."))
  .catch(console.error);
