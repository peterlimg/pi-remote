# Pi Remote

Control local [Pi](https://pi.dev) coding-agent sessions from your phone or another browser. Read live threads, send prompts, answer approvals, supervise background workers, and switch sessions while others keep running on your computer.

Run `/pi-remote`, let it create an [opentunnel](https://opentunnel.xyz) address for your computer, and pair your phone with a 6-digit code or QR. Prefer your own relay? Deploy one on Render or your own server instead.

| Session chat | Miso check-ins | Background workers |
| :---: | :---: | :---: |
| <img src="docs/assets/chat.png" alt="Pi Remote mobile chat showing tool activity, a rendered Mermaid diagram, and the composer" width="260" /> | <img src="docs/assets/miso.png" alt="Miso session assistant showing a live question card and an editable message draft" width="260" /> | <img src="docs/assets/workers.png" alt="Workers bottom sheet showing an active coding worktree worker and a finished investigation worker" width="260" /> |

## What it does

- **Multi-session phone and desktop UI.** Browse running and saved sessions, pin active threads, search transcripts, render Mermaid diagrams with zoom and pan, quote selected text, and pull up past the end of a thread to start a fresh session with the same folder and model. Tablets and desktops get a collapsible side-by-side sidebar; light and dark themes follow your device or toggle manually.
- **Miso, the session assistant.** Tap the cat icon beside search to open [Miso](docs/assistant.md). The host watches independent sessions, batches updates, and surfaces open questions and editable message drafts in one place. Miso can inspect sessions and prepare drafts, while only your authenticated phone can answer questions or approve a send.
- **Encrypted Web Push notifications.** Add Pi Remote to your phone's Home Screen (iOS 16.4+ or desktop/Android PWA) and enable question notifications in Miso's menu. The host sends end-to-end encrypted Web Push alerts when an off-screen session waits for input, costing zero model tokens.
- **Background workers in any session.** Every session can delegate read-only investigations or isolated Git worktree coding tasks to [background workers](docs/coordinator.md). Inspect live read-only worker logs from the **Workers** bottom sheet, review diffs in the main conversation, and integrate reviewed patches without leaving your thread.
- **Direct voice dictation.** On live `openai-codex` models, tap the microphone beside Send for [WebRTC voice dictation](docs/voice-dictation.md). Your Mac authorizes the session with its saved Codex login, while audio and transcripts stream directly between your phone and OpenAI without crossing the host or relay.
- **Native iPhone client.** Install the [iPhone app](ios/PiRemote/README.md) (`ios/PiRemote`) to wrap the web UI in a `WKWebView` with continuous pull-to-start-new-session haptics and a native **Quote** selection menu item.

## Get started

Requires Node.js 22.19+, Git (2.31+ for coding workers), and a working Pi installation (1.4+ for background workers) on macOS or Linux.

### 1. Install

```sh
pi install git:github.com/peterlimg/pi-remote
```

Pi installs the dependencies. Pi Remote includes the extensions for pairing, chat, Miso, and background workers on native Pi models. You do not need `pi-subagents` for those workers.

Install these extras on the computer running Pi only if you use the corresponding feature:

| Feature | Pi extension |
| --- | --- |
| Provider account limits (`/usage`) and the Fast toggle on supported Codex models (`/fast`) | Run `pi install npm:@narumitw/pi-usage`. Session token totals work without it. |
| `claude-sdk/*` models and `/claude-usage` | Follow the [pi-claude-sdk install instructions](docs/sdk-package-installation.md). Claude SDK workers require version 0.1.1 or newer loaded in the parent session. |

After installing, start Pi or run `/reload` in each existing idle Pi terminal. Type `/` to check that the commands you installed appear. Refreshing the phone alone does not load extensions.

### 2. Connect with `/pi-remote`

Run `/pi-remote` in an interactive Pi terminal and press Enter on **Use opentunnel**. If the opentunnel CLI is missing, the same Enter installs it globally with `npm install -g opentunnel` (no account needed). Pi then runs `opentunnel route add pi-remote <port>`, creates your tunnel, registers it at login, and returns a fixed `https://pi-remote.<id>.opentunnel.xyz` address.

The first tunnel waits for its TLS certificate, which can take a few minutes. Your address stays the same until you run `opentunnel delete`. To use a Render or self-hosted relay instead, press **R** on the setup screen and follow [Relay options](#relay-options).

### 3. Pair your phone

Pi starts the background host and checks the phone-login path through your tunnel or relay before showing your credentials. If the check fails, Pi explains what to fix instead of showing an unusable screen. Press Escape to cancel, or run `/pi-remote` to retry.

Connect your phone in either way:

- **6-digit pairing code.** Open your saved phone address and enter the single-use code shown by `/pi-remote` (or `pi-remote pair` in any terminal). Codes expire after 60 seconds and use a password-authenticated key exchange ([pairing details](docs/phone-login.md)).
- **QR code or private link.** Scan the QR to open the app and sign in directly. Opening a private link in Safari also offers a one-time transfer code for an installed Home Screen PWA.

## Daily use

Your phone address is saved in `~/.pi/remote/config.json`. Future `/pi-remote` runs skip setup, verify connectivity, and show your pairing code and QR. The background host survives closing your terminal; keep your computer awake and the tunnel or relay running.

### Commands

| Command | Where | Action |
| --- | --- | --- |
| `/pi-remote` | Pi | Start or reuse the host and show the pairing code and QR |
| `/pi-remote status` | Pi | Check host and relay connectivity |
| `/pi-remote stop` | Pi | Stop remote access without stopping terminal agents |
| `/pi-remote restart` | Pi | Restart the host after code changes and show the QR |
| `/pi-remote setup` | Pi | Choose opentunnel or a relay again after stopping the host |
| `pi-remote pair` | Shell | Print a fresh 6-digit pairing code and QR while the host is running |
| `pi-remote status` | Shell | Check whether the host and relay are running |
| `pi-remote unlock <file \| service>` | Shell | Clear a stale owner lock after a crash |

### Working from the phone

- **Sessions and slash commands.** Switching sessions never stops running work. Type `/` to browse that session's extension commands, prompt templates, and skills. `/new` opens a separate session in the same project while the original keeps running.
- **Models and effort.** Use the composer's model picker or `/model provider/model-id` to switch models for the current session without changing your default for new sessions. Built-in terminal menus such as `/settings` still require the computer.
- **Uncertain sends.** If a prompt loses its acknowledgement, inspect the conversation before retrying. Pi Remote does not replay uncertain commands automatically.
- **Home Screen PWA or iPhone app.** Add the web app to your phone's Home Screen for full-screen use and Web Push notifications, or build the native wrapper in [ios/PiRemote/README.md](ios/PiRemote/README.md).

## Architecture and security

Your computer makes only outbound connections; no inbound firewall port is needed. Pi, your files, and your model credentials stay on your computer.

```mermaid
flowchart LR
    subgraph Computer["Your computer"]
        Pi["Pi sessions"] <--> Host["Background host + web app"]
        Host <--> Tunnel["opentunnel"]
    end
    Phone["Phone browser / iPhone app"] <-->|"HTTPS / WSS"| Edge["opentunnel relay<br/>(cannot decrypt)"] <--> Tunnel
```

### Trust boundaries

- **opentunnel (default).** HTTPS ends on your computer. The tunnel routes encrypted traffic by hostname without a key to read it, and your computer serves the web app directly. Because opentunnel is a young third-party service that issues your certificate through DNS it controls, its operator could in principle issue another certificate and serve modified page code to your phone, which could read the login key and defeat end-to-end encryption. Use opentunnel only if you trust its operator as you would a relay host. Your tunnel hostname appears in public certificate logs; the login token protects access.
- **Render or self-hosted relay.** The host connects out to a relay you run, and the phone connects to that relay. Traffic between your phone and computer is end-to-end encrypted, so the relay forwards ciphertext and cannot read conversations or send commands. Because the relay still delivers the web app's page code from your computer to your phone, a tampered relay deployment could ship modified code. Deploy only from a repository and host you trust.

### Login links and revocation

- The QR encodes a reusable private login link carrying both the login token and the encryption key. The key stays in the URL fragment and never reaches the relay. Keep private links and pairing codes out of logs and shared recordings, and use trusted browsers.
- Login persists until you tap **Sign out** or clear browser data. Temporary disconnects retry automatically without erasing your login or drafts.
- To revoke phone access, stop the host and relay, replace `clientToken` in `~/.pi/remote/config.json` with a fresh 32-byte random secret, update `PI_REMOTE_RELAY_CLIENT_TOKEN` on any relay, and restart both. This also rotates the encryption key. There is no per-device revocation.

## Relay options

| Transport | Setup | Trust boundary | Cold start |
| --- | --- | --- | --- |
| opentunnel (default) | Zero accounts, automatic CLI install | Direct HTTPS to your computer; trusts opentunnel DNS/cert | None |
| Render relay | Free Render account, Blueprint deploy | E2EE payload; trusts your Render deployment for page code | About 1 minute on Free plan |
| Self-hosted relay | Node.js 22.19+ and reverse proxy (e.g. Caddy) | E2EE payload; you control both server and page code | None |

### Deploy a Render relay

Run `/pi-remote` (or `/pi-remote setup` after stopping the host) and press **R**. Pi walks through three steps, one per screen, with Enter running each step's action:

1. Press Enter to open the [Deploy to Render page](https://render.com/deploy?repo=https://github.com/peterlimg/pi-remote/tree/main), which builds directly from this repository's `main` branch. If you create a new Render account during sign-up, Render does not redirect back automatically; press **O** on the next screen to reopen the deploy page.
2. Name the Blueprint as Pi suggests (`pi-remote-<your computer>`). Press **1** to copy the host token into `PI_REMOTE_RELAY_HOST_TOKEN` and **2** to copy the client token into `PI_REMOTE_RELAY_CLIENT_TOKEN`. Do not paste either token into chat.
3. Click **Deploy** and wait until the service is **Live**. Return to Pi, paste your `https://...onrender.com` URL, and press Enter.

Render's Free plan is enough, and no GitHub connection is required because this repository is public. Keep one relay instance per computer; it handles up to 16 browser connections and needs no database. The Free plan sleeps when idle and can take about a minute to wake.

### Run a relay on your own server

Get your tokens from `/pi-remote setup` (press **R**) or `pi-remote relay-env`, then deploy this repository on a server with Node.js 22.19+ using `npm ci --omit=dev --ignore-scripts`. Set these environment variables privately in your process manager:

```text
PI_REMOTE_RELAY_HOST_TOKEN=<host token from your Pi computer>
PI_REMOTE_RELAY_CLIENT_TOKEN=<client token from your Pi computer>
PI_REMOTE_PUBLIC_URL=https://remote.example.com
```

Run `node bin/pi-remote.mjs relay` from the repository directory with automatic restart enabled. It listens on `127.0.0.1:8788`. Point your domain at the server and proxy HTTPS and WebSockets to that port, for example with Caddy:

```caddyfile
remote.example.com {
    reverse_proxy 127.0.0.1:8788
}
```

Allow ports 80 and 443 for Caddy and keep 8788 private. Once the server is live, paste its HTTPS address into Pi's setup screen.

## Update and troubleshooting

### Update

1. Run `pi update git:github.com/peterlimg/pi-remote`.
2. Stop remote access with `/pi-remote stop`.
3. Exit and restart your Pi terminals, resume your sessions, and run `/pi-remote`. (`/reload` alone does not refresh cached shared modules after code changes.)
4. Refresh the phone page.

Because your computer serves the web UI, most app updates need no relay redeploy. Render does not automatically redeploy a relay created from this public repository. When `/pi-remote` reports an older relay version, open your Render service and choose **Manual Deploy > Deploy latest commit**. On a self-hosted relay, pull and restart the service.

### Troubleshooting

- **Connection fails.** Check `/pi-remote status` and `~/.pi/remote/host.log`. Run `/pi-remote stop`, then `/pi-remote setup` to check your tokens and address. Note that `/health` checks only the relay process, not whether your computer is connected.
- **Custom domain mismatch.** The configured HTTPS address must match the URL your phone opens. For a Render custom domain, update `PI_REMOTE_PUBLIC_URL` in Render's start command and rerun `/pi-remote setup`. Environment overrides take precedence over saved config values.
- **Voice button missing.** The microphone appears only on live `openai-codex` models when your Mac has a current Codex sign-in in `~/.codex/auth.json` (or `CODEX_HOME/auth.json`).

## Documentation and development

Deep-dive docs for individual subsystems live in `docs/` and `ios/`:

| Guide | Topic |
| --- | --- |
| [docs/assistant.md](docs/assistant.md) | Miso check-ins, approved drafts, notifications and delivery limits |
| [docs/coordinator.md](docs/coordinator.md) | Background workers, Git worktrees, permissions, and restart recovery |
| [docs/voice-dictation.md](docs/voice-dictation.md) | Dictation, microphone privacy and live verification |
| [docs/generated-videos.md](docs/generated-videos.md) | Stage a video attachment for the phone |
| [docs/phone-login.md](docs/phone-login.md) | 6-digit SPEKE pairing protocol, Safari-to-PWA handoff, and reconnect behavior |
| [docs/session-lifecycle.md](docs/session-lifecycle.md) | Terminal handoff, worker-only updates and safe host restarts |
| [ios/PiRemote/README.md](ios/PiRemote/README.md) | Native iPhone `WKWebView` client, Xcode setup, and haptic checks |
| [DESIGN.md](DESIGN.md) | Design decisions for the conversation and Workers sheet |

### Development checks

```sh
npm run check
npm test
npx playwright install chromium
npm run test:browser
```

Targeted end-to-end and TLA+ model-checking suites cover individual subsystems:

```sh
npm run verify:assistant     # TLA+ invariants for Miso wakes, drafts, and restarts
npm run test:assistant       # Browser + real host + Pi RPC checks for Miso and Web Push
npm run verify:coordinator   # TLA+ invariants and host boundary replay for workers
npm run test:coordinator     # End-to-end worker investigations, worktrees, and integration
npm run test:voice           # Isolated host + browser WebRTC dictation checks
npm run test:lifecycle       # Managed session lifecycle and restart recovery
```
