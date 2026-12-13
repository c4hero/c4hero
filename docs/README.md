# c4hero docs

Architecture references and release-supporting documentation. Most users won't
need any of this — the [top-level README](../README.md) is the entry point.

## What's here

- **[`FEATURES.md`](FEATURES.md)** — the detailed feature reference; the README
  is the pitch, this is the full menu.
- **[`DEPLOYMENT.md`](DEPLOYMENT.md)** — how the hosted app is deployed to
  Vercel from `main`, and how to self-host the static `dist/` build.
- **[`layout-persistence.md`](layout-persistence.md)** — the rules for the
  `.c4hero.json` sidecar: how saved layout is matched to views, retained when
  content is temporarily absent, and cleaned up. Read it before touching save,
  reload or view-key code.
- **`c4hero-state-lifecycle.html`** — interactive walk-through of the workspace
  state model: how data moves between disk, store, view, and React Flow.
  Open it locally in a browser.
- **[`screenshots/`](screenshots/README.md)** — images used by the README.

For how the code is organised, see [`../ARCHITECTURE.md`](../ARCHITECTURE.md);
for contributing, [`../CONTRIBUTING.md`](../CONTRIBUTING.md).

These files are not canonical user documentation — code and the changelog are
the source of truth.

## User-facing documentation

User docs live in the [README](../README.md) and inline help inside the app
itself (command palette, tooltips, the canvas guide). For a deeper dive into
the C4 model, see [c4model.com](https://c4model.com).
