<h1 align="center">Sonic</h1>

<p align="center"> <img src="https://files.catbox.moe/0acrqb.webp" alt="Sonic-bot" /> </p>

<p align="center">
  <a href="https://deepwiki.com/xodo2fast4u/sonic-bot">
    <img src="https://img.shields.io/badge/DeepWiki-Ask%20DeepWiki-0078D4?style=for-the-badge" alt="Ask DeepWiki" />
  </a>
  <a href="https://github.com/xodo2fast4u/sonic-bot/blob/main/LICENSE">
    <img src="https://img.shields.io/badge/license-MIT-2E8B57?style=for-the-badge" alt="License: MIT" />
  </a>
  <a href="https://nodejs.org/">
    <img src="https://img.shields.io/badge/node.js-22.17%2B-339933?logo=node.js&style=for-the-badge" alt="Node.js 22.17+" />
  </a>
  <a href="https://github.com/GIScience/badges#active">
    <img src="https://img.shields.io/badge/status-active-2ECC71?style=for-the-badge" alt="Status: active" />
  </a>
</p>

Sonic is a self-hosted WhatsApp bot for community management and member engagement. It handles admin tools, economy systems, mini-games and modular commands in one place, making group chats more interactive with a virtual economy and run smoother with less manual work.

## Disclaimer

**IMPORTANT**: Sonic is provided for educational and personal use purposes only.
Please ensure you:

- **Use responsibly**: Do not spam, harass or send unwanted messages to users
- **Respect privacy**: Handle user data with care and respect their privacy
- **No commercial use**: Sonic is not intended for commercial purposes without
  proper authorization
- **Legal compliance**: Ensure your use complies with local laws and regulations

The developers are not responsible for any misuse of sonic or any consequences
arising from its use. Users are solely responsible for their actions and must
ensure they have proper consent before adding sonic to groups or sending
messages.

> [!CAUTION]
> WhatsApp may suspend or ban accounts that violate their terms of
> service. Use sonic at your own risk.

## Why Sonic?

Sonic combines several capabilities into one bot experience:

- Group and community management tools for admins
- An economy system with balances, work, daily rewards, inventory and leaderboards
- Chat utilities such as labels, presence, quick replies and status handling
- A modular command architecture that makes it straightforward to add new features

## Features

### Technical Features

- **Lightning Fast**: Optimized for speed and performance
- **Modular Design**: Easy to extend with new commands
- **Permission System**: Admin-only commands with proper checks
- **Auto-Save Configuration**: Persistent authentication and environment settings
- **Emoji-Rich Interface**: Beautiful, colorful responses

### Core capabilities

- **Group management**: add, kick, promote, demote, mute, unmute, invite links, tag-all, group info and admin tools
- **Newsletter management**: follow, unfollow, mute and unmute newsletter, react, admincount and change owner
- **Economy system**: balance, work, beg, scavenge, deliver, craft, daily rewards, deposit, withdraw, pay, inventory, fish, hunt, mine, shop, rob, robbank, stats and leaderboards
- **Gambling and risk games**: coinflip, dice, roulette, slots, crash and blackjack for fast mini-game action
- **Tools and maker features**: sticker generation, weather, wiki, search, calculator, image tools, encoding/decoding and utility commands
- **Downloader**: Play youtube songs
- **Owner controls**: participant toggles, welcome/goodbye controls, promote/demote toggles and maintenance actions. Owner message toggles currently apply until the bot restarts; persistent toggle configuration is planned.

## Setup

Pick your system, run the blocks in order, then continue to **Start Sonic**.

### Windows

These work in both PowerShell and Command Prompt.

```shell
winget install -e --id OpenJS.NodeJS.LTS
```

```shell
winget install -e --id Git.Git
```

```shell
winget install -e --id Gyan.FFmpeg
```

Close the terminal and open a new one.

PowerShell only: if `npm` says that running scripts is disabled, run this once, then try again.

```powershell
Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope CurrentUser
```

### macOS

Install Homebrew if you do not have it and follow the "Next steps" it prints.

```bash
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
```

Install Git and FFmpeg. Use `ffmpeg-full` because the plain `ffmpeg` package lacks the WebP support that stickers need.

```bash
brew install git ffmpeg-full
```

