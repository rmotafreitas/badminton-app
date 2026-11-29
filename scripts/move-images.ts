/**
 * Moves one image field's existing images to another backend, after its `backend` changed in `IMAGE_FIELDS`
 * (packages/application/src/media/fields.ts) and that change is deployed. New uploads already go to the new backend;
 * this moves the old ones. Idempotent and resumable: images already in the target backend are skipped, so run it again
 * after an interruption. Nothing is deleted before the new copy is written and the record points at it.
 *
 *   bun run images:move --field club.banner --to object --dry-run
 *   bun run images:move --field club.banner --to object
 */
import { IMAGE_FIELD_KEYS, type ImageBackendKind } from "@bb/application";
import { createInfrastructure, createMediaModule } from "@bb/bootstrap";
import { loadConfig } from "@bb/config";

const args = process.argv.slice(2);
const option = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const field = option("field");
const to = option("to");
const dryRun = args.includes("--dry-run");

if (!field || !(IMAGE_FIELD_KEYS as string[]).includes(field) || (to !== "inline" && to !== "object")) {
  // biome-ignore lint/suspicious/noConsole: script output
  console.error(`Usage: bun run images:move --field <${IMAGE_FIELD_KEYS.join("|")}> --to <inline|object> [--dry-run]`);
  process.exit(2);
}

const infra = createInfrastructure(loadConfig());
const { moveImages } = createMediaModule(infra);
const report = await moveImages.execute({
  field,
  to: to as ImageBackendKind,
  dryRun,
  // biome-ignore lint/suspicious/noConsole: script output
  onImage: (id, outcome) => outcome !== "alreadyThere" && console.log(`${id}: ${dryRun && outcome === "moved" ? "would move" : outcome}`),
});
// biome-ignore lint/suspicious/noConsole: script output
console.log(JSON.stringify(report, null, 2));
process.exit(report.unreadable + report.changed > 0 ? 1 : 0);
