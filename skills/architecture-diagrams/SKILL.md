---
name: architecture-diagrams
description: Map a project's architecture and draw valid Mermaid diagrams (flowchart, sequence, ER, state, class) in chat. Use when the user asks for a diagram, flow, architecture, structure map or "how does it work".
---
# Architecture mapping and Mermaid diagrams

## Mapping a project (read-only first)
1. `list_dir` the root; read `package.json`/`pyproject`/`build.gradle`, README, entry points.
2. `search` for routes, handlers, models, config, env usage. Note external services.
3. Produce: one overview diagram (components and arrows), one flow for the main user journey, and a short table of modules (file -> responsibility).

## Mermaid rules (the chat renders ```mermaid blocks)
- Output ONE complete fenced block: ```mermaid ... ``` with the closing fence. Never stream half a diagram.
- First line is the type: `flowchart TD`, `sequenceDiagram`, `erDiagram`, `stateDiagram-v2`, `classDiagram`.
- IDs are simple (`A`, `API`, `DB`); labels go in brackets. **Quote labels that contain parentheses, brackets, colons, slashes, commas or quotes:** `A["Login (OAuth)"]`.
- Use `<br/>` for line breaks inside quoted labels. Avoid raw `&`, `<`, `>` and unbalanced quotes; write "and".
- Edge labels: `A -->|"text"| B`. No semicolons needed. Do not use the word `end` as a node id (use `End` or `done`).
- Keep diagrams small (under ~20 nodes); split big systems into several diagrams.
- Emoji are fine inside quoted labels.

Examples
```mermaid
flowchart TD
  U["User"] --> W["Web UI"]
  W -->|"POST /api/send"| S["Server"]
  S --> A["Agent loop"]
  A --> M["Model provider"]
  A --> T["Tools: files, shell, browser"]
```
```mermaid
sequenceDiagram
  participant U as User
  participant S as Server
  U->>S: send message
  S-->>U: stream reply
```

## After drawing
If the user reports a diagram error, re-emit a corrected, fully quoted version. Also offer the same diagram as plain text so nothing is lost.
