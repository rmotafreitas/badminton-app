import type { Badge, Club, ClubDetail, Recap, RecapGameRef, Game, Profile, RallySession, SessionUser, Standings, TrainingReview, UserSummary } from "@bb/contracts";
import type { ClubStandings, RecapView } from "@bb/application";
import {
  type Badge as BadgeEntity,
  type Club as ClubEntity,
  type ClubWithMembers,
  type GameWithPlayers,
  gameOutcome,
  type PlayerProfile,
  type RallySession as RallyEntity,
  type TrainingReview as ReviewEntity,
  type User,
} from "@bb/domain";
import { clubImageUrl, profileImageUrl } from "@/http";

/** Domain → contract shapes. Dates become ISO strings; stored images become cacheable URLs. */
const iso = (d: Date) => d.toISOString();

export const presentSessionUser = (u: User): SessionUser => ({
  id: u.id,
  name: u.name,
  email: u.email,
  phone: u.phone,
  roles: [...u.roles],
  clubId: u.clubId,
  eloSingles: u.eloSingles,
  eloDoubles: u.eloDoubles,
  photoUrl: profileImageUrl(u.id, "photo", u.photoVersion),
});

export const presentUserSummary = (u: User): UserSummary => ({
  id: u.id,
  name: u.name,
  email: u.email,
  phone: u.phone,
  roles: [...u.roles],
  clubId: u.clubId,
  photoUrl: profileImageUrl(u.id, "photo", u.photoVersion),
  hasPassword: u.passwordSetAt !== null,
});

export const presentClub = (c: ClubEntity): Club => ({
  id: c.id,
  name: c.name,
  location: c.location,
  pictureUrl: clubImageUrl(c.id, "picture", c.pictureVersion),
  bannerUrl: clubImageUrl(c.id, "banner", c.bannerVersion),
  createdAt: iso(c.createdAt),
  updatedAt: iso(c.updatedAt),
});

export const presentClubDetail = (c: ClubWithMembers): ClubDetail => ({
  ...presentClub(c),
  members: c.members.map((m) => ({
    id: m.id,
    name: m.name,
    email: m.email,
    roles: [...m.roles],
    photoUrl: profileImageUrl(m.id, "photo", m.photoVersion),
    eloSingles: m.eloSingles,
    eloDoubles: m.eloDoubles,
    singlesGames: m.singlesGames,
    doublesGames: m.doublesGames,
    joinedAt: iso(m.joinedAt),
  })),
});

export const presentBadge = (b: BadgeEntity): Badge => ({
  id: b.id,
  level: b.level,
  thresholds: [...b.thresholds],
  start: b.start,
  value: b.value,
  earned: b.earned.map((t) => ({ level: t.level, gameId: t.gameId, playedAt: iso(t.playedAt) })),
});

const presentRef = <T extends { playedAt: Date; sets: readonly (readonly [number, number])[]; partnerIds: readonly string[]; opponentIds: readonly string[] }>(
  g: T,
): Omit<T, "playedAt" | "sets" | "partnerIds" | "opponentIds"> & Pick<RecapGameRef, "playedAt" | "sets" | "partnerIds" | "opponentIds"> => ({
  ...g,
  playedAt: iso(g.playedAt),
  sets: g.sets.map(([a, b]) => [a, b] as [number, number]),
  partnerIds: [...g.partnerIds],
  opponentIds: [...g.opponentIds],
});

export const presentRecap = ({ recap: r, player, club, people }: RecapView): Recap => ({
  period: { kind: r.period.kind, year: r.period.year, month: r.period.kind === "month" ? r.period.month : null },
  final: r.final,
  player: {
    id: player.userId,
    name: player.name,
    photoUrl: profileImageUrl(player.userId, "photo", player.photoVersion),
    bannerUrl: profileImageUrl(player.userId, "banner", player.bannerVersion),
  },
  club: club ? { id: club.id, name: club.name, pictureUrl: clubImageUrl(club.id, "picture", club.pictureVersion) } : null,
  people: people.map((p) => ({ id: p.id, name: p.name, photoUrl: profileImageUrl(p.id, "photo", p.photoVersion) })),
  totals: { ...r.totals },
  previous: { ...r.previous },
  rating: { singles: r.rating.singles, doubles: r.rating.doubles },
  peakRating: r.peakRating,
  months: r.months ? [...r.months] : null,
  bestMonth: r.bestMonth,
  when: { byWeekday: [...r.when.byWeekday], byHour: [...r.when.byHour], weekday: r.when.weekday, timeOfDay: r.when.timeOfDay },
  partners: r.partners.map((p) => ({ ...p })),
  rivals: r.rivals.map((p) => ({ ...p })),
  bestWin: r.bestWin ? presentRef(r.bestWin) : null,
  featured: r.featured ? ("game" in r.featured ? { ...r.featured, game: presentRef(r.featured.game) } : { ...r.featured }) : null,
  longestGame: r.longestGame ? presentRef(r.longestGame) : null,
  closestGame: r.closestGame ? presentRef(r.closestGame) : null,
  playerType: r.playerType,
  training: { ...r.training },
  badges: r.badges.map((b) => ({ ...b })),
  clubStats: r.club
    ? {
        ranks: { singles: r.club.ranks.singles, doubles: r.club.ranks.doubles },
        activity: r.club.activity,
        share: r.club.share,
        totals: r.club.totals,
        mostActive: r.club.mostActive,
        biggestUpset: r.club.biggestUpset ? { ...r.club.biggestUpset, playedAt: iso(r.club.biggestUpset.playedAt) } : null,
      }
    : null,
});

