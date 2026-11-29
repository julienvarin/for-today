# Today

A tiny iOS-style to-do list for the day, built as a web app.

- **Tap** a task to mark it done (or undone, on any day).
- **Swipe** left/right to move between days.
- **Long-press** a task to edit, move or delete it.
- **Analytics** (top left) charts the share of tasks done each day.
- **Settings** (top right): text size, appearance, accent color, export/import.

Data stays on your device (localStorage). Add it to your Home Screen from Safari's
Share menu for a full-screen, offline app.

Keyboard: ← / → change day, `T` jumps to today, `N` adds a task.

## Hosting

Plain static files — no build step. Enable GitHub Pages under
**Settings → Pages → Deploy from a branch**, and pick the branch and `/ (root)`.
