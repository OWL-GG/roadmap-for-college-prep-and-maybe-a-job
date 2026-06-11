# Architecture

## Current implementation

The app is a modular static PWA. It avoids framework lock-in while keeping the boundaries close to a future Next.js migration.

- Data is fetched from JSON files instead of being embedded in JavaScript.
- Domain tracks are loaded from modular JSON files under `data/tracks/`.
- Resource trust metadata and research concept links live in `data/resources.json`.
- Phase learning notes are markdown files and user edits autosave into the storage adapter.
- Track files are validated with a lightweight schema guard before rendering.
- UI state is managed by a small store in `src/app/state.js`.
- Persistence is isolated in `src/app/storage.js`, which includes a local adapter and a queued remote-sync placeholder.
- Analytics are pure calculations in `src/app/analytics.js`.
- Search is fuzzy and filter-aware in `src/app/search.js`.

## Future cloud sync

Replace `RemoteSyncAdapter` in `src/app/storage.js` with a Supabase or Firebase implementation. The UI should not call those SDKs directly.

Suggested remote tables or collections:

- `profiles`
- `phase_progress`
- `notes`
- `tasks`
- `projects`
- `sessions`
- `debug_logs`
- `resource_ratings`

## Error handling

Rendering is wrapped so a failed section does not erase saved data. Persistent data is merged through a schema-aware fallback before use.
