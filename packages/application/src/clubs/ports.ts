import type { Club, ClubWithMembers } from "@bb/domain";

export interface ClubRepository {
  create(input: { name: string; location: string | null }): Promise<Club>;
  update(id: string, input: { name?: string; location?: string | null }): Promise<Club>;
  findById(id: string): Promise<Club | null>;
  findWithMembers(id: string): Promise<ClubWithMembers | null>;
  listAll(): Promise<Club[]>;
  delete(id: string): Promise<void>;
  countGames(id: string): Promise<number>;
}
