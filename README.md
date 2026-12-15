# pubenv-check

[![CI](https://github.com/Aaryanvyas/pubenv-check/actions/workflows/ci.yml/badge.svg)](https://github.com/Aaryanvyas/pubenv-check/actions/workflows/ci.yml)
![Zero Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)
![License: MIT](https://img.shields.io/badge/license-MIT-blue)

**Zero-dependency CLI to catch client-exposed `.env` secrets, `.env.example` drift, `'use client'` private env leaks, and generate typed `env.d.ts` declarations.**

Built for Next.js, Vite, React, Expo, Nuxt, and MERN/Node.js projects. Runs in milliseconds with **0 runtime npm dependencies**.

**[Try the Live Browser Playground & Docs →](https://aaryanvyas.github.io/pubenv-check/)**

---

## GitHub Action (CI Drop-In)

Add `pubenv-check` to `.github/workflows/env-check.yml` to block leaked secrets and `.env.example` drift directly on Pull Requests:

```yaml
name: Env Check
on: [push, pull_request]

jobs:
  pubenv:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: Aaryanvyas/pubenv-check@v1
        with:
          strict: "true"
```

---

## Why `pubenv-check`?

Modern bundlers inline any variable starting with `NEXT_PUBLIC_`, `VITE_`, `REACT_APP_`, `EXPO_PUBLIC_`, or `PUBLIC_` straight into browser JavaScript bundles. One wrong variable name (`NEXT_PUBLIC_STRIPE_SECRET_KEY`) or reading `process.env.DATABASE_URL` inside a `'use client'` component can leak credentials or silently evaluate to `undefined` in production.

`pubenv-check` catches these bugs locally and in CI:

| Rule | Severity | What it catches |
|---|---|---|
| `CLIENT_SECRET_LEAK` | Error | Public prefixes (`NEXT_PUBLIC_`, `VITE_`, etc.) with secret names (`_SECRET`, `_PRIVATE`, `DATABASE_URL`, `JWT_SECRET`, etc.) |
| `CLIENT_SECRET_VALUE` | Error | Public-prefixed keys containing real secret formats (`sk_live_`, `sk-proj-`, `ghp_`, `AKIA`, DB URIs with credentials, PEM keys) |
| `CLIENT_FILE_PRIVATE_ENV` | Error | `'use client'` components reading non-public `process.env.*` variables |
| `MISSING_IN_ENV` | Warning (`--strict` error) | Keys in `.env.example` missing from `.env` / `.env.local` |
| `EMPTY_REQUIRED_VALUE` | Warning (`--strict` error) | Non-optional keys left blank (`KEY=`) in `.env` / `.env.local` while `.env.example` has a non-empty placeholder |
| `UNDOCUMENTED_IN_EXAMPLE` | Warning (`--strict` error) | Keys in `.env` missing from `.env.example` |
| `DUPLICATE_KEY` | Warning (`--strict` error) | Duplicate key definitions in the same `.env*` file |
| `UNDECLARED_ENV_REF` | Warning (`--strict` error) | Source code reading `process.env.*` or `import.meta.env.*` not documented in `.env.example` |

---

## Quick Start

Run directly in any project:

```bash
npx pubenv-check check
```

Or install as a dev dependency:

```bash
npm install -D pubenv-check
npx pubenv check --strict
```

### Generate TypeScript types (`env.d.ts`)

Infer `NodeJS.ProcessEnv` (and `ImportMetaEnv` when `VITE_*` vars exist or `--vite` is passed) from `.env.example`:

```bash
npx pubenv-check types --out src/env.d.ts
```

### Initialize config + GitHub Action

```bash
npx pubenv-check init --with-workflow
```

### Example Output

```text
pubenv-check (2 env file(s), 4 source file(s))

ERROR CLIENT_SECRET_LEAK .env:3
      Public-prefixed variable 'NEXT_PUBLIC_STRIPE_SECRET_KEY' appears to hold a secret or private credential.
      Hint: Remove the public prefix so bundlers do not inline this value into client-side JavaScript.
ERROR CLIENT_FILE_PRIVATE_ENV src/app/ClientBanner.tsx:4
      Client module reads non-public 'process.env.DATABASE_URL'.
      Hint: Move this access to a Server Component, API route, or server utility, or use a public prefix if intentionally public.
WARN  UNDOCUMENTED_IN_EXAMPLE .env:3
      Key 'NEXT_PUBLIC_STRIPE_SECRET_KEY' in .env is not documented in .env.example.
      Hint: Document 'NEXT_PUBLIC_STRIPE_SECRET_KEY=' (without secret values) in .env.example.

Summary: 2 error(s), 1 warning(s)
```

---

## CLI Options

```text
Usage:
  pubenv-check [check] [options]
  pubenv-check types [--dir <path>] [--out src/env.d.ts] [--vite]
  pubenv-check init [--dir <path>] [--with-workflow]

Options:
  --dir <path>            Target project directory (default: cwd)
  --format <fmt>          Output format: pretty | json | github
  --strict                Exit non-zero on warnings as well as errors
  --require-env           Fail if .env.example exists without .env / .env.local
  --out <file>            Output path for generated .d.ts (default: src/env.d.ts)
  --vite                  Include ImportMetaEnv interface in generated types
  --with-workflow         Generate .github/workflows/pubenv-check.yml on init
```

### Suppressing False Positives

1. **Inline comment** on the same line or the line right above:
   ```env
   NEXT_PUBLIC_DEMO_TOKEN=public-sandbox # pubenv-ignore
   ```
2. **Optional template variable** (commented out in `.env.example`):
   ```env
   # OPTIONAL_SENTRY_DSN=
   ```
3. **Config file (`.pubenvrc.json`)**:
   ```json
   {
     "publicPrefixes": ["NEXT_PUBLIC_", "VITE_"],
     "ignoreKeys": ["NEXT_PUBLIC_PUBLISHABLE_TOKEN"],
     "ignoreRules": ["UNDOCUMENTED_IN_EXAMPLE"]
   }
   ```

---

## Programmatic API

```ts
import { runCheck, formatReport } from "pubenv-check";

const report = runCheck({ rootDir: process.cwd(), strict: true });
console.log(formatReport(report, "pretty"));
```

---

## Contributing & Support

Contributions, bug reports, and feature ideas are welcome! See [CONTRIBUTING.md](CONTRIBUTING.md) and open `good first issue` tickets to get started.

If `pubenv-check` saved your team from shipping an accidental secret leak, consider starring the repository or supporting development via [GitHub Sponsors](https://github.com/sponsors/Aaryanvyas).

## License

[MIT](LICENSE)
