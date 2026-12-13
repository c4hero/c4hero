# Contributing to c4hero

Thanks for your interest in contributing. c4hero is a visual architecture
modeling tool focused on C4-style diagrams, local-first workflows, and
Structurizr-compatible DSL editing.

## Getting Started

### Prerequisites

- Node.js 22 or newer
- npm 10 or newer
- Git
- Playwright's Chromium browser for end-to-end tests

### Local Setup

```bash
git clone https://github.com/c4hero/c4hero.git
cd c4hero
npm install
npx playwright install chromium
npm run dev
```

The Vite dev server is configured for `http://localhost:3004` with
`strictPort: true`.

## Environment Variables

This project does not require any secrets for normal local development.

Optional variables are documented in `.env.example`:

- `VITE_HMR_TUNNEL`, for secure HMR when developing through a tunnel or reverse
  proxy that terminates TLS
- `VITE_LOG_ENDPOINT`, to send warn/error logs to an HTTPS endpoint; remember to
  add that origin to the deployment CSP `connect-src`
- `VITE_WHATS_NEW`, to enable the in-app "What's new" release-notes pill
  (disabled by default; self-hosted builds show nothing without it)
- `VITE_ALLOWED_HOSTS`, extra hostnames the dev server accepts
  (comma-separated), for tunnel or reverse-proxy domains
- `VITE_CLOUDFLARE_ANALYTICS_TOKEN`, `VITE_SENTRY_DSN` and
  `VITE_SENTRY_ENVIRONMENT`, for hosted-app analytics and error reporting; leave
  them unset for local and self-hosted builds

Keep local overrides out of git.

## Package Distribution

c4hero is not currently published as an npm package. The npm metadata exists for
local development, CI, and static app builds, and `package.json` stays marked
`private` to avoid accidental publishing.

## Tech Stack

- React 19
- TypeScript
- Vite 8
- Tailwind CSS v4
- Zustand
- React Router 7
- Vitest
- Playwright

## Project Structure

```text
src/
├── components/
│   ├── ai/
│   ├── canvas/
│   ├── code-pane/
│   ├── command-palette/
│   ├── dialogs/
│   ├── docs/
│   ├── impact/
│   ├── layout/
│   ├── search/
│   ├── settings/
│   ├── shared/
│   ├── views/
│   ├── welcome/
│   └── whatsnew/
├── hooks/
├── lib/
│   ├── ai/
│   ├── dsl/
│   └── observability/
├── store/
└── types/

e2e/                     # Playwright end-to-end coverage
docs/                    # Deployment, features and architecture references
scripts/                 # Build and CI helpers (for example the audit allowlist)
public/                  # Static assets
```

## Development Workflow

### Core Commands

```bash
npm run dev
npm run lint
npm run typecheck
npm test
npm run build
npm run test:coverage
npm run test:e2e
npm run test:e2e:preview
npm run test:conformance
npm run audit
npm run check
```

### What Each Command Does

- `npm run dev` starts the local app
- `npm run lint` runs ESLint across the repo
- `npm run typecheck` runs the TypeScript project build without emitting files
- `npm test` runs Vitest in non-watch mode
- `npm run build` runs the TypeScript build and Vite production build
- `npm run test:coverage` runs Vitest with v8 coverage (CI runs this instead of
  `npm test`)
- `npm run test:e2e` runs Playwright tests from `e2e/` against the dev server
- `npm run test:e2e:preview` runs the preview-only specs (`*.preview.spec.ts`)
  against `vite preview`, so run `npm run build` first
- `npm run test:conformance` checks serializer output against the real
  Structurizr CLI. It skips itself when the CLI isn't installed; CI installs it
  into `.structurizr-cli/` (Java required), and `STRUCTURIZR_CLI` points at an
  install elsewhere
- `npm run audit` runs `npm audit --json` through `scripts/audit-allowlist.mjs`,
  which fails on moderate-or-higher advisories except the justified entries in
  its allowlist
- `npm run check` runs the local release gate: lint, typecheck, unit tests, and build

CI (`.github/workflows/ci.yml`) runs on pushes to `main` and on every pull
request. Its jobs are `lint-and-typecheck`, `test`, `dsl-conformance`, `e2e`,
`build`, `security`, `secret-scan` and, on pull requests only,
`dependency-review`. CodeQL also runs on every pull request, through
GitHub's default code-scanning setup. Unit tests live next to the code as `*.test.ts(x)` under
`src/`; end-to-end specs live in `e2e/`.

If you are changing canvas interactions, file import/export flows, DSL parsing,
or onboarding behavior, please run the relevant tests and do a quick manual
browser check.

## Code Style Expectations

- Prefer small, focused changes.
- Keep TypeScript types explicit and avoid `any` unless there is a strong
  reason.
- Match the existing component and state-management patterns before introducing
  new abstractions.
- Avoid unrelated refactors in feature or bug-fix pull requests.
- Keep public-facing copy and docs aligned with the actual app behavior.

## Pull Requests

1. Fork the repo and create a branch from `main`.
2. Make your change in the smallest reasonable scope.
3. Run the relevant checks locally.
4. Write a clear commit message.
5. Open a pull request with context, screenshots, or repro steps when helpful.
6. If the change is a user-visible feature worth announcing in-app, update the
   what's-new entry in `src/lib/whatsNew.ts` in the same pull request: set a new
   `id` (date-slug), the release date, and short user-facing `items`. Skip this
   for fixes and chores — an unchanged entry shows nobody anything. The pill
   only appears on builds that opt in with `VITE_WHATS_NEW=1` (the hosted app
   does; local and self-hosted builds are off by default).

Commits and PR titles follow Conventional Commits, with the Linear ticket as
the scope when there is one. Merged PRs end up on `main` with the PR number
appended.

Good commit examples:

```text
feat: add keyboard shortcut hints to search
fix(TEA-355): opening or reloading a workspace writes nothing to disk
docs: clarify local development setup
chore: update test dependencies
```

## Reporting Bugs and Proposing Changes

When opening an issue or pull request, include:

- steps to reproduce
- expected behavior
- actual behavior
- browser and OS details when relevant
- screenshots or recordings for UI issues when helpful

## Community Expectations

Please follow the [Code of Conduct](CODE_OF_CONDUCT.md) in all project spaces.

## License

By contributing, you agree that your contributions will be licensed under the
[Apache License 2.0](LICENSE).
