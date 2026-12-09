/**
 * Smoke test of the API exactly as production runs it: the bundle `bun run build:api` writes for Vercel, loaded by
 * Node (not Bun, which every other test tier uses), with the pruned node_modules next to it, against a real MongoDB.
 * It catches what the other tiers can't: a file the bundler pruned by mistake, a dependency that never made it into
 * the function, and answers Node refuses to build (a 204 with a body once made every sign-out and delete a 500).
 *
 *   bun run smoke:api      # build, seed bb_smoke, then this file under node
 *
 * Plain JavaScript on purpose: Node runs it with nothing installed but the bundle itself.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const func = path.join(root, "apps/api/.vercel/output/functions/index.func");
/** What a cold start downloads and unpacks. It was 275 MB once; pruned, its files add up to about 51. */
const MAX_FUNCTION_MB = 70;
const ORIGIN = "https://smoke.badminton.test";

const seed = JSON.parse(readFileSync(0, "utf8").trim().split("\n").at(-1));
const config = JSON.parse(readFileSync(path.join(func, ".vc-config.json"), "utf8"));

// The same runtime family Vercel will use: a newer or older Node proves less.
const wanted = /^nodejs(\d+)\.x$/.exec(config.runtime)?.[1];
const running = process.versions.node.split(".")[0];
if (process.env.CI) assert.equal(running, wanted, `Vercel runs ${config.runtime}; this is Node ${process.versions.node}`);
else if (running !== wanted) console.warn(`note: Vercel runs ${config.runtime}; this is Node ${process.versions.node}`);

const sizeOf = (dir) =>
  readdirSync(dir, { withFileTypes: true }).reduce((sum, entry) => {
    const full = path.join(dir, entry.name);
    return sum + (entry.isDirectory() ? sizeOf(full) : entry.isSymbolicLink() ? 0 : statSync(full).size);
  }, 0);
const megabytes = Math.round(sizeOf(func) / 1024 / 1024);
assert.ok(megabytes <= MAX_FUNCTION_MB, `The function is ${megabytes} MB (budget ${MAX_FUNCTION_MB} MB): a dependency grew or pruning stopped working.`);

// What the function's environment would hold in production (see README "Vercel").
Object.assign(process.env, {
  ...config.environment,
  DATABASE_URL: seed.databaseUrl,
  APP_URL: ORIGIN,
  SIGN_IN_PROVIDERS: "password",
  ENABLE_REGISTRATION: "0",
  CRON_SECRET: "smoke-cron-secret",
});

const { default: app } = await import(pathToFileURL(path.join(func, config.handler)).href);
assert.equal(typeof app?.fetch, "function", "The bundle's default export is not an app with fetch().");

let cookie = "";
const call = async (method, route, body) => {
  const response = await app.fetch(
    new Request(`https://api.badminton.test${route}`, {
      method,
      headers: { origin: ORIGIN, ...(cookie && { cookie }), ...(method !== "GET" && { "content-type": "application/json" }) },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    }),
  );
  const text = response.status === 204 || response.status === 304 ? "" : await response.text();
  let json;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = undefined;
  }
  return { status: response.status, headers: response.headers, json, text, bodyless: response.body === null };
};

const steps = [];
const step = async (name, run) => {
  try {
    await run();
    steps.push(`  ok    ${name}`);
  } catch (error) {
    steps.push(`  FAIL  ${name}\n        ${String(error?.message ?? error).split("\n").join("\n        ")}`);
    process.exitCode = 1;
  }
};

await step("the database answers (Prisma's engine survived the pruning)", async () => {
  const res = await call("GET", "/api/health/ready");
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.ready, true);
});

await step("an anonymous session is a plain 200", async () => {
  const res = await call("GET", "/api/auth/session");
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json, null);
});

await step("a wrong password is a 401 with the error contract (bcrypt runs)", async () => {
  const res = await call("POST", "/api/auth/sign-in/complete", { provider: "password", identifier: seed.ana.email, password: "nope" });
  assert.equal(res.status, 401, res.text);
  assert.equal(res.json.code, "invalid_credentials");
  assert.ok(res.json.requestId);
});

