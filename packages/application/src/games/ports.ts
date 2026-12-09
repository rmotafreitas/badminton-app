import type { Game, GamePlayer, GameSet, GameType } from "@bb/domain";

export interface NewGame {
  readonly type: GameType;
  readonly clubId: string;
  readonly team1PlayerIds: readonly string[];
  readonly team2PlayerIds: readonly string[];
  readonly sets: readonly GameSet[];
  readonly registeredById: string;
  readonly playedAt: Date;
}

export type GameChanges = Partial<Pick<NewGame, "type" | "team1PlayerIds" | "team2PlayerIds" | "sets" | "playedAt">>;

export interface GameRepository {
  /** With an `id` (chosen by the client, so a repeated save is recognised); fails when that id is already taken. */
  create(input: NewGame & { readonly id?: string }): Promise<Game>;
  findById(id: string): Promise<Game | null>;
  update(id: string, changes: GameChanges): Promise<Game>;
  delete(id: string): Promise<void>;
  /** Most recently played first. */
  listByClub(clubId: string, limit: number): Promise<Game[]>;
  /**
   * The club's games that could be the same game entered twice: entered since a moment, or played inside a window
   * (a result saved offline reaches the server long after the other player entered it).
   */
  listNear(clubId: string, near: { readonly registeredSince: Date; readonly playedFrom: Date; readonly playedTo: Date }): Promise<Game[]>;
  /** Every game of the club, for a rating replay. */
  listAllByClub(clubId: string): Promise<Game[]>;
  listByPlayer(userId: string): Promise<Game[]>;
  /** Games the user played in or registered (an account with games can't be deleted). */
  countForUser(userId: string): Promise<number>;
  listShared(userA: string, userB: string): Promise<Game[]>;
}

/** Display data for many players in ONE query (no N+1 per game). */
export interface PlayerDirectory {
  findPlayers(ids: readonly string[]): Promise<GamePlayer[]>;
}
