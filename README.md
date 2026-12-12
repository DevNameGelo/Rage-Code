# RageCode

An AI coding agent with a web UI that runs **on your device** — Android (Termux), PC, laptop, macOS, WSL. It reads, writes, runs and tests code with real tools: files, shell, background servers, a headless browser, web search, video rendering, and skills.

**Bring your own model:** add an API key for any provider in Settings (several have free tiers: OpenRouter `:free` models, Google Gemini, NVIDIA build, Groq), or use a local model with Ollama / LM Studio.

## Install

### Android (Termux)
```sh
pkg install -y git
git clone https://github.com/DevNameGelo/Rage-Code && cd Rage-Code
sh install.sh
ragecode
```
That's it. `ragecode` starts in the background (wake-locked, phone-optimized) and opens the UI. No manual `cat > $PREFIX/bin/...` needed — the installer creates the command for you.

### PC / laptop / macOS / WSL
```sh
git clone https://github.com/DevNameGelo/Rage-Code && cd Rage-Code
sh install.sh        # auto-detects your system, installs deps hints, creates the command
ragecode
```
Requirements: Node 20+, `unzip`, `ffmpeg` (the script tells you the exact install command if something is missing). Chromium is optional (for browser testing).

Commands: `ragecode` (start + open) · `ragecode stop` · `ragecode status` · `ragecode log` · `ragecode url` (copyable link) · `ragecode run` (foreground).

## Terminal: local (default) or cloud (E2B) — per chat

Every chat picks its own terminal — **local by default**:

- **Normal chats** run everything on your own device (Termux/PC/laptop). No setup, works offline.
- **Cloud chats** run the same tools, the same commands — but on a fast Linux VM in the cloud (E2B). For low-end phones: heavy builds, big installs, long renders run in the cloud while your phone stays cool.
  - **No file transfer**: a cloud chat starts with an empty sandbox — nothing is uploaded, so big local folders can't break it. Everything the agent makes lives in the sandbox (shared across your cloud chats).
  - Dev servers get **public https URLs** (`https://<port>-<id>.e2b.dev`) that open on any device.
  - The sandbox is reused while alive (files persist), kept alive with a 15-min auto-renewed timeout, and can be stopped any time from Settings.
  - Renders and video encodes run inside the sandbox (headless Chromium + ffmpeg, no npm deps).

Switch a chat with **`/cloud`** / **`/local`**, start a cloud chat with **`/cloudchat`**, or Settings → Terminal. Needs a free E2B API key ([console.e2b.dev](https://console.e2b.dev) — free credits included). The key lives only on your device.

## The model system

- **19 providers** — OpenRouter, NVIDIA, Gemini, OpenCode Zen/Go, Anthropic, OpenAI, Groq, DeepSeek, Mistral, xAI, Together, Cerebras, Fireworks, Glama, Z.AI, Moonshot, Ollama & LM Studio (local), plus any custom OpenAI-compatible endpoint.
- **Auto-failover (FreeLLMAPI-style)** — pick a main model; if it hits a rate limit mid-work, RageCode benches that key (90s cooldown), switches to the next ready model from your other providers, and keeps going. Toggle it in Settings → Model failover. Mid-stream switches are safe: a reply is never restarted after tokens started flowing.

## Skills

Capability packs you can type, autocomplete, or upload:

- Type `/` in the message box — commands and skills appear together. **Fuzzy**: `/stic` or even `/sf` finds `stick-figure`. Click or press Enter.
- `/skill-name <task>` loads the skill's instructions into the task automatically.
- The agent can also load skills itself via the `skill` tool (it sees names + descriptions each step).
- **Upload your own**: Settings → Skills → Upload .zip — any zip with `SKILL.md` at the root or inside one folder (Claude/ClawHub skill zips work).
- Skills live in `~/.ragecode/skills/` (global) or `.ragecode/skills/` + `.claude/skills/` (per project).

## What's in the chat

- **Markdown with Mermaid diagrams** — ```mermaid blocks render as real diagrams (works offline — the engine is bundled). Ask "diagram the login flow" and you get a picture.
- Images, videos and files in chat with zoom/download; tool-call cards you can expand; thinking blocks; task checklists.
- Ask-first / Auto / Plan permission modes; approvals with screenshots; undo for file changes.
- Subagents (`task`), MCP servers, `/goal` (work until verified), schedules, hooks, memory.

## Tools the agent has

Files (read/write/edit/search) · shell (with timeout) · background processes · preview server · headless Chromium (open/click/type/screenshot/console) · DuckDuckGo web search + page fetch · animation frame rendering + ffmpeg MP4 export · skills · subagent research · phone integrations (notifications, open in app) where available.

## Safety

- Listens only on 127.0.0.1 with a secret token; signed media links; host checking.
- Destructive commands always ask, even in Auto mode. Project-folder boundary by default in Ask mode.
- Keys stay in `~/.ragecode/config.json` on your device.

## Development

```sh
node test/e2e.js            # full regression (mock provider, real browser+ffmpeg)
python3 test/e2e_v03.py     # skills + rage model + mermaid suite
python3 test/failover_e2e.py     # 429 → auto-switch test
python3 test/cloud_e2e.py <port> # cloud terminal vs mock E2B (needs an app on <port>)
```

No npm dependencies at runtime — plain Node 20+, zero install steps beyond the system packages.

## Differences from Claude Code / OpenCode

RageCode takes the proven parts (skills with SKILL.md, slash commands, plan mode, todo lists, subagents, MCP, permission rules) and adds: a **mobile-first web UI** (also great on desktop), **12 bundled skills**, **automatic provider failover**, **built-in headless browser testing with screenshots in chat**, **video rendering**, and **zero-install skills** from zip — running fully on YOUR device, not in someone's cloud.