await step("password sign-in sets the session cookie", async () => {
  const res = await call("POST", "/api/auth/sign-in/complete", { provider: "password", identifier: seed.ana.email, password: seed.password });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.user.id, seed.anaId);
  const session = res.headers.getSetCookie().find((c) => c.startsWith("__Host-bb_session=") && !c.startsWith("__Host-bb_session=;"));
  assert.ok(session, "no session cookie");
  cookie = session.split(";")[0];
});

let gameId = "";
await step("a game is registered once, however often the save is sent; ratings move once", async () => {
  const id = "5a5a5a5a5a5a5a5a5a5a5a5a";
  const body = { id, clubId: seed.clubId, type: "SINGLES", team1PlayerIds: [seed.anaId], team2PlayerIds: [seed.beaId], sets: [{ team1Score: 21, team2Score: 15 }] };
  const first = await call("POST", "/api/games", body);
  assert.equal(first.status, 200, first.text);
  assert.equal(first.json.id, id);
  const again = await call("POST", "/api/games", body);
  assert.equal(again.status, 200, again.text);
  assert.equal(again.json.id, id);
  const mine = await call("GET", "/api/games/mine");
  assert.equal(mine.json.length, 1);
  const session = await call("GET", "/api/auth/session");
  assert.equal(session.json.user.eloSingles, 1019);
  gameId = id;
});

await step("an impossible score is refused by the server", async () => {
  const res = await call("POST", "/api/games", { clubId: seed.clubId, type: "SINGLES", team1PlayerIds: [seed.anaId], team2PlayerIds: [seed.beaId], sets: [{ team1Score: 21, team2Score: 20 }] });
  assert.equal(res.status, 422, res.text);
  assert.equal(res.json.code, "score_winBy2");
});

await step("a stored photo is served as an image (sharp and the media route load)", async () => {
  const res = await call("GET", `/api/media/profiles/${seed.anaId}/photo/${seed.photoVersion}`);
  assert.equal(res.status, 200, res.text.slice(0, 200));
  assert.equal(res.headers.get("content-type"), "image/webp");
  assert.match(res.headers.get("cache-control") ?? "", /immutable/);
  // The small version for lists is made on request, so sharp has to work on this runtime, not only at upload.
  const thumb = await call("GET", `/api/media/profiles/${seed.anaId}/photo/${seed.photoVersion}?s=thumb`);
  assert.equal(thumb.status, 200, thumb.text.slice(0, 200));
  assert.equal(thumb.headers.get("content-type"), "image/webp");
  assert.equal((await call("GET", `/api/media/profiles/${seed.anaId}/photo/${seed.photoVersion}?s=huge`)).status, 422);
});

await step("deleting answers 204 with no body (Node refuses a 204 that has one)", async () => {
  const res = await call("DELETE", `/api/games/${gameId}`);
  assert.equal(res.status, 204, res.text);
  assert.ok(res.bodyless);
  assert.equal((await call("GET", "/api/games/mine")).json.length, 0);
});

await step("the daily cron runs with its secret and refuses anyone else", async () => {
  const refused = await app.fetch(new Request("https://api.badminton.test/api/maintenance/daily"));
  assert.ok([401, 403].includes(refused.status), `expected 401/403, got ${refused.status}`);
  const run = await app.fetch(new Request("https://api.badminton.test/api/maintenance/daily", { headers: { authorization: "Bearer smoke-cron-secret" } }));
  assert.equal(run.status, 200, await run.text());
});

await step("sign-out answers 204, clears the cookie, and the session is gone", async () => {
  const res = await call("POST", "/api/auth/sign-out", {});
  assert.equal(res.status, 204, res.text);
  assert.ok(res.bodyless);
  assert.ok(res.headers.getSetCookie().some((c) => c.startsWith("__Host-bb_session=;")));
  assert.equal((await call("GET", "/api/games/mine")).status, 401);
});

console.log(`API bundle on Node ${process.versions.node} (${megabytes} MB, ${config.runtime}):\n${steps.join("\n")}`);
// Prisma keeps the event loop alive: the verdict is in, leave.
process.exit(process.exitCode ?? 0);
