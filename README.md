# Today

A tiny iOS-style to-do list for the day, built as a web app.

- **Tap** a task to mark it done (or undone, on any day).
- **Swipe** left/right to move between days.
- **Long-press** a task to edit, move or delete it.
- **Analytics** (top left) charts the share of tasks done each day.
- **Settings** (top right): text size, appearance, accent color, export/import.

Data is saved on the device first, so the app is instant and works offline. Sign in
under **Settings → Sync** (email + one-time code) to sync across devices through Supabase.
Add it to your Home Screen from Safari's Share menu for a full-screen app.

Keyboard: ← / → change day, `T` jumps to today, `N` adds a task.

## Hosting

Plain static files — no build step. Enable GitHub Pages under
**Settings → Pages → Deploy from a branch**, and pick the branch and `/ (root)`.

## Database (Supabase)

The app uses its own `fortoday` schema inside the `habits` Supabase project, so it never
touches the habits app's tables. Rows are private to the signed-in user (row level security),
and the most recent edit wins when two devices change the same task.

- **Schema changes:** add a new numbered file to `supabase/migrations/` and push to `main`.
  The *Database migrations* workflow applies it (`scripts/migrate.mjs`, tracked in
  `fortoday.migrations`). Requires the repository secret `SUPABASE_ACCESS_TOKEN`.
- **Keep-alive:** the *Keep Supabase awake* workflow writes a heartbeat every 2 days so the
  free project never pauses. It only uses the public key.