export const presentStandings = (s: ClubStandings): Standings => {
  const rows = (list: ClubStandings["singles"]) =>
    list.map(({ playerId: _playerId, player, ...row }) => ({ ...row, player: { id: player.id, name: player.name, photoUrl: profileImageUrl(player.id, "photo", player.photoVersion) } }));
  return { periodDays: s.periodDays, repaired: s.repaired, singles: rows(s.singles), doubles: rows(s.doubles) };
};

export const presentGame = (g: GameWithPlayers): Game => {
  const player = (p: GameWithPlayers["team1Players"][number]) => ({
    id: p.id,
    name: p.name,
    photoUrl: profileImageUrl(p.id, "photo", p.photoVersion),
  });
  return {
    id: g.id,
    type: g.type,
    clubId: g.clubId,
    team1Players: g.team1Players.map(player),
    team2Players: g.team2Players.map(player),
    sets: g.sets.map((s) => ({ ...s })),
    registeredById: g.registeredById,
    playedAt: iso(g.playedAt),
    createdAt: iso(g.createdAt),
    ...gameOutcome(g.sets),
  };
};

export const presentProfile = (p: PlayerProfile): Profile => ({
  userId: p.userId,
  name: p.name,
  email: p.email,
  phone: p.phone,
  roles: [...p.roles],
  clubId: p.clubId,
  birthday: p.birthday ? iso(p.birthday).slice(0, 10) : null,
  sex: p.sex,
  bio: p.bio,
  photoUrl: profileImageUrl(p.userId, "photo", p.photoVersion),
  bannerUrl: profileImageUrl(p.userId, "banner", p.bannerVersion),
  eloSingles: p.eloSingles,
  eloDoubles: p.eloDoubles,
  memberSince: iso(p.memberSince),
  updatedAt: iso(p.updatedAt),
});

export const presentReview = (r: ReviewEntity): TrainingReview => ({
  id: r.id,
  date: r.date,
  effort: r.effort,
  note: r.note,
  createdAt: iso(r.createdAt),
  updatedAt: iso(r.updatedAt),
});

/**
 * Summary access (club-mates) hides corrections, video and lock state: they see the stats, not the footage.
 * A device that died mid-analysis leaves "analysing" behind; once its lease ran out nobody is analysing it.
 */
export function presentRallySession(s: RallyEntity, access: "full" | "summary", now: Date): RallySession {
  const stale = s.status === "analysing" && (!s.analysisLock || s.analysisLock.until < now);
  const base: RallySession = {
    id: s.id,
    ownerId: s.ownerId,
    title: s.title,
    recordedAt: iso(s.recordedAt),
    durationS: s.durationS,
    status: stale ? "pending" : s.status,
    format: s.format,
    gameId: s.gameId,
    trainingDate: s.trainingDate,
    participants: s.participants.map((p) => ({ ...p })),
    summary: s.summary ?? null,
    access,
    createdAt: iso(s.createdAt),
    updatedAt: iso(s.updatedAt),
  };
  if (access === "summary") return base;
  return {
    ...base,
    clientId: s.clientId,
    hasVideo: !!s.videoKey,
    videoBytes: s.videoBytes,
    videoExpiresAt: s.videoExpiresAt ? iso(s.videoExpiresAt) : null,
    pinned: s.pinned,
    hasResult: !!s.resultKey,
    corrections: s.corrections ?? null,
    analysisLock: s.analysisLock ? { deviceId: s.analysisLock.deviceId, until: iso(s.analysisLock.until) } : null,
    shareForTraining: s.shareForTraining,
  };
}
