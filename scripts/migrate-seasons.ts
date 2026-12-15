/**
 * One-off after deploying seasons: each club gets its first season from the season and fee its registration form
 * printed (or from its newest registration, or the sports season we're in), every category at that fee, and the old
 * fields leave the form. Idempotent; the app does the same on first use, so it's safe to run late.
 *
 *   bun run db:migrate-seasons [--dry-run]
 */
import { MigrateClubSeasons } from "@bb/application";
import { loadConfig } from "@bb/config";
import { createDatabase, PrismaRegistrationFormRepository, PrismaRegistrationRepository, PrismaSeasonRepository, PrismaClubRepository, systemClock } from "@bb/infrastructure";

const dryRun = process.argv.includes("--dry-run");
const db = createDatabase(loadConfig().databaseUrl);
const migrate = new MigrateClubSeasons({
  clubs: new PrismaClubRepository(db),
  forms: new PrismaRegistrationFormRepository(db),
  seasons: new PrismaSeasonRepository(db),
  registrations: new PrismaRegistrationRepository(db),
  clock: systemClock,
});

const clubs = await db.club.findMany({ select: { id: true, name: true } });
for (const club of clubs) {
  const { created, formCleaned } = await migrate.execute({ clubId: club.id, dryRun });
  const fees = created?.prices.map((p) => `${p.label} ${p.amountEuros}€${p.quota ? " (quota)" : ""}`).join(", ");
  // biome-ignore lint/suspicious/noConsole: script output
  console.log(
    `${club.name}: ${created ? `${dryRun ? "would create" : "created"} season ${created.name} (${created.startsOn} → ${created.endsOn}; ${fees})` : "has seasons"}` +
      `${formCleaned ? `; ${dryRun ? "would drop" : "dropped"} the form's old season/fee` : ""}`,
  );
}
// biome-ignore lint/suspicious/noConsole: script output
console.log(dryRun ? "Dry run: nothing was written." : `Done: ${clubs.length} club(s).`);
await db.$disconnect();
