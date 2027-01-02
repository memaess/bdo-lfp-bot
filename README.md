# BDO LFP Bot

Discord LFP (Looking For Party) bot for **Black Desert Online**, Raid-Helper style:
gear profiles (AP, DP), events with gear requirements, automatic waitlist, reminders,
recurring events and templates.

Needs Node.js 22.13+. Uses Node's built-in SQLite (`node:sqlite`); the only dependency is `discord.js`.

## Setup

1. Create an application at <https://discord.com/developers/applications>, open the **Bot** tab and copy the token.
2. Invite the bot (OAuth2 URL Generator):
   - Scopes: `bot`, `applications.commands`
   - Permissions: View Channels, Send Messages, Embed Links, Read Message History (bitfield `84992`)
   - Intents: default; **Message Content is not needed**.
3. Copy `.env.example` to `.env` and fill in:
   ```
   DISCORD_TOKEN=your_bot_token
   GUILD_ID=your_server_id
   DB_PATH=data/lfp.db
   ```
4. Install and run (`npm.cmd` if PowerShell blocks `npm.ps1`):
   ```
   npm install
   npm start
   ```

Tests (no token needed): `npm test`

## Commands

| Command | Description |
| --- | --- |
| `/profile set ap dp [level]` | Save your BDO profile |
| `/profile view [user]` | View a profile |
| `/event create type title time [capacity] [location] [min_ap] [min_dp] [description] [duration] [image] [role] [repeat] [channel]` | Create an event |
| `/event edit id [fields...]` | Edit (leader / Manage Server) |
| `/event cancel id [stop_series]` | Cancel (leader / Manage Server) |
| `/event delete id` | Delete a wrongly made event and its post (leader / Manage Server) |
| `/event leader id user` | Transfer leader (leader / Manage Server) |
| `/event kick id user` | Remove a member (leader / Manage Server) |
| `/event list` | Active events |
| `/template save\|use\|list\|delete` | Manage templates |
| `/help` | Usage summary |

## How it works

- **Types:** Grind Spot, Boss Scroll, Atoraxxion, Guild Boss, Node War/Siege, Black Shrine (BSH), AOB, Other.
- **Look:** one member list with signup order numbers, Google Calendar link. Black Shrine events show `banner.png` from the project root by default. Optional `image` (direct https image link), `role` and `duration`.
- **Buttons:** **Join** (gear checked, waitlist when full) and **Leave**. Both close when the event starts.
- **Waitlist:** the first eligible player moves up automatically and gets pinged.
- **Role ping:** set `PING_ROLE_ID` in `.env` to mention that role on every new event post (recurring too). The role must be mentionable, or the bot needs the Mention Everyone permission.
- **Time:** `DD/MM HH:mm` or `DD/MM/YYYY HH:mm` in UTC+7 (WIB), or a unix timestamp in seconds.
- **Reminders:** members are pinged 2 hours, 1 hour, 15 minutes and 5 minutes before start (fixed).
- **Recurring:** the next event is posted when the current one starts. Cancelling skips that occurrence only; `stop_series:True` ends the series.
- **Channels:** you can only post events to channels where you can send messages yourself.

## Always-on Windows PC

1. Install Node.js 22.13+ with "Add to PATH".
2. Copy the project without `node_modules/`, including `.env` (and `data/` if you want old data; stop the bot first).
3. Run `start-bot.bat` (installs dependencies if missing, restarts on crash).
4. Task Scheduler: trigger "At startup", action `start-bot.bat`, "Start in" the project folder. Disable sleep.

Never commit `.env`; the bot token is as sensitive as a password.
