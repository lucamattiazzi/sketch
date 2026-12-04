# sketch (`sketch-input`)

Harness-agnostic visual & pen input for AI coding agents (**Claude Code**, **Antigravity / agy**, **Codex**, **pi**) across any terminal (**Ghostty**, **Rex**, **Orca**).

Opens a standalone chromeless **Excalidraw** window (`--app` mode) with **live WebSocket sync** across Mac, **iPad + Apple Pencil**, and **Boox E-Ink** (`/eink` monochrome mode).

## Two Skills Included

| Skill | Mode | Best for |
| :--- | :--- | :--- |
| **`/sketch`** | One-shot blocking | Quickly sketching an idea, annotating a pasted screenshot (`Cmd+V`), and hitting `Cmd+Enter` to hand PNG + `.excalidraw` to the agent. |
| **`/sketch-coop`** | Persistent live co-editing | Keeping the whiteboard open throughout the whole conversation while **both you and the agent** read, draw, and edit on the same canvas in real time. |

## Install

### 1. Install the Agent Skills (`/sketch` + `/sketch-coop`)

```bash
npx skills add lucamattiazzi/sketch
```

### 2. Install the CLI globally (recommended for instant startup)

```bash
npm install -g github:lucamattiazzi/sketch
```

*(If you skip step 2, both skills fall back to `npx --yes github:lucamattiazzi/sketch` automatically.)*

## Features

- **Standalone app window**: opens via Chrome/Brave/Edge `--app` mode (no address bar or tabs), falling back to your default browser.
- **Click anywhere to type**: press `T` (or double-click anywhere) to write; press `P` or use your stylus to draw.
- **Live iPad & Boox sync**: click **iPad / Tablet QR** in the top bar to scan the local LAN/Tailscale URL — strokes, pasted screenshots, and notes sync live in both directions.
- **E-Ink mode**: open `/eink` (or toggle **E-Ink**) for pure black-and-white high contrast with zero animations.
- **Agent Co-op DSL**: in `/sketch-coop`, the agent calls `sketch-input read` (live PNG + structured element IDs) and `sketch-input mutate` (`addBox`, `addArrow`, `addText`, `update`, `remove`) to draw live alongside you.

## CLI Reference

```bash
# One-shot blocking sketch
sketch-input sketch --title "Auth flow"
sketch-input sketch --from /tmp/harness-input/sketch-....excalidraw

# Persistent co-op session
sketch-input open --title "Architecture"
sketch-input read
sketch-input mutate --ops '[{"op":"addBox","id":"api","label":"API","x":120,"y":120}]'
sketch-input close
```

## Development

```bash
pnpm install
pnpm run typecheck
pnpm run build
pnpm test
```
