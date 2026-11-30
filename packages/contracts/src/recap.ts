import { z } from "zod";
import { BadgeIdSchema, GamePlayerSchema, GameTypeSchema } from "./games";
import { IdSchema, ImageUrlSchema, IsoDateTime } from "./common";

export const PlayerTypeSchema = z.enum([
  "comebackKid",
  "clutch",
  "giantSlayer",
  "risingStar",
  "marathoner",
  "ironPlayer",
  "socialButterfly",
  "doublesMaestro",
  "singlesSpecialist",
  "nightOwl",
  "earlyBird",
  "steady",
]);
export type PlayerType = z.infer<typeof PlayerTypeSchema>;

/** A game from the player's side; each set is [ours, theirs]. */
const GameRef = z.object({
  gameId: IdSchema,
  playedAt: IsoDateTime,
  type: GameTypeSchema,
  partnerIds: z.array(IdSchema),
  opponentIds: z.array(IdSchema),
  sets: z.array(z.tuple([z.number(), z.number()])),
});
export type RecapGameRef = z.infer<typeof GameRef>;

const Totals = z.object({ games: z.number(), wins: z.number(), losses: z.number(), winRate: z.number() });
const Move = z.object({ from: z.number(), to: z.number() }).nullable();
const ClubRank = z.object({ rank: z.number(), of: z.number(), change: z.number().nullable() }).nullable();

export const RecapQuerySchema = z.object({
  /** "2026-11" or "2026". */
  period: z.string().regex(/^\d{4}(-\d{2})?$/),
  /** The viewer's IANA time zone, e.g. "Europe/Lisbon": games belong to the day they were played there. */
  tz: z.string().min(1).max(64),
});

/** `GET /api/games/recap?period=2026-11&tz=Europe/Lisbon`: the caller's own recap. */
export const RecapSchema = z.object({
  period: z.object({ kind: z.enum(["month", "year"]), year: z.number(), month: z.number().nullable() }),
  final: z.boolean(),
  player: z.object({ id: IdSchema, name: z.string(), photoUrl: ImageUrlSchema, bannerUrl: ImageUrlSchema }),
  club: z.object({ id: IdSchema, name: z.string(), pictureUrl: ImageUrlSchema }).nullable(),
  /** Everyone the recap names, by id. */
  people: z.array(GamePlayerSchema),
  totals: Totals.extend({
    daysPlayed: z.number(),
    pointsFor: z.number(),
    pointsAgainst: z.number(),
    avgWinMargin: z.number().nullable(),
    setsWon: z.number(),
    setsLost: z.number(),
    bestStreak: z.number(),
    singlesGames: z.number(),
    doublesGames: z.number(),
  }),
  previous: Totals,
  rating: z.object({ singles: Move, doubles: Move }),
  peakRating: z.number().nullable(),
  months: z.array(z.number()).nullable(),
  bestMonth: z.number().nullable(),
  when: z.object({
    byWeekday: z.array(z.number()),
    byHour: z.array(z.number()),
    /** 0 = Monday. */
    weekday: z.number().nullable(),
    timeOfDay: z.enum(["morning", "afternoon", "evening", "night"]).nullable(),
  }),
  partners: z.array(z.object({ id: IdSchema, games: z.number(), wins: z.number() })),
  rivals: z.array(z.object({ id: IdSchema, games: z.number(), wins: z.number(), losses: z.number() })),
  bestWin: GameRef.extend({ gain: z.number() }).nullable(),
  featured: z
    .discriminatedUnion("kind", [
      z.object({ kind: z.literal("upset"), game: GameRef, value: z.number() }),
      z.object({ kind: z.literal("comeback"), game: GameRef, value: z.number() }),
      z.object({ kind: z.literal("longest"), game: GameRef, value: z.number() }),
      z.object({ kind: z.literal("closest"), game: GameRef, value: z.number() }),
      z.object({ kind: z.literal("streak"), value: z.number() }),
    ])
    .nullable(),
  longestGame: GameRef.extend({ points: z.number() }).nullable(),
  closestGame: GameRef.extend({ deucePoints: z.number() }).nullable(),
  playerType: PlayerTypeSchema,
  training: z.object({ sessions: z.number(), avgEffort: z.number().nullable() }),
  badges: z.array(z.object({ id: BadgeIdSchema, level: z.number() })),
  clubStats: z
    .object({
      ranks: z.object({ singles: ClubRank, doubles: ClubRank }),
      activity: z.object({ rank: z.number(), of: z.number() }).nullable(),
      share: z.object({ mine: z.number(), total: z.number() }),
      totals: z.object({ games: z.number(), activePlayers: z.number() }),
      mostActive: z.object({ id: IdSchema, games: z.number() }).nullable(),
      biggestUpset: z
        .object({
          gameId: IdSchema,
          playedAt: IsoDateTime,
          winnerIds: z.array(IdSchema),
          loserIds: z.array(IdSchema),
          sets: z.array(z.tuple([z.number(), z.number()])),
          gap: z.number(),
        })
        .nullable(),
    })
    .nullable(),
});
export type Recap = z.infer<typeof RecapSchema>;
