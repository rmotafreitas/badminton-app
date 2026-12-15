# Architecture: how Badminton Buddy is built, and how to add things

This mirrors the ASMR startup's architecture (`the-asmr-app`: ADR-0006 typed client, ADR-0007 application architecture,
ADR-0008 caching), adapted to MongoDB and Vercel. `tests/architecture.test.ts` enforces the import rules: if it fails,
fix the import; don't add an exception.

## The map

```
apps/
  api/             Elysia HTTP API under /api (composition roots: src/main.ts local, src/vercel.ts serverless)
                   src/http/ (auth macro, CSRF, errors, cookies, request context), src/modules/<context>/routes.ts
  web/             React + Vite PWA: TanStack Router (file routes) + TanStack Query, shadcn/ui
packages/
  domain/          entities, policies, ratings, DomainError subclasses        (no third-party code)
  application/     use cases (class + execute) and ports, per context         (imports domain only)
  infrastructure/  adapters: Prisma/MongoDB repositories, S3, SMTP, Twilio, Google, sharp, rate limiter
  bootstrap/       createInfrastructure(config) + create<Context>Module(infra): the only wiring
  contracts/       zod schemas of every request/response, shared with the web app
  config/          validated environment (the only reader of process.env)
  testing/         in-memory fakes of every port (no database needed for tests)
scripts/           seed, demo seed, rating replay, image backfill
tests/             architecture rules + system tests (the whole API in-process over fakes)
```

Contexts: `identity · clubs · games · profiles · training · rally · media`.

**Dependency rules:** `domain ← application ← infrastructure ← bootstrap ← apps/api`. The web app may import only
`@bb/contracts`, plus the API's **type** (`import type { App } from "@bb/api"`) for the Eden client. No `../` imports:
`./x` for the same folder, `@/x` for the rest of the package, `@bb/<pkg>` across packages. In the web app a feature
reaches another feature only through its `index.ts`, and `shared/` imports no feature.

## Server

