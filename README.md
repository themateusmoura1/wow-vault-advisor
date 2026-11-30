# WoW Vault Advisor

Every week in World of Warcraft you pick one reward from the Great Vault. This tool tells you which one to take.

You paste your SimulationCraft export. It reads your character, gear, bags and the weekly reward choices, compares each choice with what you have equipped in that slot, and ranks them. If SimulationCraft is installed it can also sim the choices for real DPS numbers.

I built it for my own Demonology Warlock, so the Mythic+ priorities come from an Archon snapshot for that spec. Other specs still get the slot and item level comparison.

## How it was built

I built it with my agents in April 2026, as a quick MVP to see if a chat-first helper was useful. It started in the browser, then moved into a Discord bot, where you paste an export into a thread and get the answer back there.

## What it does

It parses the SimC addon export: header, talents, loot spec, equipped gear, bag items and the Weekly Reward Choices block. For each choice it finds the item it would replace, including rings and trinkets where the export only names the slot family. Then it ranks the choices, with small bumps for your plan (raid or Mythic+), tier set progress and the Archon priorities. Choices missing an item level are marked down.

The output is a recommendation split into the immediate upgrade, plan adjustments, future value and caveats, plus the full JSON.

## Run it

```bash
npm install
npm run dev
```

From the terminal:

```bash
npm run cli -- ./examples/demonology-real-export.simc --plan "Raid progression first, but I also care about Mythic+"
```

As a Discord bot, put `DISCORD_BOT_TOKEN` in `.env.discord` and run:

```bash
./scripts/run-discord-bot.sh
```

`deploy/wow-vault-discord-bot.service` is a systemd user unit for running it all the time. Set `SIMC_BIN` if `simc` isn't on your path.

## Checks

```bash
npm run build
npx tsx scripts/parser-regression.ts
npx tsx scripts/test-parse-weekly.ts
```

The example exports are from a real character, renamed.
