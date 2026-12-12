---
name: debugging-qa
description: Systematic debugging and automatic QA - reproduce the bug, find the root cause, fix, add a regression test, verify in browser or tests. Use for any bug, error, crash, "it does not work" or when asked to test or review a project.
---
# Debugging and QA loop

Never guess. Follow the loop; keep a checklist with `update_todos`.

## 1. Reproduce
- Get the exact error text, steps and environment. Run the failing command or open the page with `browser` and capture Console + screenshot.
- If you cannot reproduce it, say so and list what you tried.

## 2. Isolate
- Read the stack trace bottom-up to the first line in the user's code.
- Bisect: disable half the code/inputs; use `search` to find where a string/value originates.
- Check the boring causes first: typo, undefined/null, async not awaited, wrong path, wrong env var, version mismatch, stale cache, port in use.
- Add temporary logging at boundaries (inputs, outputs, branch taken). Remove it after.

## 3. Find the ROOT cause
Ask "why" until the answer is a code defect, not a symptom. Example: "400 model field is required" -> request body has no `model` -> variable is a Promise -> an `async` function was not awaited.

## 4. Fix minimally
Smallest change that removes the cause. Do not refactor unrelated code. Keep behavior for everything else.

## 5. Prove it
- Write a regression test that FAILS before the fix and PASSES after (run it both ways when cheap).
- Re-run the original reproduction.
- Run the whole test suite / `npm run build` / lint / typecheck.
- For UI: screenshot before/after at 390x844 and desktop; check console is clean.

## 6. Automatic QA sweep (when asked to "test everything")
1. Static: typecheck, lint, `node --check`, dependency audit.
2. Unit/integration tests; add missing ones for critical paths.
3. UI: click every control, submit every form with valid, empty and hostile input (`<script>`, very long text, emoji).
4. Edge: offline, slow network, empty data, duplicate clicks, back/forward, refresh mid-action.
5. Security: injection, path traversal, auth bypass, secrets in code/logs, CORS, rate limits.
6. Write findings as a table: ID, severity, where (file:line), repro, root cause, fix, status.

## 7. Report
State what was broken, why, what you changed, how you verified, and what you could NOT verify.
