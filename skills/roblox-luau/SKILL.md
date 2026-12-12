---
name: roblox-luau
description: Write Roblox game code in Luau (server/client scripts, RemoteEvents, DataStore, GUI, tycoon/simulator systems) as copy-paste scripts or Rojo projects. Use for any Roblox game-development request.
---
# Roblox (Luau) game development

Scope: building your own games in Roblox Studio. Do not write code intended to cheat in or attack other people's games.

## Where code lives
| Location | Script type | Use |
|---|---|---|
| `ServerScriptService` | Script | authoritative game logic, DataStore, awards |
| `ReplicatedStorage` | ModuleScript, RemoteEvent/Function | shared modules and the client-server bridge |
| `StarterPlayerScripts` / `StarterGui` | LocalScript | input, camera, UI |
| `ServerStorage` | anything | assets the client must not see |

## Golden rules
1. **Server is the authority.** The client only asks; the server validates (range, cooldown, ownership, type) and applies. Never trust RemoteEvent arguments.
2. Use `game:GetService("X")` at the top. Use `task.wait`, `task.spawn`, `task.delay` (not `wait`, `spawn`).
3. Clean up: disconnect connections, destroy temp instances, `Debris:AddItem`.
4. Typed Luau: `--!strict` and annotate function signatures in modules.
5. Rate-limit remotes per player. Sanitize any text shown to others (`TextService:FilterStringAsync`).

## Patterns
```lua
-- ReplicatedStorage/Remotes: create RemoteEvent "Buy"
-- ServerScriptService/Shop.server.lua
local Players = game:GetService("Players")
local Remote = game.ReplicatedStorage.Remotes.Buy
local PRICES = { Sword = 100 }
Remote.OnServerEvent:Connect(function(player: Player, item: unknown)
	if typeof(item) ~= "string" or not PRICES[item] then return end
	local cash = player:FindFirstChild("leaderstats") and player.leaderstats:FindFirstChild("Cash")
	if cash and cash.Value >= PRICES[item] then cash.Value -= PRICES[item] --[[ give item ]] end
end)
```
DataStore: wrap `GetAsync`/`UpdateAsync` in `pcall`, retry with backoff, save on `PlayerRemoving` and `game:BindToClose`, use `UpdateAsync` for increments, version your data schema.

Performance: avoid per-frame loops over all parts, use CollectionService tags, `Heartbeat` only when needed, stream with `StreamingEnabled` for big maps.

## Delivery format
Give each script with its **full path and type** as a header, in the order to create them, so the user can copy/paste into Studio. For multi-file projects offer a Rojo layout (`default.project.json`, `src/server`, `src/client`, `src/shared`).

## Verify
You cannot run Studio here. Run a Luau linter if available (`selene`, `luau-analyze`), re-read every script for nil access and wrong services, and give the user a short test plan (what to click, what output to expect in the Output window).
