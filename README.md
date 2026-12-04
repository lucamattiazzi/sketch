# sketch (`sketch-input`)

Harness-agnostic visual & pen input for AI coding agents (**Claude Code**, **Antigravity / agy**, **Codex**, **pi**) across any terminal (**Ghostty**, **Rex**, **Orca**).

Invoke `/sketch` in your agent to open a local **Excalidraw** canvas with **live WebSocket sync**:
- **Click anywhere to type** (`T` or double-click)
- **Draw with mouse, iPad + Apple Pencil, or Boox E-Ink**:
  - Use Sidecar on iPad, *or* scan the in-app **QR code** (LAN / Tailscale) from Safari on iPad or Chrome/EinkBro on Boox (`/eink` high-contrast monochrome mode) for live multi-device sync
- **Paste screenshots** (`Cmd+V`) and annotate them directly
- Press **`Cmd+Enter`** to export `.png` + `.excalidraw` into `/tmp/harness-input/` and hand them straight back to the waiting agent

## Install

### 1. Install the `/sketch` Agent Skill

```bash
npx skills add lucamattiazzi/sketch
```

### 2. Install the CLI globally (recommended for instant startup)

```bash
npm install -g github:lucamattiazzi/sketch
```

*(If you skip step 2, the skill falls back to `npx --yes github:lucamattiazzi/sketch sketch` automatically.)*

## Usage

In any compatible harness (**Claude Code**, **agy**, **Codex**, **pi**):
- Type `/sketch` or ask *"let me sketch this"* / *"open the whiteboard"*.

Or run the CLI directly from your terminal:

```bash
# Open a fresh canvas
sketch-input sketch --title "Auth flow"

# Iterate on a previous sketch
sketch-input sketch --from /tmp/harness-input/sketch-2026-12-04T18-00-00-000Z.excalidraw
```

## Development

```bash
pnpm install
pnpm run typecheck
pnpm run build
pnpm test
```
