# Next.js, TypeScript, Tailwind, Zustand, Supabase/Firebase Migration Path

This static app is structured so it can move cleanly into a production Next.js app.

## Recommended target folders

```text
app/
  layout.tsx
  page.tsx
  roadmap/page.tsx
  planner/page.tsx
  projects/page.tsx
  analytics/page.tsx
components/
  ui/
  roadmap/
  planner/
  projects/
lib/
  analytics.ts
  search.ts
  storage/
  sync/
data/
content/
  notes/
stores/
  roadmap-store.ts
```

## Mapping from this app

- `data/*.json` -> `data/*.json` or database seed files.
- `notes/phases/*.md` -> MDX/content collection.
- `src/app/state.js` -> Zustand store or React Context reducer.
- `src/app/storage.js` -> repository/service layer with local fallback and Supabase/Firebase adapter.
- `src/styles.css` -> Tailwind tokens plus a small global CSS file.
- `service-worker.js` -> `next-pwa` or a custom service worker route.

## Migration order

1. Convert data models to TypeScript types.
2. Move pure modules first: analytics, search, markdown.
3. Build shared UI components.
4. Move each route independently.
5. Add Supabase or Firebase auth/sync after local behavior is stable.
