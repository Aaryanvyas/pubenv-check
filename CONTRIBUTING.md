# Contributing to `pubenv-check`

Thank you for helping improve `pubenv-check`!

## Development Setup

Requirements: **Node.js 20+** and **npm**.

```bash
git clone https://github.com/Aaryanvyas/pubenv-check.git
cd pubenv-check
npm install
npm test
```

## Scripts

- `npm run typecheck` — TypeScript strict type-checking
- `npm run build` — Compile `src/` to `dist/`
- `npm test` — Build and run `node --test` suite

## Guidelines

- Keep **zero runtime dependencies** in `package.json` (`dependencies` stays empty).
- Every rule or parser change must include focused tests in `src/tests/`.
- Avoid false positives on comments, test strings, and valid non-secret client keys.
- Claim open issues by commenting before starting so contributors don't duplicate work.
