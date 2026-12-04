---
name: sketch
description: Open a local Excalidraw whiteboard with live WebSocket sync (Mac + iPad Apple Pencil / Boox E-Ink) so the user can draw, click anywhere to type, or annotate screenshots, then read the submitted PNG and .excalidraw scene back into the conversation. Use when the user invokes /sketch or asks to draw, sketch, whiteboard, or explain something visually.
---

# Sketch Input (`/sketch`)

Use this skill whenever the user invokes `/sketch` or wants to draw a diagram, wireframe, annotation, or handwritten note instead of explaining it purely in text.

## How to Run

1. Launch the blocking CLI command so the browser canvas opens on the user's machine (and exposes a live LAN/Tailscale URL + QR code for iPad/Boox):

```bash
sketch-input sketch
```

   If `sketch-input` is not installed globally in `PATH`, run the zero-install fallback instead:

```bash
npx --yes github:lucamattiazzi/sketch sketch
```

   Optional flags:
   - `--title "<short topic>"` when the sketch has a clear subject.
   - `--from "<path/to/previous.excalidraw>"` when the user wants to edit or build on a previous sketch.

2. **Wait for the user to finish.** The command stays running until the user clicks **Send to Agent (`Cmd+Enter`)** or **Cancel** in the browser. Do not kill the command early.
   - If your harness runs commands inside a sandbox that blocks binding a local HTTP server or opening the browser, run the command with sandbox bypass / elevated execution enabled.

3. When the command exits with code `0`, parse its JSON output on `stdout`:
   ```json
   {
     "status": "submitted",
     "pngPath": "/tmp/harness-input/sketch-....png",
     "excalidrawPath": "/tmp/harness-input/sketch-....excalidraw",
     "note": "optional text note",
     "textLabels": ["exact text labels from the canvas"]
   }
   ```

4. **Immediately inspect the sketch:**
   - Read `pngPath` using your file/image reading tool so you can visually see the drawing, layout, arrows, and annotations.
   - Use `textLabels` (and read `excalidrawPath` if you need exact element coordinates or connections) to avoid any OCR ambiguity.
   - Combine the visual sketch with `note` (if non-empty) and respond directly to the user's request.

5. If the command exits non-zero (`status: "cancelled"`), briefly acknowledge that the sketch was cancelled and ask how the user wants to proceed.
