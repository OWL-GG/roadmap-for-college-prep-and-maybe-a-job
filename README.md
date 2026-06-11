# Technical Mastery OS

A calm static PWA for independent mastery tracks. Roadmap content lives in JSON, every phase has markdown notes or generated notes, and user progress is handled through a sync-safe storage layer.

The app supports long-term operating-system tracks for Full Stack Development, AI / ML Engineering, Cybersecurity, and Fitness Consistency while keeping the interface minimalist, dark, structured, and low-noise.

## Run locally

```bash
python -m http.server 4173
```

Then open `http://localhost:4173`.

## Structure

- `data/` - roadmap, systems, graph, resources, snippets, achievements, and changelog JSON.
- `data/tracks/` - AI/ML, cybersecurity, and fitness track modules.
- `notes/phases/` - markdown notes for each roadmap phase.
- `src/app/` - storage, state, search, schema validation, markdown, and analytics modules.
- `src/components/` - reusable UI helpers.
- `service-worker.js` and `manifest.webmanifest` - PWA/offline support.
- `tests/` - smoke checks for data integrity and required app files.
- `docs/long-term-technical-os.md` - architecture, graph, migration, accessibility and performance plan.

## Backup

Use Settings -> Export backup to download progress, notes, tasks, projects, sessions, and preferences as JSON. Import restores the same schema.
