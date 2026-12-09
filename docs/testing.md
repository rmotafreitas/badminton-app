# Testing

Five tiers, cheapest first. `make check` runs the first two plus the web tests and is what every change must pass;
CI (`.github/workflows/ci.yml`) also runs the build, integration and end-to-end tiers.

| Tier | Where | Runs against | Command | Time |
|---|---|---|---|---|
| **Unit** | `tests/unit/` (domain rules, use cases), `apps/web/src/**/*.test.ts` (client logic, rally engine) | in-memory fakes (`@bb/testing`), no I/O | `bun run test` | ~2 s |
| **System** | `tests/system/` | the whole API in-process (`buildApp` + real use cases + fakes), through the typed Eden client | `bun run test` | ~1 s |
| **Integration** | `tests/integration/*.integration.test.ts` | real MongoDB (a fresh database per file), SeaweedFS (S3), sharp, and the production wiring behind HTTP | `bun run test:integration` (needs `make up`) | ~10 s |
| **Build** | `scripts/check-web-build.mjs`, `scripts/smoke-bundle.mjs` | the production web build (files present, first load under 300 kB gzip, the service worker's list of stored files complete and under 900 kB with no on-demand code in it) and the Vercel API bundle loaded **on Node** against a scratch database `bb_smoke` | `bun run smoke:web`, `bun run smoke:api` (needs `make up`) | ~10 s |
| **End-to-end** | `e2e/specs/` (Playwright) | the real stack in a browser: API on :3100 with database `bb_e2e`, web on https://localhost:5180, Mailpit for emails. The `pwa` project (`pwa.spec.ts`) runs the **production build** on http://localhost:5181 with its own API on :3101, because the service worker only exists in a build | `bun run test:e2e` (needs `make up`) | ~1.5 min |
| **E2E: Rally CV** | `e2e/specs/rally.spec.ts` | real footage through the real ONNX models on-device, export to MP4, upload to S3 | `bun run test:e2e:rally` | minutes |

## What each tier is for

- **Unit:** business rules and authorization (who may see/change a game, a club, a session; ratings; input rules;
  rate limits; sign-in edge cases). Fakes are plain objects, so a rule is tested without a database.
- **System:** the HTTP contract: status codes, error bodies, cookies, CSRF, `no-store`, security headers, and a sweep
  that calls **every registered route** anonymously and expects 401 (or a 422 schema rejection) — a new route can't ship
  unauthenticated by accident.
- **Integration:** what fakes can't prove: unique indexes, compare-and-set updates under concurrency (sign-in codes,
  analysis lock, rate limiter), `$transaction`, Prisma field mapping, presigned S3 URLs actually working, sharp output.
- **Build:** what the other tiers can't see because they run the source under Bun: a dependency missing from the
  bundle, a Bun-only API reached on Vercel's Node runtime, a bundle over the function size limit. The smoke test signs
  in, saves a game twice (one game, one rating change), is refused a bad score, serves a photo and signs out.
- **End-to-end:** user journeys — sign-in (password and a real emailed code), register/edit/delete games with ratings
  following, training log, profile photo and its immutable caching, contact-detail privacy, clubs admin, dark mode and
  Portuguese, offline banner, the phone layout (action sheet, tap-only score entry, live score keeping, the install
  guide), game filters and the standings, the installed app with no network (a cold start on any screen, a game
  saved offline that survives a restart and is sent later, a server that takes 8 s to answer while a game is saved
  and a clubmate's profile is opened, a duplicate result that waits for the person's answer, a screen that isn't
  stored opening by itself when the network returns, recovery from a deploy that removed a screen's code), and
  Rally Analysis on real video.

## Rally Analysis E2E: what to expect

Without a GPU (CI, headless Chromium) the models run on single-threaded WASM: an 8-second clip takes ~20 minutes, the
30-second sample over 40. `global-setup` cuts the 8 s fixture with ffmpeg; it proves the whole pipeline (court check,
player tracking, the overlay, cloud upload, export to MP4) but holds no complete rally. On a GPU machine run the full
clip with the rally and shot checks:

```bash
RALLY_VIDEO=apps/web/public/lab/sample.mp4 RALLY_EXPECT_SHOTS=1 bun run test:e2e:rally
```

Don't edit `apps/web` while it runs: Vite's hot reload restarts the page mid-analysis.

## Conventions

- A bug fix comes with the test that would have caught it.
- Security-sensitive behaviour needs a negative test (another club, another user, no session, wrong role).
- E2E specs create what they need (no reliance on another spec having run); `global-setup` resets `bb_e2e` each run.
- E2E specs save screenshots of the key screens to `e2e/screenshots/` (CI uploads them with the HTML report).