```bash
echo "export PATH=\"$(brew --prefix ffmpeg-full)/bin:\$PATH\"" >> ~/.zshrc
```

```bash
source ~/.zshrc
```

Install Node.js.

```bash
touch ~/.zshrc
```

```bash
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.42.0/install.sh | bash
```

```bash
source ~/.zshrc
```

```bash
nvm install 26
```

### Linux

Install Git, FFmpeg and curl with the command for your distribution.

Arch:

```bash
sudo pacman -S --needed git ffmpeg curl
```

Debian or Ubuntu:

```bash
sudo apt update && sudo apt install git ffmpeg curl
```

Fedora:

```bash
sudo dnf install git ffmpeg-free curl
```

Install Node.js (bash shell).

```bash
touch ~/.bashrc
```

```bash
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.42.0/install.sh | bash
```

```bash
source ~/.bashrc
```

```bash
nvm install 26
```

## Check the installation

`node -v` should be `v22.17.0` or newer (`v26` if you used the `nvm` command above). The last command should list both `libopus` and `libwebp`.

```shell
node -v
```

```shell
npm -v
```

```shell
git --version
```

macOS and Linux:

```bash
ffmpeg -hide_banner -encoders | grep -E "libopus|libwebp"
```

Windows:

```shell
ffmpeg -hide_banner -encoders | findstr "libopus libwebp"
```

## Start Sonic

The same on every system.

```shell
git clone https://github.com/xodo2fast4u/sonic-bot.git
```

```shell
cd sonic-bot
```

```shell
npm install
```

```shell
npm start
```

Enter your number with the country code and no `+`, for example `27825551234`. On your phone open WhatsApp, then Linked devices, Link a device, Link with phone number and type the code from the terminal.

The defaults work without editing `.env`. The prefix is `!`.

To start it again later, open a terminal in the `sonic-bot` folder and run `npm start`. To update:

```shell
git pull
```

```shell
npm install
```

## Uninstall

First remove the device under WhatsApp Linked devices, then delete the `sonic-bot` folder. Deleting the folder also deletes your session and economy data.

Only remove the tools below if nothing else on your computer uses them.

### Windows

```shell
winget uninstall -e --id OpenJS.NodeJS.LTS
```

```shell
winget uninstall -e --id Git.Git
```

```shell
winget uninstall -e --id Gyan.FFmpeg
```

Leftover npm files, including any global npm packages:

PowerShell:

```powershell
Remove-Item -Recurse -Force "$env:APPDATA\npm", "$env:LOCALAPPDATA\npm-cache" -ErrorAction SilentlyContinue
```

Command Prompt:

```bat
rmdir /s /q "%APPDATA%\npm"
```

```bat
rmdir /s /q "%LOCALAPPDATA%\npm-cache"
```

If you changed the PowerShell policy, undo it:

```powershell
Set-ExecutionPolicy -ExecutionPolicy Undefined -Scope CurrentUser
```

### macOS

```bash
brew uninstall ffmpeg-full git
```

```bash
brew autoremove
```

```bash
sed -i '' '/ffmpeg-full/d' ~/.zshrc
```

```bash
rm -rf "$NVM_DIR" ~/.npm
```

```bash
sed -i '' '/NVM_DIR/d' ~/.zshrc
```

Open a new terminal afterwards.

### Linux

Remove Node.js and nvm:

```bash
rm -rf "$NVM_DIR" ~/.npm
```

```bash
sed -i '/NVM_DIR/d' ~/.bashrc
```

Then remove the packages. Many systems need Git, FFmpeg and curl for other things so check what your package manager lists before confirming.

Arch:

```bash
sudo pacman -Rns git ffmpeg
```

Debian or Ubuntu:

```bash
sudo apt remove git ffmpeg
```

Fedora:

```bash
sudo dnf remove git ffmpeg-free
```

## Configuration

Sonic reads configuration from `.env` and a built-in config module.

| Variable       | Description                               | Default                                      |
| -------------- | ----------------------------------------- | -------------------------------------------- |
| `SONIC_PREFIX` | Command prefix for bot commands           | `!`                                          |
| `OWNER_NUMBER` | Owner number used for owner-only features | (empty, auto-filled upon successful pairing) |
| `FFMPEG_PATH`  | Path or command used to run FFmpeg        | `ffmpeg`                                     |
| `NODE_ENV`     | Runtime environment                       | `production`                                 |