- **Routes never touch Prisma or S3.** A route validates with the contracts, calls **one** use case with plain inputs
  (never Elysia's context) and maps the result through `modules/presenters.ts` (dates → ISO, images → URLs).
- **Authentication** is the `auth`/`optionalAuth` macro (`http/auth.ts`): an opaque session token in the
  `__Host-bb_session` HttpOnly cookie; only its SHA-256 is stored (`AuthSession`). Sessions last 30 days and slide when
  used. Roles and club are read fresh on every request, so a role change applies at once.
  There are deliberately **no access/refresh tokens**: refresh tokens exist to make short-lived stateless JWTs
  revocable, and a server-side session already is (sign-out, deactivation and expiry act on the next request). The
  cookie is `HttpOnly; Secure; SameSite=Lax` and `__Host-` scoped, so script can't read it and no subdomain can set it.
  The home-screen app signs in with codes (an emailed link would open the browser, which on iOS has other cookies).
- **Passwords** (`identity/passwords.ts`, rules in `domain/identity/password.ts`). Production signs in with phone +
  password only, and nobody types someone else's password: an admin creates a **set-password link** and passes it on
  (Copy, or the phone's share sheet: WhatsApp, SMS). Nothing is emailed or texted by the app.
  - Who: system admins for anyone, club admins for members of their own club (other club admins too), never oneself
    (`canManageAccount`). Coaches can't. The account needs a phone number (it's what they sign in with) and must be
    active.
  - The link is `APP_URL/set-password#token=…`: 256 random bits after `#`, so the token never reaches a server log or a
    `Referer`; the page reads it once and wipes it from the address bar. Only its SHA-256 is stored (`PasswordLink`). It
    works once (compare-and-set on `usedAt`), for 24 hours, and a new link cancels the older ones. `setup` (no password
    yet: an invite) or `reset` only changes the wording.
  - Adding someone new (members page, or Data) opens their link at once: a new account can't sign in without it. The
    Data view "No password" lists who still needs one.
  - Using it checks the password policy first (a refused password doesn't use the link up), sets the password, ends
    every other session, cancels other links and signs the person in.
  - **Policy** (only when a password is set; existing ones keep working): 8–64 characters, at most 72 bytes (bcrypt
    reads no further), no control characters, not the person's name, email or phone, not a common password.
  - **Throttle** (`limitedAttempt`, AEFA's numbers, each per 15 minutes): 10 failed sign-ins per account, 5 per account
    from one address, 30 from one address across accounts; bad or guessed links 30 per address. Successes are refunded.
    The address is `x-real-ip` / `x-forwarded-for` as Vercel or nginx set them (`http/client-ip.ts`).
  - **The account page** (`/account`, "Password and devices"): change the password (the current one first; the other
    devices sign out), see every signed-in device (from its user agent; "last used" is written at most hourly), and sign
    one or all others out. Admins can sign a member out everywhere (same rule as links).
  - **Deactivating** an account ends its sessions and cancels its links (`SignInRevoker`), so turning it back on revives
    nothing. The daily cron deletes expired links.
- **Authorization** lives in use cases and domain policies (`canViewClub`, `canManageClub`, `canViewGame`,
  `registerGameProblem`, `rallyAccess`, `canSeeContactDetails`). Not in routes: a route guard is not a data boundary.
  Things a caller may not know exist answer **404**, not 403.
- **Errors** map to HTTP in one place (`http/errors.ts`): `Unauthenticated` 401, `Forbidden` 403, `NotFound` 404,
  `Conflict` 409, `QuotaExceeded` 413, `BusinessRuleViolation`/invalid input 422, `RateLimited` 429, anything else 500
  with a request id and no internals. Every error body is `ErrorResponseSchema`. The `code` is the contract: the web
  app translates by code (`shared/i18n/errors.ts`), so a new code needs a Portuguese line there; `details` carries the
  ids a screen needs to act on (the twin's `gameId` on `duplicate_game`).
- **Saving a game:** the client picks the game's id (`newObjectId()`), so a retried save answers with the game already
  stored instead of a second one. A different person reusing an id gets 409 `game_id_taken`. The same result
  registered again in the club within 15 minutes is 409 `duplicate_game` unless the caller sends `confirmDuplicate`.
  Score rules live in the domain (`scoreProblem`: at most 30, win by 2 below 30, no tied set) and answer 422
  `score_*`; the form's own checks are only for speed. "Within 15 minutes" is by when it was registered *or* by when
  it was played (`GameRepository.listNear`): two phones that kept the same game while offline send it hours later,
  and the second one is still recognised.
- **Ratings** (`packages/domain/src/games/rating.ts`) are a team Elo on result *and* points, replayed per club and
  never stored per game: `GET /games/:id/ratings` and the rating history replay to answer "what did this game
  change". The rules, all in `rateGame`:
  - Everyone starts at 1000 (`DEFAULT_RATING`); singles and doubles are separate. A side plays at the average of
    its players and is expected to do as well as the gap says (the usual Elo curve, scale 400).
  - How a side did is half the result (win 1, draw ½, loss 0) and half its share of all the points played
    (`performance`): 21–19 is 0.76, 21–5 is 0.90. Sets count together, whatever each was played to.
  - Every player moves by `32 × (did − expected)`, doubled in their first 10 games of that type
    (`NEW_PLAYER_GAMES`, counted by the replay), so a newcomer finds their level quickly.
  - A side that lost can gain: an underdog who takes more points than expected off a much stronger side. A side
    that won never loses rating; this is the one place where points are created, a few per mismatched game.
  - No rating is below `MIN_RATING` (100), which is a guard: someone who always loses settles a few hundred points
    under the people they lose to and stops falling, far from it.
  Every save, edit and delete replays the club (`RatingService.replayClub`): one path, and what a game is worth
  depends on the games before it. Reading a club's standings compares the replay with the stored ratings and stores
  the replay when they differ (the rules changed, or a rating update failed after a save); the answer then carries
  `repaired: true` and the app asks again for the stored ratings it had loaded (session, roster, profiles). After
  changing the rules, bump `CACHE_SCHEMA_VERSION` so phones drop the numbers they saved.
  Games entered for the same moment replay in the order of their ids, so two replays never disagree. A replay that
  stored something reads again (up to `REPLAY_PASSES`), so of two replays running at once the one that writes last
  has seen the newest game; anything beyond that is left for the next standings read.
  A rating belongs to the club someone plays in: a replay writes the club's members and, of the others in its
  games, only people in no club. Someone who moves to another club starts there at 1000, and their old club's
  games stop writing their rating. (Their rating history and badges still replay every club they played in, so
  for such a player the chart's last point can differ from the stored rating.)
- **Standings** (`GET /games/club/:clubId/standings`, `clubStandings` in the domain): one replay of the club's games
  gives each member's place in singles and in doubles now and `STANDINGS_PERIOD_DAYS` (30) ago, so the list can show
  who moved. Only people still in the club are listed; someone unranked a month ago has `previousRank: null`.
- **CSRF:** a cookie-bearing write must come from `APP_URL`'s origin and be JSON or multipart (`http/csrf.ts`). No CORS:
  the browser reaches `/api` on the web app's own origin (Vercel rewrite, nginx, or the Vite proxy).
- **Operations:** `GET /api/health` (liveness) and `/api/health/ready` (MongoDB ping, 503 when down). A daily Vercel
  Cron calls `/api/maintenance/daily` with `CRON_SECRET`: expired review videos, sessions, sign-in codes and rate-limit
  windows are deleted. Every response carries `nosniff`, `X-Frame-Options: DENY` and a strict referrer policy.
- **Rate limits:** sign-in sends (5 / 15 min per address), code attempts (10 / 15 min per address) and passwords and
  set-password links (above) through the `RateLimiter` port (MongoDB fixed windows; a Redis adapter would drop in).

### Caching (server)

- Every `/api` response is `Cache-Control: private, no-store` (set before routing, errors included).
- **Images are never inlined in JSON.** Profiles and clubs store a version per image (`photoVersion`, …, random per
  write); responses carry `/api/media/<owner>/<id>/<field>/<version>`, served as bytes with
  `private, max-age=31536000, immutable`. A changed photo gets a new URL.
- **Thumbnails:** the same URL with `?s=thumb` answers a 128 px WebP (`GetImage`, re-encoded on request, the original
  when that fails). Lists ask for the thumbnail (`PlayerAvatar`), so a roster of forty faces is a few kB each instead
  of forty full photos; the profile draws the thumbnail first and the full photo over it. Nothing extra is stored.

### Images (per-field storage)

- **Each image field chooses where it is stored**, in `IMAGE_FIELDS` (`packages/application/src/media/fields.ts`):
  `inline` (a WebP `data:` URL in the owner's MongoDB document) or `object` (a WebP in the S3/R2 bucket under
  `images/{profiles|clubs}/{field}/{uuid}.webp`, the document keeps the key). Today all four fields (profile photo and
  banner, club picture and banner) are `inline`. The value itself says which backend holds it, so a field can hold
  both while it is being moved. A field set to `object` without `S3_*` stops the API at start.
- **Uploads:** `PUT /api/profiles/me/images/:field`, `/api/clubs/:id/images/:field` and
  `/api/data/:table/:id/images/:field` (multipart, one `file` part); `DELETE` the same path removes it. The web saves
  the record first and the images after, one by one, so a refused image never makes the save look failed.
- **In Data**, an image is a field like any other: declare it in the registry (`type: "image"`, `image: { owner, kind }`,
  `create`/`edit`, and in a role's `createFields`/`editFields`) and the form shows it with the cropper. A new image
  field also needs its `IMAGE_FIELDS` entry, its columns in `PrismaImageSlotRepository` and in the record store mapping.
- **Cropping** happens in the browser before upload (`shared/components/image-cropper.tsx`, lazy-loaded; geometry in
  `shared/lib/crop.ts`): photos 1:1 (up to 1024 px), covers/banners 3:1 (up to 1600 px); drag, pinch, scroll, the zoom
  slider or the keyboard. The crop is encoded as WebP (PNG/JPEG where the browser can't), so it's already small. A file
  the browser can't decode (HEIC on Chrome) skips the cropper and goes as it is; the server fits it inside the size.
- **Checks** (`SetImage`, `sharpImageProcessor`): the owner's rules (`canChangeProfileImages`: the person, their club's
  admins, system admins; `canManageClub` for club images), checked under every route, Data included,
  20 uploads per person per hour, at most 4 MB (Vercel's body limit is 4.5 MB; the browser crops or shrinks big photos first),
  format read from the bytes (JPEG, PNG, WebP, AVIF, GIF first frame), at most 40 megapixels (checked from the header,
  before decoding). Re-encoding to WebP strips EXIF/GPS and applies the orientation.
- **Replacing** stores the new bytes, then compare-and-sets the slot on its version (a concurrent upload that lost
  retries), then deletes the old bytes. A bucket object that can't be deleted goes into `OrphanedObject`; the daily
  cron (`SweepOrphanedObjects`) retries it. Deleting a club or an account deletes its images.
- **Serving:** inline or in the bucket, bytes go through `/api/media`, behind sign-in. The bucket stays private.
- **Moving a field:** change its `backend`, deploy, then `bun run images:move --field club.banner --to object`
  (`--dry-run` first). It copies before switching and deletes after, skips what's already moved, and can be re-run.
- The `Cache` port exists with a `NoopCache` default. Cache only immutable or staleness-tolerant data, never anything
  per user under a key without the user, and fail open.
- No N+1: a page of games loads all its players with one `PlayerDirectory` query.

### Add a use case / route
1. Rule in `packages/domain` if there is one; throw the matching `DomainError`.
2. Port in `application/src/<context>/ports.ts`, use case class with `execute(input)`; authorization here.
3. Adapter in `infrastructure`, wired in `packages/bootstrap` (`createInfrastructure` / `create<Context>Module`).
4. Schema in `packages/contracts`; route in `apps/api/src/modules/<context>/routes.ts` declaring `body`/`params` and a
   `response` for every status, so Eden types it.
5. Test with `tests/support.ts`: `testApi()` runs the real HTTP layer and use cases over `@bb/testing` fakes.

### Data screens (generic CRUD per table)

`/data` gives club staff and system admins a list / search / filter / sort / page / view / export / create / edit /
delete screen for every collection, from one table registry: `packages/application/src/data/registry.ts`. Each table
lists its fields (label in en/pt, type, enum option labels, and whether it is listed, searched, sorted, filtered,
created, edited) and `access` per role: `scope: "all"` or `"club"` (only rows of the actor's club, via `clubField`),
plus create / update / delete and which fields that role may set. Players see no tables.

- **Views** (AEFA's "listagens"): named lists per table in `views`, shown as chips and kept in the URL (`?view=`).
  A condition is `is` (equals; contains on `roles`/`refs`), `empty`, or `after`/`before` now ± N days. No query
  builder, no user-saved filters: a new view is one line in the registry. Search and filters narrow a view further.
- **Related rows:** `related` lists the tables that point at a row (`{ table, fields }`; several fields = any of them,
  e.g. a player on either team). The detail sheet shows a count per table the caller may open
  (`GET /api/data/:table/:id/related`), each linking to that table with `?of=table:id`. `of` first checks the caller may
  see that row (else 404), and the child list keeps its own scope.
- **Export** is built in the browser: `GET /api/data/:table/export` returns pages of up to 1000 rows (same access,
  scope, view and filters as the list); the web fetches them 4 at a time with retries and a progress sheet, then writes
  Excel (.xlsx, `shared/lib/export/sheet.ts`, lazy-loaded with fflate) or CSV (`;` and a decimal comma in pt, `,` in
  en; BOM; formula injection defused). One response never carries the whole table (Vercel's 4.5 MB body limit and
  function timeout), and exports stop at 100 000 rows. The Registrations page uses the same `ExportButton`.
- **Reads** go through the `RecordStore` port (`PrismaRecordStore`): it selects only registry fields, so secrets
  (password and token hashes) and players' training notes never leave the server. Search terms are regex-escaped:
  Prisma's MongoDB `contains` does **not** escape them. Every filter value is checked against its field (an object is a
  400, never a query operator). A nameless account's label falls back to its email or phone only for someone allowed to
  see contacts (`canSeeContactDetails`); anyone else sees a short id.
- **Writes go through use cases.** Each table's handler (`handlers()` in `data/data.ts`) calls the use case that owns
  the rules: clubs → `CreateClub`/`UpdateClub`/`DeleteClub`; users → `CreateAccount`/`UpdateAccount`/`DeleteAccount`
  (system admins) or `AddClubMember`/`UpdateClubMember`/`RemoveClubMember` (club admins edit what they can set
  adding someone, plus active, never the club; SYSTEM_ADMIN is a 400; the club keeps an active club admin);
  games → `UpdateGame`/`DeleteGame` (date, score, type and players, with the registering checks; ratings replay); recordings → `ModerateRallySession` (the owner's pin limit holds);
  training reviews → `RemoveTrainingReview`. Fields a role may not set are a 400, not silently dropped.
  **Exception:** housekeeping tables with no rules of their own (sessions, sign-in methods, sign-in codes, rate-limit
  windows) are deleted directly through the session repository / `RecordStore.remove`; `DataTables` writes their
  audit entries itself. The audit trail table has no handler at all: nobody writes to it here.
- **Add a table:** an entry in `TABLES`, a mapping in `PrismaRecordStore` (and the fake in `@bb/testing`), and a handler
  if anything can be changed. The web renders it with no further code.

**Club membership** (`clubs/members.ts`): club admins add people to their own club (an unknown email/phone becomes an
invite: the account is created now and linked on first sign-in, even with registration closed), change roles (never
SYSTEM_ADMIN) and remove members (club roles go, games stay). A club always keeps one club admin.

### Registration form ("Ficha de Inscrição")

Members print their club's season registration form pre-filled, sign it and hand it in; the club admin records it.

- **Details** (`MemberDetails`: BI/CC, NIF, address, NIB, a legal guardian for minors) are private: the person, their
  club's admins and system admins (`canSeePersonalDetails`); not coaches. The person can erase them. Gaps are filled
  from the profile/account (name, sex, birthday, phone, email). The web never persists these queries to IndexedDB.
- **Form text** is per club (`Club.registrationForm`: declaration with `{fee}` `{season}` `{club}`, footer),
  defaulting to CFBG's 2024 form (`DEFAULT_REGISTRATION_FORM`). The logo is the club picture.
- **Seasons** (`Season`, `registrations/seasons.ts`): name, start and end, a **price list** and exactly one current
  per club; members register for the current one. Clubs run calendar-year seasons ("Época 2026"), so that's what a new
  club starts with and what "Add a season" proposes; any name and dates work. Registrations refer to a season **by
  name**: renaming one moves its registrations along. A club without seasons gets its first one on first use
  (`currentSeason`): the season its old form printed, else its newest registration's, else this year, with the old
  single fee as its membership quota. The current season and any season with registrations can't be deleted.
- **Prices** are the club's own lines, like its fee sheet ("Inscrição (sénior) 35 €", "Quota de sócio 15 € / ano",
  "Mensalidade 30 € / mês"): an amount and once, a month or a year. At most one is the membership quota, which is what
  `{fee}` prints on the form (a blank when there's none). Members see the list on their registration page.
- **Categories** are the boxes at the top of the form, per club (`Club.registrationCategories`; empty = the four
  defaults), at most 6, in the form's order. They carry no price. Registrations store a category's `code`, so
  renaming a box doesn't touch them; a new one gets a code from its name. A box registrations use can't be removed.
  Defaults the club didn't rename show translated in the app; the PDF always prints the club's own names.
- Both are edited in "Seasons and categories" on the club's Registrations page. System admins pick the club there.
- **The PDF is drawn in the browser** (`features/registrations/pdf.ts`, pdf-lib, standard fonts, always Portuguese).
  pdf-lib loads only when someone taps Download. Phones get the share sheet (print, Files, WhatsApp).
- **One `Registration` per member, club and season**, created when the form is first downloaded. The club admin ticks
  "signed form received" and then "approved" (fills "Aprovado em"); un-ticking received withdraws the approval.
- **Signed scans** go to object storage (R2) through a presigned PUT, like rally videos, and are read through
  10-minute links. Without a bucket (`storageConfigured: false`) the upload is hidden and the checkbox is the record.
  Deleting an account deletes its scans.

After deploying: `bun run db:push` (new collections and the unique `userId+clubId+season` index).

**Deploying seasons:** `bun run db:push` (the `Season` collection), then `bun run db:migrate-seasons --dry-run` and
without `--dry-run`: each club's first season from its old form (its fee as the quota), and the old fields leave the
form. Idempotent.

**Deploying set-password links:** `bun run db:push` (the `PasswordLink` collection), then `bun run db:backfill-passwords`
(`--dry-run` first) so accounts that already had a password get `passwordSetAt` and leave the "No password" view.

### Sistema and backups

`/system`, system admins only (`application/system/`): the deployed commit (`VERCEL_GIT_COMMIT_SHA`), server time,
whether the database answers, documents per collection, a backup download and "Sign everyone out" (every session but
the admin's own).

- **What a backup holds**: `BACKUP_COLLECTIONS`, i.e. everything people entered, inline images and password hashes
  included. `SKIPPED_COLLECTIONS` (sessions, sign-in codes, set-password links, rate limits) are left out on purpose.
  Files in the bucket (videos, signed forms, bucket images) are not in it. A test fails when a Prisma model is in
  neither list, so a new collection has to be put in one of them.
- **How**: the browser asks `GET /api/system/backup/:collection?after=<id>` page by page (keyset on `_id`, at most
  ~3 MB a page, under Vercel's 4.5 MB response limit) and zips `<Collection>.jsonl` + `manifest.json` + `README.txt`
  with fflate (lazy-loaded). `MongoBackupSource` reads with raw `find` commands, whose answers are MongoDB Extended
  JSON (`{"$oid"}`, `{"$date"}`), so ids and dates keep their types. There is no point-in-time snapshot: a document
  written mid-backup may or may not be in it.
- **Restore**: `bun run db:push` on the target, then `bun run db:restore <zip> --dry-run`, then without it. It refuses a
  collection that already has documents unless `--drop`. `mongoimport` also reads the files (see the zip's README).
- Pages are throttled (3000 an hour per person) and the start of each backup is logged and goes in the audit trail.

### Audit trail

Who changed what, when, and who got in (GitHub issue #4). `AuditEvent` documents, append-only, written by the **use
cases** through `Auditor` (`application/audit/`), so the app's own pages and the Data screens are covered once.

- **What**: `AUDIT_ACTIONS` lists every action with its kind and en/pt label. `data` (kept **5 years**): accounts and
  members (created, edited, roles, removed, moved, deleted, anonymised), clubs, game edits and deletes, personal
  details edited by someone else or erased, registrations (received / approved / notes, signed scan uploaded or
  removed, deleted), the form text, seasons and categories, and Data-screen housekeeping (recordings, training reviews,
  sign-in methods, codes, rate limits). `access` (kept **2 years**): sign-ins (good, wrong, deactivated), set-password
  links created and used, own password changed, sessions ended by an admin or for everyone, personal details or a
  signed scan opened by someone else (details: at most once an hour per admin and member), exports, backups.
- **Each entry**: when, who (`actorId`), about whom (`subjectId`), the club (`clubId`: its admins see it), the record
  (`targetTable`/`targetId`), a short `detail` (a game's day and score, a season, a sign-in method), the changed fields
  `{ field: { from, to } }`, and the request's id and address (the auth macro puts them on the `Actor`). An edit that
  changes nothing isn't recorded. **Never** a secret, and personal details (`MemberDetails`) are named without their
  values. A failed write is logged and swallowed: the action already happened.
- **Failed sign-ins** are recorded only when the credential was actually checked: one refused by a rate limit isn't,
  so a flood can't write without limit.
- **Reading it**: the "Audit trail" Data table (`auditEvents`), read-only for everyone, with views (last 7 days, data
  changes, access, failed sign-ins, personal details opened) and a link from every member's and club's sheet. System
  admins see everything; club admins their club's entries, without the address and request id (`hiddenFields`: not
  sent, not searchable). It is never exported (`exportable: false` → 403 `not_exportable`).
- **Pruning**: the daily cron deletes entries past `expiresAt`.
- **Anonymise** (`AnonymiseAccount`, `POST /api/users/:id/anonymise`, system admins, press-and-hold on the member's
  sheet): GDPR erasure for someone with history. The account stays, named "Deleted player", so games and ratings stay
  whole; email, phone, password, sign-in methods, sessions and links, picture and profile, personal details,
  registrations and their scans go, and it is deactivated. Their past entries are scrubbed (`AuditLog.scrub`: entries
  about them lose changes, detail and address; entries they made lose the address), then the anonymisation itself is
  recorded. Deleting an account scrubs the same way. Rally recordings and training reviews are kept.

**Deploying the audit trail:** `bun run db:push` (the `AuditEvent` collection and its indexes). Nothing to migrate: the
trail starts empty.

## Web

```
src/app/        api.ts (Eden client, unwrap → ApiError), query-client.ts (retries, global 401), cache-persistence.ts,
                router.tsx (composition root), context.ts, loaders.ts
src/routes/     TanStack file routes (thin: guards, loaders, layout). `_app` is the signed-in layout.
src/features/   <feature>/api.ts (key factory + queryOptions + mutations), components, index.ts
src/shared/     ui/ (shadcn), components/, lib/, i18n/ (pt-PT, en-US), theme.tsx
```

- **Server state is TanStack Query only**: one `queryOptions` per resource, used by loaders and components.
- **Session:** `GET /api/auth/session` answers `{ user }` or `null` (never a 401). The root route resolves it before
  any guard runs. A returning user starts from a snapshot of their last session (`localStorage`, no token inside) so
  the app paints at once even while the API cold-starts; the API is asked in the background and wins.
- **Invalidation graph:** a game changes ratings, so it invalidates games, profiles, the club roster and the session
  user (`invalidateAfterGame`). Profile edits refresh the session, rosters and game cards.
- **Persistence:** queries with `meta: { persist: true }` (club, games, profile, training) are kept per user in
  IndexedDB and restored on start. Sign-out cancels in-flight queries, wipes the persisted cache and clears memory, in
  that order, so nothing can repopulate it. Bump `CACHE_SCHEMA_VERSION` when a persisted shape changes.
- **Global 401:** any query or mutation answered 401 ends the session locally and redirects to `/login?redirect=…`.
- **Writes** always send `content-type: application/json` (the CSRF guard needs it, even for DELETE). Image
  uploads are the only multipart requests (`sendImage` / `applyImages` in `app/api.ts`).
- **Service worker** (`public/sw.js`, see "Offline" below): the app's code is stored on the phone when it installs,
  so it starts from the device, not from the network. It never caches `/api`, except the images under `/api/media`.
- **Code splitting:** `"sideEffects"` in `apps/web/package.json` lets route files import feature barrels without
  dragging whole features into the entry chunk. A module with import-time effects (like `features/install/install.ts`)
  must be listed there. Heavy, below-the-fold libraries load lazily (`recharts` on the profile, `mediabunny` and ONNX
  only on Rally pages).

### A sleeping API never blocks the UI

The API is a serverless function: after a quiet spell its first request pays a cold start (function boot + the first
MongoDB connection). Rules that keep that invisible:

- **Wake it early.** `index.html` pings `/api/health/ready` before the app's code has even downloaded.
- **Paint from what we have.** A returning user starts from the session snapshot, and the persisted query cache is
  restored *before* the first route loads (≤ 500 ms budget), so pages render from IndexedDB and revalidate. A device
  with nobody signed in shows the login page after 1.5 s at most; a late answer that names someone still signs them in.
- **Details open from lists.** `gameQuery(api, id, queryClient)` takes its initial data from any cached list, so tapping
  a game is instant; the detail request only revalidates. A clubmate's profile opens the same way, from their entry in
  the club roster (`fromRoster`), and keeps showing it if the profile can't be loaded.
- **A loader awaits only what the page can't paint without** (`routeQuery` in `app/loaders.ts`): cached data answers at
  once, and with no connection and nothing cached it fails at once instead of sitting on a skeleton.
- **A new game doesn't wait for a waking server.** The form gives the save 3 s (`SAVE_PATIENCE_MS`). After that the game
  goes to the outbox under the same id, the form closes ("Saved on this phone. It'll be sent as soon as the server
  answers.") and the outbox sends it at once with its own 30 s patience. If the first request did arrive, the id makes
  the second a no-op (`registerOrQueue` in `features/games/save.ts`). Edits are not queued (they change something
  another phone may have changed too), but give up after 20 s with "Couldn't reach the server" instead of spinning.
  Deletes are optimistic.
- **Writes don't wait for refetches.** A mutation writes the server's answer into every cache that shows it
  (`rememberGame`, `forgetGame`, `rememberReview`, `setQueryData`) and invalidates the rest *without awaiting*: the sheet
  closes as soon as the write returns. Deletes are optimistic with rollback.
- **Say what's happening.** `NetworkActivity` shows a thin bar after 400 ms of any request and "Waking up the server…"
  after 3 s; offline has its own banner. Reads retry 5xx/network errors with backoff; writes never auto-retry (a game
  that could not be sent goes to the outbox instead, see below).
- **Tabs are warm.** Once the shell is up, `useWarmTabs` fetches what the other tabs show (profile, games, badges,
  rating history, club, standings) while the phone is idle, so the first tap on a tab paints from memory. The own
  profile also paints at once from the session (`fromSession`) and is replaced when the real one arrives.
- **Small pictures.** The logo is an 8 kB WebP imported from `src/assets` (hashed, cached for a year), avatars are
  thumbnails, the text font is preloaded.

### Offline

The model is the one from ENGREQ (its ADR-0008), cut down to what this app writes in a sports hall:

- **The app itself** comes from the service worker. The build writes a manifest into `sw.js` (`precacheManifest` in
  `vite.config.ts`): `shell` is what `index.html` loads, `rest` is every other screen's code, found by walking the
  import graph from the entry. Rally Analysis, the PDF writer, the spreadsheet export and the recap image stay out
  (`ON_DEMAND`) and are stored the first time they are used. On install the worker stores the shell (it must
  succeed), then the rest in the background (skipped on Data Saver; unchanged files are copied from the previous
  version's cache, not downloaded again). A navigation answers the stored shell at once; `/assets/` is cache-first.
  About 690 kB gzipped is stored ahead; `scripts/check-web-build.mjs` holds the budget and refuses heavy code in it.
- **A new version** is offered, not forced: "Update ready / Reload" (`app/service-worker.ts`). The one exception is a
  screen whose code a deploy removed while the app was open (`vite:preloadError`): the app updates and reloads
  itself, once a minute at most, instead of showing an error.
- **A screen that isn't on the phone** (an `ON_DEMAND` one never opened, or data never fetched) shows "You're offline.
  This screen isn't saved on this phone yet." (`ErrorFallback`), not a generic failure. When the connection returns
  the root re-runs the loaders, and a screen whose code is missing loads the page again by itself (a browser
  remembers a failed import, so asking again in the same page never works), under the same once-a-minute guard and
  never while a sheet is open.
- **Reads** come from the persisted query cache (above) and the image cache (`bb-media-v1`: avatars and banners,
  cache-first, at most 600, wiped on sign-out with the rest of the person's data).
- **Writes: the outbox** (`features/offline/outbox.ts`). A game saved with no network, or whose request got no answer
  within 3 s (see above), is kept in IndexedDB and shown under "Waiting to be sent" (`PendingGames`) and in the banner.
  It is sent when the network is back, the app is opened or brought to the front, or the person signs in. Entries are
  per person, sent in order, one flush at a time across tabs (Web Locks). The game's id is its idempotency key, so a
  request that did arrive is not stored twice, and the repeated save is answered only once the ratings are in place
  (`alreadySaved` replays them for a game stored in the last 5 minutes). An entry the server was already asked about
  says so before it can be discarded: the game may be there. Network errors, 5xx, 429 and 401 keep the entry (retry
  after 5 s, 30 s, 2 min; a 401 asks for sign-in and keeps the queue); any other answer drops it and says which game and
  why. A `duplicate_game` (the form closed before it could ask "is it the same game?") is held instead: the entry stays
  in the list, unsent, with the question, until the person discards it or taps "Save as another game" (there or on the
  toast), which queues it again with `confirmDuplicate`. Sign-out asks first when games are waiting, then deletes them;
  signing in as someone else drops the other person's entries. A feature adds its own writes by registering an
  `OutboxHandler` (`features/games/outbox.ts`).
- Mutations run with `networkMode: "always"`: TanStack's default pauses them while offline, and a paused save can
  neither fail nor be queued.
- **Small function.** `apps/api/scripts/bundle.ts` ships one bundled file plus only runtime dependencies, a Prisma client
  for the build machine only, and prunes other databases' engines, source maps and the other libc's sharp binaries
  (~60 MB instead of 275 MB). Heavy adapters (`sharp`, `google-auth-library`) load on first use; SMS is one REST call
  to Twilio instead of the SDK.

### Phones and the PWA

People use this mid-session: one hand, sweaty, between rallies. Rules that follow from that:

- **No keyboard for numbers.** Scores come from `ScorePicker` (a 0–30 grid with a big "21"), effort from a 1–10 grid,
  dates from chips (Today / Yesterday / Other day). Typing is only for search and notes.
- **No mode questions.** The game form has one score row: that's a points game. "Add set" turns it into sets. Players
  who play start on team 1; picking a team 1 score moves straight on to team 2's.
- **Phone layout below 1024 px** (`lg`): bottom tabs, sidebar as a sheet, sheets instead of dialogs. Tablets in
  portrait and phones in landscape are touch devices without room for a sidebar, so they get it too. Short screens
  (landscape, `short:` variant, < 480 px tall) shrink the header and tabs to icons.
- **Thumb zone.** Pick-one lists and forms open as bottom sheets (`ResponsiveSheet`: vaul drawer on phones, a dialog on
  desktop) with the primary action pinned at the bottom; targets are at least 44px (`tap-target`), most 56px.
- **Keep score** (`/score`, `features/games/scoring.ts`): tap your half or theirs per rally. Pure replay of rallies →
  score, server, service court, game over, change ends at 11 in a decider; undo is "drop the last rally". The match
  is saved in `localStorage` per user (survives a reload or a locked phone) and the screen stays on (Wake Lock).
- **Safe areas.** `viewport-fit=cover` + `black-translucent` status bar on iOS, Android edge-to-edge: anything touching
  an edge uses `pt-safe` / `pb-safe` / `px-safe` (`env(safe-area-inset-*)`): header, bottom tabs, sheets, toasts.
- **Install** (`features/install`): Chromium's `beforeinstallprompt` is captured at startup; where there's no prompt
  (iOS, Firefox) the same "Install" button shows the Share → Add to Home Screen steps. The dashboard card can be
  snoozed for three weeks; the account menu always has "Install app". The manifest carries a description, screenshots
  and shortcuts (richer Android install sheet); iOS gets splash screens. `bun scripts/pwa-assets.ts` regenerates both
  (screenshots from `e2e/screenshots/`, so run the E2E suite first).

### Add a page
1. `src/features/<f>/api.ts`: key factory and `queryOptions` (set `staleTime`, `meta.persist` when it should survive a
   restart). Mutations call the matching `invalidate…` helper.
2. Components with shadcn primitives from `@/shared/ui` and theme tokens (`bg-primary`, `text-muted-foreground`, …).
   Strings go in `src/shared/i18n/ui.ts` (both languages; the type enforces it).
3. `src/routes/_app/<name>.tsx`: loader prefetches or `routeData(ensureQueryData(...))` (an API 404 becomes the
   not-found page), role-only areas `requireRole(...)` (they 404 for everyone else).

## Checks

`make check` = typecheck (TS project references) + unit/system/architecture tests + web tests. Integration and
end-to-end tiers: [testing.md](testing.md).
