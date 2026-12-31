<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Versioning & Release Notes

- Whenever shipping user-facing changes or fixes, bump the version in `package.json` and add a matching top entry in `public/changelog.json` (newest version first, date in `YYYY-MM-DD`, Persian `changes` array).
- `src/lib/version.test.ts` enforces that `package.json` and `public/changelog.json` stay in sync and sorted descending.