`NODE_ENV` accepts `development`, `production` or `test`:

- `development`: enables commands marked with `debug: true`, enables command hot reload, uses debug-level logging and stores the application database in `./src/data/sonic_dev.db`.
- `production`: excludes commands marked with `debug: true` and disables hot reload, uses info-level logging and stores the application database in `./src/data/sonic_database.db`.
- `test`: enables commands marked with `debug: true`, disables hot reload, uses error-level logging and uses an in-memory application database.

Only commands explicitly marked with `debug: true` are environment-specific. No current command modules use that marker so the debug-command filter is available without hiding any existing commands.

## Project structure

The main code lives under [src](src) and the folders are organized like this:

| Path                             | Purpose                                                                            |
| -------------------------------- | ---------------------------------------------------------------------------------- |
| [src/core](src/core)             | Message handling, routing, socket lifecycle, dependency injection and shared state |
| [src/commands](src/commands)     | Command implementations grouped by category                                        |
| [src/services](src/services)     | Business logic for user and economy features                                       |
| [src/database](src/database)     | SQLite access, repositories and migrations                                         |
| [src/config](src/config)         | Bot configuration and environment helpers                                          |
| [src/utils](src/utils)           | Logging, cooldowns, formatting and shared utilities                                |
| [src/cache](src/cache)           | Session and cache management                                                       |
| [src/monitoring](src/monitoring) | Health checks and metrics collection                                               |
| [src/security](src/security)     | Audit logging and security-related utilities                                       |
| [src/validation](src/validation) | Input validation                                                                   |
| [src/assets](src/assets)         | Bundled image assets for menus, level-ups and group participant messages           |
| [src/data](src/data)             | Where Economy Database gets created and lives                                      |
| [types](types)                   | TypeScript declarations for project dependencies and modules                       |

## Command overview

The command registry automatically loads command modules from the category folders in [src/commands](src/commands). The currently implemented command families are:

- General: `!ping`, `!info`, `!menu`, `!about`, `!profile`, `!runtime`, `!server`, `!speed`, `!owner`, `!modestatus`
- RPG & Combat: `!fight`, `!rpghunt`, `!classselect`, `!train`, `!equip`, `!unequip`, `!togglelevelup`, `!profile`
- Economy: `!balance`, `!daily`, `!weekly`, `!monthly`, `!yearly`, `!work`, `!beg`, `!scavenge`, `!deliver`, `!deposit`, `!withdraw`, `!pay`, `!inventory`, `!transactions`, `!leaderboard`, `!shop`, `!fish`, `!hunt`, `!mine`, `!rob`, `!robbank`, `!stats`, `!sell`, `!use`, `!interest`, `!gift`, `!heist`, `!bounty`, `!invest`, `!networth`, `!vault`, `!career`, `!craft`
- Gambling: `!coinflip`, `!dice`, `!roulette`, `!slots`, `!crash`, `!blackjack`, `!higherlower`, `!poker`, `!baccarat`, `!mines`, `!plinko`, `!derby`, `!keno`, `!wheel`, `!limbo`, `!war`, `!cups`, `!cashout`
- Tools: `!bible`, `!calculate`, `!decode`, `!define`, `!directions`, `!encode`, `!image`, `!name`, `!search`, `!songrecommendation`, `!deep`, `!chipmunk`, `!robot`, `!echo`, `!reverb`, `!bass`, `!nightcore`, `!underwater`, `!radio`, `!megaphone`, `!wallpaper`, `!weather`, `!wiki`
- Downloader: `!play`
- Maker: `!sticker`, `!brat`, `!hd`
- Newsletter: `!newslettermanage`, `!newsletteractions`
- Business: `!businesscatalog`, `!businesscollections`, `!businessorder`, `!businessproduct`, `!businessprofile`
- Chats: `!block`, `!botlist`, `!businessprofile`, `!calllink`, `!contact`, `!disappearing`, `!label`, `!presence`, `!privacy`, `!profilepicture`, `!quickreply`, `!star`, `!status`
- Community: `!communitycreate`, `!communityinfo`, `!communityinvite`, `!communitylist`, `!communitymanage`, `!communityparticipants`, `!communityrequest`, `!communitysettings`
- Group: `!ginfo`, `!groupcreate`, `!grouplist`, `!tagall`, `!mute`, `!unmute`, `!promote`, `!demote`, `!kick`, `!leave`, `!link`, `!groupmode`, `!join`, `!admins`, `!setname`, `!setdesc`, `!lock`, `!unlock`, `!add`, `!ephemeral`, `!revoke`, `!groupinvite`, `!grouprequest`, `!groupv4`
- Owner: `!mode`, `!participantson`, `!participantsoff`, `!promoterdemoteon`, `!promoterdemoteoff`, `!welcomegoodbyeon`, `!welcomegoodbyeoff`, `!additem`, `!removeitem`, `!setbalance`, `!resetbalances`, `!resetcooldown`, `!ban`, `!unban`

