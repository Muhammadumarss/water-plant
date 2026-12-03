# Implementation status

Updated 16 Nov 2026. Scope covered: milestones 1 and 2 (partial) and the front half of milestone 3, in staff web only.

## What exists and was verified

| Item | Evidence |
|---|---|
| pnpm workspace, strict TS base config, lockfile, pinned versions | `pnpm install` succeeds |
| `@wp/domain`: decimal money previews, command state machine (Draft, Submitting, Confirmed, Rejected, Unknown) | 9 vitest tests pass, `tsc` clean |
| `@wp/api-client`: backend error envelope, `OutcomeUnknownError`, transport with CSRF, Idempotency-Key and Retry-After | 6 vitest tests pass, `tsc` clean |
| `@wp/staff-app`: shared `SaleScreen` and four-balance panel, host-injected services | 5 vitest tests pass, `tsc` clean |
| `apps/staff-web`: Vite host with sign-in, shift open and sale screen, same-origin proxy | `tsc` clean, `vite build` succeeds |
| Import boundary check | `node scripts/check-boundaries.mjs` passes |

Behavior covered by the `SaleScreen` tests: the four balances render separately, with bottles as a count. The reference sale previews change PKR 200. A double click sends one command. A timeout moves to an unknown state, locks the form, and replays the identical operation ID and payload. A known rejection keeps the inputs and a new submit gets a new operation ID.

## What is NOT done

- **Desktop (`apps/desktop`)**: not started. There is no Electron main, preload, SQLite, printing or packaging.
- **Customer website (`apps/customer-web`)**: not started.
- **Packages not created**: `web-ui`, `design-tokens`, `platform`, `i18n`, `test-utils`. Screens use plain HTML and inline styles. There is no Tailwind, Radix or design system yet.
- **Localization**: no English/Urdu resources or RTL work. Strings are hard-coded English.
- **Generated API types**: not produced (gap G-01). `api-client/src/types.ts` is interim and hand-written.
- **Not run against a live backend.** The sale flow was tested against mocks only. The reference fixture result in the tests is hand-built, so atomicity and idempotency are unproven from this side.
- **Not done**: Playwright, accessibility scans, CI workflow, ESLint, MSW demo mode, role-aware navigation (only a `sale.counter` check), collections, cash-shift close, receipts and printing, and all later modules.
- `pnpm-lock.yaml` was generated here but was not reviewed. pnpm's supply-chain check passed.

## Commands

```
pnpm install
pnpm --filter @wp/domain test
pnpm --filter @wp/api-client test
pnpm --filter @wp/staff-app test
pnpm --filter @wp/staff-web build
node scripts/check-boundaries.mjs
```

Note: `pnpm test` through the workspace runner hung in this environment. Running each package's `vitest run` directly with `CI=true` works.

## Next concrete milestone

1. Start the backend (`docker compose up -d postgres redis`, then `uv run python manage.py migrate` and `seed_demo`) and export `openapi.json`. Replace the interim types and run the sale against the seeded owner/cashier.
2. Resolve gaps G-04 and G-05, which block a real counter sale from the UI.
3. Scaffold `apps/desktop` with the Electron and native SQLite packaging spike.
