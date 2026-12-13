---
name: terminal-edit-and-build
description: Use when editing any UI, panel, theme, style, script or navigation in LEKHA Financials (portfolio-terminal), when a change disappears after a build or doesn't show up, or when a build stops with "patch ... matched N times", "pane missing" or "fragments not placed".
---

# Edit the right file in portfolio-terminal

Much of `public/` is generated **and committed**, so it looks editable. If a file's first line says
`GENERATED`, change its source instead.

```
public/v2/ (frozen) + public/v3/src/  --scripts/build-v3.mjs-->   public/v3/*
public/v3/* + public/v2/index.html    --scripts/build-app.mjs-->  public/app/*, app/stage.html
app/src/, app/stage.html, login/      --vite-->                   public/index.html, public/assets/, login page
```

| To change | Edit |
|---|---|
| Anything in the new app shell, pages, navigation | `app/src/` (navigation is `app/src/nav.js`) |
| Sign-in page | `login/` |
| A classic panel's markup | `public/v3/src/`, or a patch in `scripts/build-v3.mjs` |
| Classic engine behaviour | A named patch in `scripts/build-v3.mjs` |
| Classic styles or themes, in the new app only | A named patch in `scripts/build-app.mjs` |
| Shell and engine bridge | `public/app/shell-bridge.js`. Hand-written, despite its folder |
| `/v2` itself | Nothing. It is frozen |

## Build and check

```bash
node scripts/build-v3.mjs      # only if public/v3/src or a v3 patch changed
npm run build:app
npm test
node scripts/dev-server.mjs 3477
```

Restart the dev server after editing `api/`. Commit the generated files together with their source.

## A patch fails

Each patch must match an exact number of times. A failure means its target text changed. Find the
new text and update that patch. Don't loosen the check or edit the output.

## Restricted screens

A new paid screen needs a route entry in `api/_data/entitlements.json` and `requireFeature` on the
server. Hiding it in the UI is not protection.