The menu is generated from the live command registry so newly added command files appear automatically without manual menu updates.

### Operating modes

Sonic starts in **public** mode and persists the chosen mode in SQLite across restarts. Only numbers in `OWNER_NUMBER` can change the mode. Anyone can check it with `!modestatus` or `!mode`.

| Mode                 | Behaviour                                                                             |
| -------------------- | ------------------------------------------------------------------------------------- |
| `public`             | Responds to commands everywhere (groups + DMs). Default.                              |
| `private`            | Responds only in DMs / private chats; ignores group commands.                         |
| `self`               | Responds everywhere but only to `OWNER_NUMBER`.                                       |
| `admin` (one group)  | `!mode admin` in a group that group becomes admin-only; everywhere else stays normal. |
| `admin` (all groups) | `!mode admin all` every group is admin-only; DMs still work for everyone.             |

Owners always bypass mode restrictions so they can manage the bot. Restricted users are ignored silently (no reply spam). Welcome/promote participant messages are suppressed in `private` and `self` modes.

## Development

### Test and lint

Run the full test suite and lint checks locally:

```bash
npm run test
```

```bash
npm run lint
```

```bash
npm run typecheck
```

```bash
npm run format:check
```

For the Jest coverage report and configured coverage thresholds run:

```bash
npm run test:coverage
```

### Adding a new command

1. Create a new file in the appropriate folder inside [src/commands](src/commands), such as [src/commands/general](src/commands/general) or [src/commands/economy](src/commands/economy).
2. Export a command object with `cmd`, `desc` and `run`.
3. Keep the logic focused and use the shared helpers for text replies, mentions, reactions, edits and images.

Example:

