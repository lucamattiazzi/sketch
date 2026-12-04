---
name: sketch-coop
description: Open a persistent, shared Excalidraw whiteboard that stays open throughout the conversation so both the user (Mac + iPad Apple Pencil / Boox E-Ink) and the agent can draw, annotate, and edit together in real time. Use when the user invokes /sketch-coop or wants to collaborate live on a diagram or whiteboard over multiple turns.
---

# Collaborative Sketch Session (`/sketch-coop`)

Use this skill when the user invokes `/sketch-coop` or wants a persistent whiteboard where you and the user work together across multiple turns.

*(Use `sketch-input` if installed in `PATH`, or `npx --yes github:lucamattiazzi/sketch` as fallback. If your harness runs inside a sandbox that blocks local ports or opening windows, run these commands with sandbox bypass enabled.)*

## Workflow

### 1. Open (or reuse) the persistent whiteboard

```bash
sketch-input open --title "<short topic>"
```

This starts a background daemon and opens a standalone app window on the user's machine (with live LAN/Tailscale QR sync for iPad/Boox). It returns immediately so the conversation continues while the whiteboard stays open.

### 2. Read what the user drew

Whenever the user asks you to look at the board, review their changes, or build on their sketch:

```bash
sketch-input read
```

This returns JSON with:
- `pngPath`: a live PNG snapshot of the canvas — **immediately read it with your image/file reading tool** to see freehand drawings, annotations, arrows, and layout.
- `summary`: structured IDs, labels, and coordinates (`boxes`, `texts`, `arrows`, `freedrawCount`) you can reference when editing.
- `note`: optional note from the bottom bar.

### 3. Draw or edit live on the shared whiteboard

You can add boxes, arrows, text, or modify/remove elements in real time — they appear immediately on the user's Mac and iPad:

```bash
sketch-input mutate --ops '[
  {"op": "addBox", "id": "client", "label": "Client", "x": 100, "y": 120},
  {"op": "addBox", "id": "api", "label": "API Gateway", "x": 380, "y": 120, "backgroundColor": "#e7f5ff"},
  {"op": "addArrow", "fromId": "client", "toId": "api", "label": "HTTPS"}
]'
```

Supported operations:
- `addBox`: `{ op: "addBox", id?, label?, x, y, width?, height?, shape?: "rectangle"|"ellipse"|"diamond", strokeColor?, backgroundColor? }`
- `addText`: `{ op: "addText", id?, text, x, y, fontSize?, strokeColor? }`
- `addArrow`: `{ op: "addArrow", id?, fromId?, toId?, x1?, y1?, x2?, y2?, label?, strokeColor? }` (binds cleanly to box edges when `fromId`/`toId` are given)
- `update`: `{ op: "update", id, label?, text?, x?, y?, strokeColor?, backgroundColor? }`
- `remove`: `{ op: "remove", id }`
- `clear`: `{ op: "clear" }`

Tips for clean collaborative diagrams:
- Always call `sketch-input read` before mutating an existing board so you place new elements cleanly next to the user's existing boxes/strokes without overlapping.
- Use meaningful `id`s (e.g. `"auth"`, `"db"`) so you can connect them with `addArrow` and update them in later turns.
- Use subtle highlight colors (`"#fff3bf"` yellow, `"#d3f9d8"` green, `"#ffe3e3"` red, `"#e7f5ff"` blue) to distinguish your additions or callouts from the user's strokes.

### 4. Close the session when done

```bash
sketch-input close
```
