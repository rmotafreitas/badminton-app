/**
 * Checks the web app's production build (`bun run build:web`): the pieces the deploy serves are there, and what the
 * browser must download before the first screen (the entry script, the chunks index.html preloads, the stylesheet)
 * stays inside a budget. A heavy import that slips into the entry (charts, the PDF writer, ONNX) shows up here
 * instead of on a phone in a sports hall.
 *
 *   node scripts/check-web-build.mjs
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../apps/web/dist");
/** Gzipped, as the browser receives it. About 230 kB when this was written. */
const FIRST_LOAD_BUDGET_KB = 300;

for (const file of ["index.html", "sw.js", "manifest.json"]) assert.ok(existsSync(path.join(dist, file)), `dist/${file} is missing`);

const html = readFileSync(path.join(dist, "index.html"), "utf8");
const first = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.(?:js|css))"/g)].map((m) => m[1]);
assert.ok(first.some((file) => file.endsWith(".js")), "index.html loads no script");
const sizes = first.map((file) => ({ file, kb: gzipSync(readFileSync(path.join(dist, file))).length / 1024 }));
const total = Math.round(sizes.reduce((sum, s) => sum + s.kb, 0));
const biggest = sizes.sort((a, b) => b.kb - a.kb).slice(0, 5).map((s) => `  ${Math.round(s.kb)} kB  ${s.file}`).join("\n");

assert.ok(total <= FIRST_LOAD_BUDGET_KB, `First load is ${total} kB gzipped (budget ${FIRST_LOAD_BUDGET_KB} kB). Biggest:\n${biggest}`);
console.log(`Web build: first load ${total} kB gzipped over ${first.length} files (budget ${FIRST_LOAD_BUDGET_KB} kB).\n${biggest}`);

// What the service worker stores on install (see `precacheManifest` in apps/web/vite.config.ts): every file it lists
// must exist, or the install fails and nobody gets the new version; and the heavy, rarely used code stays out, or
// every phone downloads megabytes it will never run.
/** Gzipped. About 690 kB when this was written. */
const STORED_AHEAD_BUDGET_KB = 900;
const sw = readFileSync(path.join(dist, "sw.js"), "utf8");
const manifest = /^self\.__BB_BUILD = (\{.*\});$/m.exec(sw)?.[1];
assert.ok(manifest, "dist/sw.js has no build manifest: the app would not work offline");
const build = JSON.parse(manifest);
const stored = [...build.shell, ...build.rest];
assert.ok(build.shell.length > 0 && build.rest.length > 0, "The service worker's manifest is empty");
for (const file of stored) assert.ok(existsSync(path.join(dist, file)), `The service worker lists ${file}, which is not in the build`);
// Recognised by what is inside (ONNX runtime, the video muxer, the PDF writer), since chunk names say little.
const heavy = stored.filter((file) => file.endsWith(".wasm") || (file.endsWith(".js") && /ort-wasm|matroska|%PDF-/.test(readFileSync(path.join(dist, file), "utf8"))));
assert.deepEqual(heavy, [], "On-demand code is stored ahead for everyone");
const storedKb = Math.round(stored.reduce((sum, file) => sum + gzipSync(readFileSync(path.join(dist, file))).length, 0) / 1024);
assert.ok(storedKb <= STORED_AHEAD_BUDGET_KB, `The service worker stores ${storedKb} kB gzipped ahead (budget ${STORED_AHEAD_BUDGET_KB} kB)`);
console.log(`Service worker: build ${build.id}, ${stored.length} files stored ahead, ${storedKb} kB gzipped (budget ${STORED_AHEAD_BUDGET_KB} kB).`);
