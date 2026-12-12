# Changelog

## v0.5.1 — 2026-12-12

**Fixed: sent text reappearing in the textbox.** The per-chat draft is now cleared on the server the moment you hit send (previously only localStorage was cleared, so reopening the chat restored the already-sent text).

**Fixed: "Cloud read 400/404" in the cloud workspace.** Some sandbox files (root-owned after sudo, odd permissions) can't be read by the envd file API. Reads now fall back to a shell read (`base64` + `sudo -n`) — verified live against a root-owned chmod-600 file. The workspace browser opens any file now.

**Silenced "Context is nearly full — compacting".** Compaction still runs automatically at 70% of the window; it just no longer posts a message every reply.

**NVIDIA 429 (Too Many Requests) no longer stops the run.** When every provider in the fallback chain is rate-limited, the agent now silently retries the whole chain with growing delays (10s → 20s → … capped 60s) until a provider answers or you press Stop. 429 "trying another key" toasts are gone too. Rate limits are temporary; your work continues by itself.

**OpenCode device login — exactly like the official CLI.** Settings → OpenCode → "Connect via web": RageCode requests a device code, opens `opencode.ai/console/device?user_code=XXXX`, you approve the code in the browser, and the key is saved to your phone automatically. No manual key creation, no pasting (endpoints verified against opencode's own client).

## v0.5.0
## v0.5.0 — 2026-12-12

**Vision-model switching REMOVED.** The chat model never changes for images. New `describe_media` tool: runs a VLM (local Ollama vision model → Ollama Cloud → any provider with a vision model) on an image or on frames extracted from a video, and returns a text description. Your model keeps its identity.

**5-second request pacing.** Model requests are spaced ≥5s apart on every provider (Settings → pacingMs, 0 = off) so free tiers stop 429-ing mid agent-loop.

**Sandbox recycle resilience.** Every cloud write auto-mirrors to a phone-side folder (no account, no git needed). When E2B recycles the sandbox (envd 404/401), the app auto-reconnects AND auto-restores the mirrored files; a `restore_workspace` tool exists for manual restores. The system prompt tells the AI to restore instead of retrying into errors.

**Separate Cloud and Local chat UIs.** A chat's terminal is fixed at creation: "Create Cloud Chat" button, `/cloud` / `/cloudchat` create cloud chats, `/local` creates local ones. The sidebar splits ☁ Cloud chats / Local chats with separate histories. Switching an existing chat is no longer possible.

**Per-chat draft autosave.** What you type is saved per chat on the server — refresh the page mid-sentence, come back to that chat, your text is still there.

**Auto mode = truly auto.** AUTO no longer asks for any command approval. Only the DANGER list (rm -rf /, mkfs, force pushes, curl|sh, …) still asks in any mode.

**ask_user structured forms.** ask_user accepts `inputs` (labeled text fields, e.g. "GitHub API key: [paste]") and `detail`; the user gets fields + a Send button, answers return as labeled values.

**Scroll fixes.** Collapsing a thinking block or scrolling up during a reply no longer snaps you back to the bottom (sticky-freeze on toggles; programmatic scrolls don't fight your position).

**Local attach/download without data.** Long-press the attach button → "attach by path": the server clones the file into the chat's uploads (instant, zero HTTP body, works for 1 GB). Local downloads were already server-side copies; cloud files now download via a phone-side cache (the sandbox file is pulled once, then served locally).

**Ollama Cloud provider added** (ollama.com/v1) + fallback ids refreshed (NVIDIA → minimaxai/minimax-m3.1-flash live-verified, Gemini → gemini-3.8-flash, OpenRouter → openrouter/auto).

**CLI**: `ragecode logs`, `ragecode version`, `ragecode help`, low-RAM tip on start.

**OpenCode "Connect via web"** button opens the OpenCode console sign-in, guides you to create an API key and paste it in.

## v0.4.1
## v0.4.1 — 2026-12-10

**Cloud uploads now go INTO the sandbox.** Uploading a file in a cloud chat pushes it to `/home/user/project/uploads/<name>` in the E2B VM (zip files auto-extract there), and the response returns the sandbox path — the AI can read it immediately with its cloud file tools. Previously uploads were saved on the phone while the AI's tools looked in the sandbox, so cloud chats could never see uploaded files.

**Environment awareness in the system prompt.** Cloud chats now explicitly say: files live at `/home/user/project/uploads/` in the sandbox, never on the phone; use `apt-get` (not `pkg`); suggest downloading produced files via the file browser. Local chats say where uploads land locally. The AI no longer runs Termux commands while on the cloud sandbox.

**NVIDIA 404 "Function not found" on images — fixed two ways.**
- Vision-model routing skips catalog entries the account can't call (embed/rerank/etc.) and never re-picks a sibling that 404'd for 24h.
- If a vision swap still hits `404 Function not found`, the request is retried text-only on the ORIGINAL model — you get a reply instead of an error. A notice explains the images were dropped.

**No-vision hint:** when a model can't see images, the agent is told to run a local vision model (ollama/pip package) or ask the user, never to pretend.

## v0.4.0
## v0.4.0 — 2026-12-10 (audit-fix release)

Applied the external audit pack (ragecode-fix-instruction) plus its FIX.md items:

**Blocker fixes (from the audit's patches 0001-0005)**
- NVIDIA 400 "model field is required": `visionModelFor()` is now awaited (a Promise has no `.model`); a missing vision model continues with text instead of skipping the provider; requests can never be sent without a model.
- Cloud terminal 415: `process.Process/Start` now speaks real Connect streaming framing (`application/connect+json`, 5-byte framed body, event stream with a final flags=2 frame). Verified against a protocol-strict mock.
- Mermaid "bombs": unclosed fences no longer render mid-stream; `suppressErrorRendering` on; error SVGs removed on failure only; svg cache; measured 0 leaked nodes while streaming.
- `process_log` / `stop_process` no longer crash (missing `c` param).
- Rage AI provider fully removed (code, UI, docs, tests); one-time migration moves `nvapi-…` keys from `keys.rage` to `keys.nvidia` and resets rage models. Old chats open fine.
- Skills: 12 bundled skills in `skills/`, project roots (`.claude/skills`, `.ragecode/skills`) load, zip skills keep their SKILL.md name, bundled/project skills can't be deleted. Skill-routing paragraph in the system prompt.
- Cloud cwd leak fixed (cwd resets on chat/terminal switch; server only accepts `/home/user…` for cloud).
- Chat-list cloud badge; onboarding CTA shows when no keyed provider is ready; process-level unhandledRejection/uncaughtException handlers.

**FIX.md 7-12 (this release, hand-applied)**
- Retry now RESUMES (drops only the trailing error, keeps all work); "Restart turn" available as the old behavior.
- File API boundary (security): reads/writes/deletes/links only inside project dirs, Downloads, and app data — `/etc`, `~`, symlink escapes blocked; Settings → Security "Allow whole device" opt-out. Signed `/file` links enforce the same boundary.
- Dangerous-command rules broadened (curl|sh, sudo sh, chmod -R 777 /, > /dev/sd*, dd to devices, git clean -fd/-fx, force pushes) — always ask, even in Auto.
- SSRF guard on `web_fetch`: loopback/LAN/metadata blocked unless "Allow local/LAN fetch" is on (Settings → Security).
- Scheduled (unattended) runs auto-deny approvals after 6h with a note in chat, instead of hanging forever.
- Auto context compaction at ~70% of the model window (est. chars/3.5), keeps last messages verbatim.
- Pacing: blanket 5s NVIDIA delay REMOVED; keys cool down from `Retry-After` after 429/5xx only.
- Fallback chain verifies models against the live provider list (picks the newest if the default retired) and now includes custom providers.
- Skill-used cards persist as chat messages.
- Cloud: domain defaults to `e2b.app` (API domain wins); make_video no longer `apt-get`s as non-root (sudo -n + clear error).
- Test infrastructure: protocol-strict `mock_e2b.py` (Connect framing enforced, unary=JSON, multipart uploads, envd auth, ListDir 404), `npm test` runs all 13 suites with temp homes and free ports, migration test, security table test, retry regression, MIT LICENSE, README claims fixed, voice default en-US, `ragecode update` command (git pull / zip fallback + restart).

**Known issues (honest)**
- `cloud_render_test` CHECK2 (make_video step): the second agent request consistently gets NVIDIA account-side `404 Function not found` referencing the render tool-call id; a minimal reproduction with the same message shape passes, so the client protocol is believed correct — suspected NVIDIA-side tool routing with this account/model. CHECK1 (cloud render) passes.
- Live E2B (real key) not tested from this environment; everything cloud is verified against the strict mock.

## v0.3.4
Fixes from the previous round: cloud multipart file upload (415), mkdir /home/user/project on connect (ListDir 404), rage key fallback to NVIDIA keys, version display + update check, cloud/local awareness in prompts.