```javascript
import { emoji as e } from '../../config/config.js';

export default {
  cmd: ['hello'],
  desc: 'Greet the bot',
  run: async ({ text }) => {
    await text(`${e.sonic} Hello! I'm Sonic!`);
  },
};
```

The command loader scans each folder and picks up new files automatically so adding a new module usually only requires creating the file.

### Useful helpers

- `text(message)` sends a plain text reply.
- `mention(text, mentions)` sends a reply with mentions.
- `contact(displayName, phoneNumbers)` sends a contact card reply.
- `react(emoji, key)` reacts to a message.
- `edit(key, text)` edits an existing outgoing message.
- `image(source, caption, mimetype, mentions)` sends an image message from a URL or buffer. The caption, MIME type and mentions are optional.
- `sticker(buffer)` sends a sticker buffer as a quoted sticker message.
- `voice(audio, waveform, seconds)` sends a WhatsApp voice note using an Opus payload with `ptt: true` and waveform metadata for voice commands.
- `sonic` and `msg` expose the current Baileys socket and incoming message object.

Additional utilities exported from [src/utils/utils.js](src/utils/utils.js):

- `getTarget(msg, sonic)` returns the first mentioned user or the sender of a quoted message or `null` when no target is present (pass `sonic` to resolve LIDs in groups).
- `resolveSender(msg, sonic)` returns the message sender and handles group participants and LID fallbacks.

In development, command files are watched and reloaded automatically. Edit,
add or delete a JavaScript file under `src/commands` and use the command again
without restarting Sonic. The registry logs `Command source change detected`
and `Command registry hot reload complete`, including added, updated and
deleted command aliases. Set `NODE_ENV=production` to disable this watcher.

### Voice changer requirements

Voice commands process a sent or quoted audio message with the system `ffmpeg`
executable or the executable configured with `FFMPEG_PATH`. FFmpeg must include
the `libopus` encoder; see [Setup](#setup)
for installation and verification steps by operating system.

Each command sends a WhatsApp-compatible mono Opus voice note with a generated
waveform. No `audio-decode` package is required.

## Security & Privacy

- **No Message Storage**: Messages are not stored permanently
- **Owner-Only Commands**: Sensitive commands restricted to bot owner
- **Permission Checks**: Proper permission validation for group commands

> [!IMPORTANT]
>
> 1. **Phone Number**: Use your personal for fun WhatsApp number (not business)
> 2. **Internet Connection**: Stable internet required
> 3. **Session Persistence**: Auth session saved in `sonic_session.db` file
> 4. **Rate Limiting**: WhatsApp may rate-limit if commands are spammed
> 5. **Privacy**: Bot respects WhatsApp's privacy settings

## Deployment Options

### Termux (Android)

Install Termux from [F-Droid](https://f-droid.org/packages/com.termux/) or [GitHub](https://github.com/termux/termux-app/releases). Avoid the Google Play build.

#### Install

```bash
curl -fsSLO https://raw.githubusercontent.com/xodo2fast4u/sonic-bot/main/termux-setup.sh && bash termux-setup.sh
```

#### Start and pair

```bash
cd ~/sonic-bot
```

```bash
termux-wake-lock
```

```bash
npm start
```

Enter your number with the country code and no `+`. Copy the code from the terminal, switch to WhatsApp, open Linked devices, choose Link with phone number and paste it.

If Android offers to stop battery optimization for Termux, allow it. Otherwise turn it off for Termux in your phone settings.

The prefix is `!`. To use `.` instead, run this before starting. It replaces any existing `.env` file.

```bash
echo "SONIC_PREFIX=." > .env
```

#### Update

```bash
cd ~/sonic-bot
```

```bash
git pull
```

```bash
npm install --omit=dev
```

#### Stop

Press `Ctrl` and `C`, then release the wake lock.

```bash
termux-wake-unlock
```

#### Termux closes with signal 9

Android 12 and newer can kill background processes. On Android 14 and newer, turn on **Disable child process restrictions** in Developer options. Some phones place or name this setting differently.

### Cloud hosting

Sonic can also be deployed on services such as [Optiklink](https://optiklink.net/home) or similar Node.js hosts. Make sure to:

1. Upload the repository contents.
2. Install dependencies with `npm install`.
3. Optionally set `SONIC_PREFIX` (defaults to `!`).
4. Start the bot with `npm start`.

## Troubleshooting

### Common Issues

**Bot doesn't respond**

- Check if bot is connected (`!ping` command)
- Verify prefix is correct
- Ensure bot is in the group (for group commands)

**Authentication fails**

- Delete `sonic_session.db` and other files named `sonic_session`
- Restart bot and re-authenticate
- Check phone number format (include country code)

**Commands not working**

- Verify bot has necessary permissions
- Check group admin status for admin commands
- Ensure proper command syntax

**Performance issues**

- Check system resources
- Restart bot if running for extended periods
- Monitor internet connection stability

## Contributing

We welcome contributions! Please read our [CONTRIBUTING.md](CONTRIBUTING.md) guide for detailed information on:

- Code style and formatting standards
- File organization and naming conventions
- How to write tests
- Git workflow and commit message guidelines
- Security best practices
- Performance considerations

Quick start:

1. Fork the repository
2. Install dependencies:

   ```bash
   npm install
   ```

3. Create a feature branch:

   ```bash
   git checkout -b feature/your-feature
   ```

4. Make your changes and test:

   ```bash
   npm run test
   ```

5. Format, lint and typecheck:

   ```bash
   npm run format
   ```

   ```bash
   npm run lint
   ```

   ```bash
   npm run typecheck
   ```

6. Submit a pull request

For detailed guidance, see [CONTRIBUTING.md](CONTRIBUTING.md).

## Support

For issues, questions or contributions:

- Create an issue in the repository
- Check existing documentation
- Review code examples

## License

This project is under the [MIT License](./LICENSE)
