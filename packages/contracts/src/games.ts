import { z } from "zod";
import { IdSchema, ImageUrlSchema, IsoDateTime } from "./common";

export const GameTypeSchema = z.enum(["SINGLES", "DOUBLES"]);
export type GameType = z.infer<typeof GameTypeSchema>;

const Score = z.number().int().min(0).max(99);
export const GameSetSchema = z.object({ team1Score: Score, team2Score: Score });
export type GameSet = z.infer<typeof GameSetSchema>;
const Sets = z.array(GameSetSchema).min(1).max(5);
const TeamIds = z.array(IdSchema).min(1).max(2);

export const GamePlayerSchema = z.object({
  id: IdSchema,
  name: z.string().nullable(),
  photoUrl: ImageUrlSchema,
});
export type GamePlayer = z.infer<typeof GamePlayerSchema>;

export const GameSchema = z.object({
  id: IdSchema,
  type: GameTypeSchema,
  clubId: IdSchema,
  team1Players: z.array(GamePlayerSchema),
  team2Players: z.array(GamePlayerSchema),
  sets: z.array(GameSetSchema),
  registeredById: IdSchema,
  playedAt: IsoDateTime,
  createdAt: IsoDateTime,
  winner: z.enum(["team1", "team2"]).nullable(),
  team1SetsWon: z.number().int(),
  team2SetsWon: z.number().int(),
  isQuickMode: z.boolean(),
});
export type Game = z.infer<typeof GameSchema>;
export const GameListSchema = z.array(GameSchema);

const Lineup = { type: GameTypeSchema, team1PlayerIds: TeamIds, team2PlayerIds: TeamIds, playedAt: IsoDateTime.optional() };

const NewGame = {
  clubId: IdSchema,
  /**
   * The game's id, chosen by the client before the first attempt. Sending the same save again (a lost answer, a
   * second tap) returns the game already stored instead of creating another.
   */
  id: IdSchema.optional(),
  /** Save even though the same result was registered a moment ago (409 `duplicate_game` otherwise). */
  confirmDuplicate: z.boolean().optional(),
  ...Lineup,
};

/** Full sets, or a quick result entered as points of one set. */
export const RegisterGameBodySchema = z.union([
  z.object({ ...NewGame, sets: Sets }),
  z.object({ ...NewGame, team1Points: Score, team2Points: Score }),
]);
export type RegisterGameBody = z.infer<typeof RegisterGameBodySchema>;

export const UpdateGameBodySchema = z.object({ ...Lineup, sets: Sets }).partial();
export type UpdateGameBody = z.infer<typeof UpdateGameBodySchema>;

export const OutcomeSchema = z.enum(["W", "L", "D"]);
export const RatingPointSchema = z.object({
  gameId: IdSchema,
  playedAt: IsoDateTime,
  /** The rating after the game. */
  rating: z.number(),
  /** Points gained or lost in this game. */
  change: z.number(),
  /** The game from the player's side. */
  outcome: OutcomeSchema,
});
export type RatingPoint = z.infer<typeof RatingPointSchema>;
/**
 * `GET /api/games/ratings/:playerId`: the player's rating after each game, per discipline. One point per game they
 * ever played, also games the caller can't open, so totals taken from it are the player's real totals.
 */
export const RatingHistorySchema = z.object({ singles: z.array(RatingPointSchema), doubles: z.array(RatingPointSchema) });
export type RatingHistory = z.infer<typeof RatingHistorySchema>;

/** `GET /api/games/:id/ratings`: how the game moved each of its players. */
export const GameRatingsSchema = z.object({
  players: z.array(z.object({ playerId: IdSchema, before: z.number(), after: z.number() })),
  /** What the ratings expected of team 1 before the game, 0..1: above a half, team 1 was the favourite. */
  team1Expected: z.number(),
  /** What team 1 did on the same measure: half the result, half its share of the points. */
  team1Performance: z.number(),
  /** The lower-rated side won by a real margin. */
  upset: z.boolean(),
});
export type GameRatings = z.infer<typeof GameRatingsSchema>;

export const StandingSchema = z.object({
  player: GamePlayerSchema,
  /** Place in the club today, 1 = first. */
  rank: z.number().int(),
  /** Place when the period started; null when the player hadn't played this type yet (new in the ranking). */
  previousRank: z.number().int().nullable(),
  rating: z.number(),
  /** Rating when the period started. */
  previousRating: z.number(),
  games: z.number().int(),
  wins: z.number().int(),
  losses: z.number().int(),
  draws: z.number().int(),
  /** Games played inside the period. */
  recentGames: z.number().int(),
});
export type Standing = z.infer<typeof StandingSchema>;

/**
 * `GET /api/games/club/:clubId/standings`: the club's ranking per discipline, best first, with each player's place
 * and rating `periodDays` ago. Only players with a game of that type are listed. `repaired`: the ratings stored on
 * profiles disagreed with the games and were rewritten by this request, so ratings fetched before it are out of date.
 */
export const StandingsSchema = z.object({
  periodDays: z.number().int(),
  repaired: z.boolean(),
  singles: z.array(StandingSchema),
  doubles: z.array(StandingSchema),
});
export type Standings = z.infer<typeof StandingsSchema>;

export const BadgeIdSchema = z.enum(["regular", "winner", "streak", "giantKiller", "comeback", "clutch", "dominant", "allRounder", "social", "partnership", "peak"]);
export type BadgeId = z.infer<typeof BadgeIdSchema>;
export const BadgeSchema = z.object({
  id: BadgeIdSchema,
  /** Highest tier reached; 0 = not earned yet. */
  level: z.number().int(),
  /** Tier thresholds, lowest first. */
  thresholds: z.array(z.number()),
  /** Where the measure starts: 0, or the starting rating for the rating badge. Progress to the first tier counts from here. */
  start: z.number(),
  /** Where the player stands now on the badge's measure. */
  value: z.number(),
  /** Each tier reached, with the game that reached it. */
  earned: z.array(z.object({ level: z.number().int(), gameId: IdSchema, playedAt: IsoDateTime })),
});
export type Badge = z.infer<typeof BadgeSchema>;
/** `GET /api/games/badges/:playerId`: every badge, earned or not, in a fixed order. */
export const BadgeListSchema = z.array(BadgeSchema);
