import type {
  AuditLog,
  NewAuditEvent,
  ClubRepository,
  BackupDocument,
  BackupSource,
  GameChanges,
  GameRepository,
  ImageFieldsOf,
  ImageOwner,
  ImageProcessor,
  ImageSlotRepository,
  NewGame,
  NewRallySession,
  ObjectStorage,
  OrphanedObjectRepository,
  PasswordLinkRepository,
  PlayerDirectory,
  ProfileChanges,
  ProfileRepository,
  RallySessionPatch,
  RallySessionRepository,
  RateLimiter,
  Secrets,
  SessionRepository,
  SignInChallenge,
  SignInChallengeRepository,
  SignInMessenger,
  StoredSession,
  TrainingReviewRepository,
  UserRepository,
} from "@bb/application";
import { normalizePhone } from "@bb/application";
import type { Infrastructure } from "@bb/bootstrap";
import { fakeRecords } from "./fake-records";
import { fakeMemberDetails, fakeRegistrationForms, fakeRegistrations, fakeRegistrationTables, fakeSeasons } from "./fake-registrations";
import {
  type AuthProvider,
  BusinessRuleViolation,
  type Club,
  DEFAULT_RATING,
  type Game,
  type PasswordLink,
  type PlayerProfile,
  type RallySession,
  type Role,
  type TrainingReview,
  type User,
} from "@bb/domain";

let counter = 0;
/** Deterministic 24-hex ids, like MongoDB ObjectIds. */
export const nextId = (): string => (++counter).toString(16).padStart(24, "0");

export class FakeClock {
  constructor(public current = new Date("2026-11-06T12:00:00Z")) {}
  now = () => new Date(this.current);
  advance(ms: number) {
    this.current = new Date(this.current.getTime() + ms);
  }
}

interface ProfileRow {
  name: string;
  birthday: Date | null;
  sex: string | null;
  bio: string | null;
  photo: string | null;
  photoVersion: string | null;
  banner: string | null;
  bannerVersion: string | null;
  updatedAt: Date;
}

/** One in-memory "database" all fake repositories share, so joins (club roster, game players) behave like Mongo. */
export class FakeStore {
  users = new Map<string, Omit<User, "name" | "photoVersion">>();
  profiles = new Map<string, ProfileRow>();
  authMethods = new Map<string, string>();
  sessions = new Map<string, StoredSession & { tokenHash: string; userAgent?: string | null; createdAt?: Date }>();
  passwordLinks = new Map<string, PasswordLink & { tokenHash: string }>();
  challenges = new Map<string, SignInChallenge & { secretHash: string }>();
  clubs = new Map<string, Club & { picture: string | null; banner: string | null }>();
  games = new Map<string, Game>();
  reviews = new Map<string, TrainingReview>();
  rally = new Map<string, RallySession>();
  sent: { channel: "link" | "email-code" | "sms"; to: string; secret: string }[] = [];
  /** Every rating written with `setRatings`, in order: a test can tell a replay that stored something from one that didn't. */
  ratingWrites: string[] = [];
  storageObjects = new Set<string>();
  deletedObjects: string[] = [];
  /** Bytes written with `ObjectStorage.put`, by key. */
  objects = new Map<string, Uint8Array>();
  /** Makes every storage delete (or every slot write) fail, to exercise the orphan ledger. */
  failDeletes = false;
  failSlotWrites = false;
  orphans = new Map<string, { reason: string; at: Date }>();
  /** Registration details, club form settings and registrations. */
  registration = fakeRegistrationTables();
  /** The audit trail, oldest first. */
  audit: (NewAuditEvent & { id: string })[] = [];
  /** Readiness probe answer (tests flip it to simulate a database outage). */
  healthy = true;

  constructor(readonly clock: FakeClock) {}

  withProfile(u: Omit<User, "name" | "photoVersion">): User {
    const p = this.profiles.get(u.id);
    return { ...u, name: p?.name || null, photoVersion: p?.photoVersion ?? null };
  }

  /** Test helper: a user with a profile, in a club or not. */
  addUser(input: { name?: string; email?: string; phone?: string; roles?: Role[]; clubId?: string | null; passwordHash?: string; isActive?: boolean }): User {
    const id = nextId();
    const now = this.clock.now();
    this.users.set(id, {
      id,
      email: input.email ?? null,
      phone: input.phone ?? null,
      passwordHash: input.passwordHash ?? null,
      roles: input.roles ?? ["PLAYER"],
      eloSingles: DEFAULT_RATING,
      eloDoubles: DEFAULT_RATING,
      isActive: input.isActive ?? true,
      clubId: input.clubId ?? null,
      createdAt: now,
      lastAccess: null,
      passwordSetAt: input.passwordHash ? now : null,
    });
    this.profiles.set(id, {
      name: input.name ?? "",
      birthday: null,
      sex: null,
      bio: null,
      photo: null,
      photoVersion: null,
      banner: null,
      bannerVersion: null,
      updatedAt: now,
    });
    return this.withProfile(this.users.get(id)!);
  }

  addClub(name = "Club"): Club {
    const id = nextId();
    const now = this.clock.now();
    const club = { id, name, location: null, pictureVersion: null, bannerVersion: null, createdAt: now, updatedAt: now, picture: null, banner: null };
    this.clubs.set(id, club);
    return club;
  }
}

export function fakeUsers(store: FakeStore): UserRepository {
  const all = () => [...store.users.values()].map((u) => store.withProfile(u));
  return {
    findById: async (id) => (store.users.has(id) ? store.withProfile(store.users.get(id)!) : null),
    findByIds: async (ids) => all().filter((u) => ids.includes(u.id)),
    findByEmail: async (email) => all().find((u) => u.email === email) ?? null,
    findByPhone: async (phone) => all().find((u) => normalizePhone(u.phone) === phone) ?? null,
    findByAuthMethod: async (provider: AuthProvider, providerId) => {
      const userId = store.authMethods.get(`${provider}:${providerId}`);
      return userId ? store.withProfile(store.users.get(userId)!) : null;
    },
    async create(input) {
      const user = store.addUser({ email: input.email, phone: input.phone, name: input.name });
      store.authMethods.set(`${input.provider}:${input.providerId}`, user.id);
      return user;
    },
    async createInvited(input) {
      return store.addUser({ email: input.email, phone: input.phone, name: input.name, roles: [...input.roles], clubId: input.clubId });
    },
    updateAccount: async (userId, changes) => {
      const row = store.users.get(userId);
      if (row) store.users.set(userId, { ...row, ...changes });
    },
    setPassword: async (userId, passwordHash, at) => {
      const row = store.users.get(userId);
      if (row) store.users.set(userId, { ...row, passwordHash, passwordSetAt: at });
    },
    anonymise: async (userId, name) => {
      const row = store.users.get(userId);
      if (!row) return;
      store.users.set(userId, { ...row, email: null, phone: null, passwordHash: null, passwordSetAt: null, lastAccess: null, isActive: false, roles: ["PLAYER"] });
      for (const [key, id] of store.authMethods) if (id === userId) store.authMethods.delete(key);
      const profile = store.profiles.get(userId);
      store.profiles.set(userId, {
        ...(profile ?? { updatedAt: new Date() }),
        name,
        birthday: null,
        sex: null,
        bio: null,
        photo: null,
        photoVersion: null,
        banner: null,
        bannerVersion: null,
      } as ProfileRow);
    },
    delete: async (userId) => {
      store.users.delete(userId);
      store.profiles.delete(userId);
      for (const [key, id] of store.authMethods) if (id === userId) store.authMethods.delete(key);
      for (const s of [...store.sessions.values()]) if (s.userId === userId) store.sessions.delete(s.id);
      for (const l of [...store.passwordLinks.values()]) if (l.userId === userId) store.passwordLinks.delete(l.id);
      for (const r of [...store.reviews.values()]) if (r.userId === userId) store.reviews.delete(r.id);
      store.registration.details.delete(userId);
      for (const r of [...store.registration.registrations.values()]) if (r.userId === userId) store.registration.registrations.delete(r.id);
    },
    touch: async (userId, at) => {
      const row = store.users.get(userId);
      if (row) store.users.set(userId, { ...row, lastAccess: at });
    },
    linkAuthMethod: async (userId, provider, providerId) => {
      store.authMethods.set(`${provider}:${providerId}`, userId);
    },
    setClub: async (userId, clubId) => {
      store.users.set(userId, { ...store.users.get(userId)!, clubId });
    },
    clearClub: async (clubId) => {
      for (const u of store.users.values()) if (u.clubId === clubId) store.users.set(u.id, { ...u, clubId: null });
    },
    listAll: async () => all(),
    listByClub: async (clubId) => all().filter((u) => u.clubId === clubId),
    setRoles: async (userId, roles) => {
      store.users.set(userId, { ...store.users.get(userId)!, roles: [...roles] });
    },
    setRatings: async (updates) => {
      for (const u of updates) {
        store.ratingWrites.push(u.userId);
        const row = store.users.get(u.userId);
        if (row) store.users.set(u.userId, { ...row, eloSingles: u.eloSingles ?? row.eloSingles, eloDoubles: u.eloDoubles ?? row.eloDoubles });
      }
    },
  };
}

export function fakeSessions(store: FakeStore): SessionRepository {
  return {
    async create(input) {
      const session = {
        id: nextId(),
        userId: input.userId,
        expiresAt: input.expiresAt,
        tokenHash: input.tokenHash,
        userAgent: input.userAgent,
        createdAt: store.clock.now(),
        lastUsedAt: null,
      };
      store.sessions.set(session.id, session);
      return session;
    },
    touch: async (id, at) => {
      const s = store.sessions.get(id);
      if (s) store.sessions.set(id, { ...s, lastUsedAt: at });
    },
    listForUser: async (userId) =>
      [...store.sessions.values()]
        .filter((s) => s.userId === userId)
        .map((s) => ({ id: s.id, userId: s.userId, expiresAt: s.expiresAt, lastUsedAt: s.lastUsedAt ?? null, userAgent: s.userAgent ?? null, createdAt: s.createdAt ?? store.clock.now() }))
        .reverse(),
    deleteForUser: async (userId, exceptId) => {
      let n = 0;
      for (const s of [...store.sessions.values()]) if (s.userId === userId && s.id !== exceptId && store.sessions.delete(s.id)) n++;
      return n;
    },
    deleteAll: async (exceptId) => {
      let n = 0;
      for (const s of [...store.sessions.values()]) if (s.id !== exceptId && store.sessions.delete(s.id)) n++;
      return n;
    },
    findByTokenHash: async (hash) => [...store.sessions.values()].find((s) => s.tokenHash === hash) ?? null,
    extend: async (id, expiresAt) => {
      const s = store.sessions.get(id);
      if (s) store.sessions.set(id, { ...s, expiresAt });
    },
    delete: async (id) => {
      store.sessions.delete(id);
    },
    deleteExpired: async (now) => {
      let n = 0;
      for (const s of [...store.sessions.values()]) if (s.expiresAt < now && store.sessions.delete(s.id)) n++;
      return n;
    },
  };
}

export function fakePasswordLinks(store: FakeStore): PasswordLinkRepository {
  const strip = ({ tokenHash: _, ...link }: PasswordLink & { tokenHash: string }): PasswordLink => link;
  return {
    create: async (input) => {
      const link = { id: nextId(), userId: input.userId, purpose: input.purpose, createdById: input.createdById, expiresAt: input.expiresAt, usedAt: null, tokenHash: input.tokenHash };
      store.passwordLinks.set(link.id, link);
      return strip(link);
    },
    findByTokenHash: async (hash) => {
      const link = [...store.passwordLinks.values()].find((l) => l.tokenHash === hash);
      return link ? strip(link) : null;
    },
    consume: async (id, at) => {
      const link = store.passwordLinks.get(id);
      if (!link || link.usedAt) return false;
      store.passwordLinks.set(id, { ...link, usedAt: at });
      return true;
    },
    revokeForUser: async (userId, at) => {
      for (const l of store.passwordLinks.values()) if (l.userId === userId && !l.usedAt) store.passwordLinks.set(l.id, { ...l, usedAt: at });
    },
    deleteExpired: async (now) => {
      let n = 0;
      for (const l of [...store.passwordLinks.values()]) if (l.expiresAt < now && store.passwordLinks.delete(l.id)) n++;
      return n;
    },
  };
}

export function fakeChallenges(store: FakeStore): SignInChallengeRepository {
  return {
    create: async (input) => {
      const id = nextId();
      store.challenges.set(id, { id, kind: input.kind, target: input.target, expiresAt: input.expiresAt, used: false, secretHash: input.secretHash });
    },
    findBySecretHash: async (hash) => [...store.challenges.values()].find((c) => c.secretHash === hash) ?? null,
    consume: async (id) => {
      const c = store.challenges.get(id);
      if (!c || c.used) return false;
      store.challenges.set(id, { ...c, used: true });
      return true;
    },
    deleteExpired: async (now) => {
      let n = 0;
      for (const c of [...store.challenges.values()]) if (c.expiresAt < now && store.challenges.delete(c.id)) n++;
      return n;
    },
  };
}

/** Readable, predictable secrets: tokens and codes are counters, the hash is a prefix. */
export function fakeSecrets(): Secrets {
  let n = 0;
  return {
    token: () => `token-${String(++n).padStart(24, "0")}`,
    numericCode: (digits) => String(123456 + n++).slice(-digits).padStart(digits, "0"),
    hash: (secret) => `hash:${secret}`,
  };
}

export function fakeMessenger(store: FakeStore): SignInMessenger {
  return {
    sendMagicLink: async (to, link) => {
      store.sent.push({ channel: "link", to, secret: new URL(link).searchParams.get("token") ?? "" });
    },
    sendEmailCode: async (to, code) => {
      store.sent.push({ channel: "email-code", to, secret: code });
    },
    sendSmsCode: async (to, code) => {
      store.sent.push({ channel: "sms", to, secret: code });
    },
  };
}

export function fakeLimiter(): RateLimiter & { counts: Map<string, number> } {
  const counts = new Map<string, number>();
  return {
    counts,
    refund: async (key) => {
      counts.set(key, Math.max(0, (counts.get(key) ?? 0) - 1));
    },
    purgeExpired: async () => {
      const n = counts.size;
      counts.clear();
      return n;
    },
    async hit(key, _window, max) {
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      return count <= max ? { allowed: true, retryAfterSeconds: 0 } : { allowed: false, retryAfterSeconds: 60 };
    },
  };
}

export function fakeClubs(store: FakeStore): ClubRepository {
  const strip = ({ picture: _p, banner: _b, ...club }: Club & { picture: string | null; banner: string | null }): Club => club;
  return {
    create: async (input) => {
      const club = store.addClub(input.name);
      store.clubs.set(club.id, { ...store.clubs.get(club.id)!, location: input.location });
      return strip(store.clubs.get(club.id)!);
    },
    update: async (id, input) => {
      const c = store.clubs.get(id)!;
      store.clubs.set(id, { ...c, ...input, updatedAt: store.clock.now() });
      return strip(store.clubs.get(id)!);
    },
    findById: async (id) => (store.clubs.has(id) ? strip(store.clubs.get(id)!) : null),
    findWithMembers: async (id) => {
      const c = store.clubs.get(id);
      if (!c) return null;
      const members = [...store.users.values()]
        .filter((u) => u.clubId === id)
        .map((u) => {
          const full = store.withProfile(u);
          const played = [...store.games.values()].filter((g) => g.clubId === id && (g.team1PlayerIds.includes(u.id) || g.team2PlayerIds.includes(u.id)));
          return {
            id: u.id,
            email: u.email,
            roles: u.roles,
            name: full.name,
            photoVersion: full.photoVersion,
            eloSingles: u.eloSingles,
            eloDoubles: u.eloDoubles,
            singlesGames: played.filter((g) => g.type === "SINGLES").length,
            doublesGames: played.filter((g) => g.type === "DOUBLES").length,
            joinedAt: u.createdAt,
          };
        });
      return { ...strip(c), members };
    },
    listAll: async () => [...store.clubs.values()].map(strip),
    delete: async (id) => {
      store.clubs.delete(id);
    },
    countGames: async (id) => [...store.games.values()].filter((g) => g.clubId === id).length,
  };
}

export function fakeGames(store: FakeStore): GameRepository {
  const involves = (g: Game, id: string) => g.team1PlayerIds.includes(id) || g.team2PlayerIds.includes(id);
  const newest = (a: Game, b: Game) => b.playedAt.getTime() - a.playedAt.getTime();
  return {
    create: async (input: NewGame & { readonly id?: string }) => {
      if (input.id && store.games.has(input.id)) throw new Error("duplicate key: Game._id");
      const game: Game = { ...input, id: input.id ?? nextId(), createdAt: store.clock.now() };
      store.games.set(game.id, game);
      return game;
    },
    findById: async (id) => store.games.get(id) ?? null,
    update: async (id, changes: GameChanges) => {
      const game = { ...store.games.get(id)!, ...changes } as Game;
      store.games.set(id, game);
      return game;
    },
    delete: async (id) => {
      store.games.delete(id);
    },
    listByClub: async (clubId, limit) => [...store.games.values()].filter((g) => g.clubId === clubId).sort(newest).slice(0, limit),
    listNear: async (clubId, near) =>
      [...store.games.values()].filter((g) => g.clubId === clubId && (g.createdAt >= near.registeredSince || (g.playedAt >= near.playedFrom && g.playedAt <= near.playedTo))),
    listAllByClub: async (clubId) => [...store.games.values()].filter((g) => g.clubId === clubId),
    listByPlayer: async (id) => [...store.games.values()].filter((g) => involves(g, id)).sort(newest),
    countForUser: async (id) => [...store.games.values()].filter((g) => involves(g, id) || g.registeredById === id).length,
    listShared: async (a, b) => [...store.games.values()].filter((g) => involves(g, a) && involves(g, b)).sort(newest),
  };
}

export function fakePlayers(store: FakeStore): PlayerDirectory & { calls: number } {
  const directory = {
    calls: 0,
    async findPlayers(ids: readonly string[]) {
      directory.calls++;
      return ids
        .filter((id) => store.users.has(id))
        .map((id) => {
          const u = store.withProfile(store.users.get(id)!);
          return { id, name: u.name, email: u.email, photoVersion: u.photoVersion };
        });
    },
  };
  return directory;
}

export function fakeProfiles(store: FakeStore): ProfileRepository {
  return {
    findPlayer: async (userId): Promise<PlayerProfile | null> => {
      const u = store.users.get(userId);
      const p = store.profiles.get(userId);
      if (!u || !p) return null;
      return {
        userId,
        name: p.name,
        birthday: p.birthday,
        sex: p.sex,
        bio: p.bio,
        photoVersion: p.photoVersion,
        bannerVersion: p.bannerVersion,
        updatedAt: p.updatedAt,
        email: u.email,
        phone: u.phone,
        roles: u.roles,
        clubId: u.clubId,
        eloSingles: u.eloSingles,
        eloDoubles: u.eloDoubles,
        memberSince: u.createdAt,
      };
    },
    update: async (userId, changes: ProfileChanges) => {
      store.profiles.set(userId, { ...store.profiles.get(userId)!, ...changes, updatedAt: store.clock.now() });
    },
  };
}

export function fakeReviews(store: FakeStore): TrainingReviewRepository {
  return {
    upsert: async (input) => {
      const existing = [...store.reviews.values()].find((r) => r.userId === input.userId && r.date === input.date);
      const now = store.clock.now();
      const review: TrainingReview = existing
        ? { ...existing, effort: input.effort, note: input.note, updatedAt: now }
        : { id: nextId(), ...input, createdAt: now, updatedAt: now };
      store.reviews.set(review.id, review);
      return review;
    },
    findById: async (id) => store.reviews.get(id) ?? null,
    findByUserAndDate: async (userId, date) => [...store.reviews.values()].find((r) => r.userId === userId && r.date === date) ?? null,
    listByUser: async (userId, { from, to }) =>
      [...store.reviews.values()]
        .filter((r) => r.userId === userId && (!from || r.date >= from) && (!to || r.date <= to))
        .sort((a, b) => b.date.localeCompare(a.date)),
    delete: async (id) => {
      store.reviews.delete(id);
    },
  };
}

export function fakeRally(store: FakeStore): RallySessionRepository {
  const list = () => [...store.rally.values()].sort((a, b) => b.recordedAt.getTime() - a.recordedAt.getTime());
  return {
    create: async (input: NewRallySession) => {
      const now = store.clock.now();
      const session: RallySession = {
        ...input,
        id: nextId(),
        status: "pending",
        format: null,
        participants: [],
        videoKey: null,
        videoBytes: null,
        videoUploadedAt: null,
        videoExpiresAt: null,
        pinned: false,
        resultKey: null,
        summary: null,
        corrections: null,
        analysisLock: null,
        shareForTraining: false,
        createdAt: now,
        updatedAt: now,
      };
      store.rally.set(session.id, session);
      return session;
    },
    findById: async (id) => store.rally.get(id) ?? null,
    findByClientId: async (ownerId, clientId) => list().find((s) => s.ownerId === ownerId && s.clientId === clientId) ?? null,
    findForUser: async (userId) => list().filter((s) => s.ownerId === userId || s.participants.some((p) => p.userId === userId)),
    findWithParticipant: async (userId) => list().filter((s) => s.participants.some((p) => p.userId === userId)),
    findByGameId: async (gameId) => list().filter((s) => s.gameId === gameId),
    findExpiredVideos: async (now) => list().filter((s) => !s.pinned && s.videoKey && s.videoExpiresAt && s.videoExpiresAt < now),
    update: async (id, patch: RallySessionPatch) => {
      const session = { ...store.rally.get(id)!, ...patch, updatedAt: store.clock.now() } as RallySession;
      store.rally.set(id, session);
      return session;
    },
    acquireLock: async (id, deviceId, until, now) => {
      const s = store.rally.get(id);
      if (!s) return null;
      const lock = s.analysisLock;
      if (lock && lock.until >= now && lock.deviceId !== deviceId) return null;
      const next = { ...s, analysisLock: { deviceId, until } };
      store.rally.set(id, next);
      return next;
    },
    delete: async (id) => {
      store.rally.delete(id);
    },
  };
}

export function fakeStorage(store: FakeStore, configured = true): ObjectStorage {
  return {
    configured,
    presignPut: async (key) => `https://storage.test/${key}?put`,
    presignGet: async (key) => `https://storage.test/${key}?get`,
    put: async (key, bytes) => {
      store.objects.set(key, bytes);
    },
    get: async (key) => store.objects.get(key) ?? null,
    delete: async (key) => {
      if (store.failDeletes) throw new Error("storage is down");
      store.objects.delete(key);
      store.deletedObjects.push(key);
    },
  };
}

/**
 * Pretends to re-encode: keeps the bytes. Bytes starting with "BAD" are unreadable, "GIF8"/"<svg" an unsupported format,
 * "BOMB" too many pixels — the same refusals (and codes) as the real processor.
 */
export const fakeImages: ImageProcessor = {
  async toWebp(bytes) {
    const head = new TextDecoder().decode(bytes.subarray(0, 4));
    if (head.startsWith("BAD")) throw new BusinessRuleViolation("That file isn't an image we can read.", "invalid_image");
    if (head === "<svg") throw new BusinessRuleViolation("Use a JPEG, PNG, WebP, AVIF or GIF image.", "image_unsupported");
    if (head === "BOMB") throw new BusinessRuleViolation("That image has too many pixels. Use a smaller one.", "image_too_large");
    return bytes;
  },
};

/** Image columns of the in-memory profiles and clubs (`picture` is the club's `profilePicture`). */
export function fakeImageSlots(store: FakeStore): ImageSlotRepository {
  type Row = Record<string, unknown>;
  const rowOf = (owner: ImageOwner, id: string): Row | undefined => (owner === "profile" ? store.profiles.get(id) : store.clubs.get(id)) as Row | undefined;
  const save = (owner: ImageOwner, id: string, row: Row) =>
    owner === "profile" ? store.profiles.set(id, row as never) : store.clubs.set(id, row as never);
  const read = (row: Row, field: string) => {
    const value = row[field] as string | null;
    return value ? { value, version: (row[`${field}Version`] as string | null) ?? null } : null;
  };
  return {
    get: async (owner, id, field) => {
      const row = rowOf(owner, id);
      return row ? read(row, field) : undefined;
    },
    replace: async (owner, id, field, expected, next) => {
      if (store.failSlotWrites) throw new Error("database is down");
      const row = rowOf(owner, id);
      if (!row) return false;
      const now = read(row, field);
      const same = !expected ? !now : !!now && (expected.version ? now.version === expected.version : now.value === expected.value);
      if (!same) return false;
      save(owner, id, { ...row, [field]: next?.value ?? null, [`${field}Version`]: next?.version ?? null });
      return true;
    },
    page: async <O extends ImageOwner>(owner: O, field: ImageFieldsOf[O], afterId: string | null, limit: number) => {
      const ids = [...(owner === "profile" ? store.profiles.keys() : store.clubs.keys())].sort();
      return ids
        .filter((id) => !afterId || id > afterId)
        .flatMap((id) => {
          const image = read(rowOf(owner, id)!, field);
          return image ? [{ id, image }] : [];
        })
        .slice(0, limit);
    },
    clubOf: async (owner, id) => {
      if (owner === "club") return store.clubs.has(id) ? id : undefined;
      const user = store.users.get(id);
      return user ? (user.clubId ?? null) : undefined;
    },
    values: async (owner, id) => {
      const row = rowOf(owner, id);
      const fields = owner === "profile" ? ["photo", "banner"] : ["picture", "banner"];
      return row ? fields.flatMap((f) => (row[f] ? [row[f] as string] : [])) : [];
    },
  };
}

export function fakeOrphans(store: FakeStore): OrphanedObjectRepository {
  return {
    record: async (key, reason) => {
      store.orphans.set(key, { reason, at: store.clock.now() });
    },
    oldest: async (limit) => [...store.orphans].sort((a, b) => a[1].at.getTime() - b[1].at.getTime()).slice(0, limit).map(([key]) => key),
    remove: async (key) => {
      store.orphans.delete(key);
    },
  };
}

/** The store's maps as collections. Documents are plain JSON, ids wrapped like Extended JSON. */
export function fakeBackups(store: FakeStore): BackupSource {
  const sources = (): Record<string, Map<string, unknown>> => ({
    User: store.users,
    Profile: store.profiles,
    Club: store.clubs,
    Game: store.games,
    TrainingSessionReview: store.reviews,
    RallySession: store.rally,
    AuthSession: store.sessions,
    PasswordLink: store.passwordLinks,
  });
  return {
    collections: async () => Object.entries(sources()).map(([name, rows]) => ({ name, count: rows.size })),
    page: async (collection, after, maxBytes) => {
      const rows = sources()[collection] ?? new Map();
      const ids = [...rows.keys()].sort().filter((id) => !after || id > after);
      const documents: BackupDocument[] = [];
      let bytes = 0;
      for (const id of ids) {
        const doc = JSON.parse(JSON.stringify({ ...(rows.get(id) as object), id: undefined, _id: { $oid: id } }));
        const size = JSON.stringify(doc).length;
        // More are left (this one), so the page ends after the last one taken.
        if (documents.length > 0 && bytes + size > maxBytes) return { documents, next: (documents.at(-1)!._id as { $oid: string }).$oid };
        documents.push(doc);
        bytes += size;
      }
      return { documents, next: null };
    },
  };
}

export const silentLogger = { info() {}, warn() {}, error() {} };

/** The audit trail in memory (`store.audit`), with the Mongo adapter's scrub. */
export function fakeAuditLog(store: FakeStore): AuditLog {
  return {
    append: async (event) => {
      store.audit.push({ ...event, id: nextId() });
    },
    deleteExpired: async (now) => {
      const before = store.audit.length;
      store.audit = store.audit.filter((e) => e.expiresAt.getTime() >= now.getTime());
      return before - store.audit.length;
    },
    scrub: async (userId) => {
      let changed = 0;
      store.audit = store.audit.map((e) => {
        if (e.subjectId === userId) {
          changed++;
          return { ...e, changes: null, detail: null, ip: null };
        }
        if (e.actorId === userId) {
          changed++;
          return { ...e, ip: null };
        }
        return e;
      });
      return changed;
    },
  };
}

/** A complete in-memory `Infrastructure`: real use cases, no database, no network. */
export function fakeInfrastructure(options: { storageConfigured?: boolean } = {}) {
  const clock = new FakeClock();
  const store = new FakeStore(clock);
  const limiter = fakeLimiter();
  const players = fakePlayers(store);
  const infra: Infrastructure = {
    clock,
    logger: silentLogger,
    health: { database: async () => store.healthy },
    backups: fakeBackups(store),
    limiter,
    secrets: fakeSecrets(),
    passwords: { verify: async (password, hash) => hash === `pw:${password}`, hash: async (password) => `pw:${password}` },
    google: {
      configured: true,
      verifyIdToken: async (credential) => ({ sub: `google-${credential}`, email: `${credential}@gmail.test`, name: "Google User" }),
      verifyAccessToken: async (token) => ({ sub: `google-${token}`, email: `${token}@gmail.test` }),
    },
    messenger: fakeMessenger(store),
    images: fakeImages,
    storage: fakeStorage(store, options.storageConfigured ?? true),
    imageSlots: fakeImageSlots(store),
    orphans: fakeOrphans(store),
    users: fakeUsers(store),
    sessions: fakeSessions(store),
    challenges: fakeChallenges(store),
    passwordLinks: fakePasswordLinks(store),
    clubs: fakeClubs(store),
    games: fakeGames(store),
    players,
    profiles: fakeProfiles(store),
    reviews: fakeReviews(store),
    rally: fakeRally(store),
    records: fakeRecords(store),
    memberDetails: fakeMemberDetails(store, store.registration),
    registrationForms: fakeRegistrationForms(store.registration),
    registrations: fakeRegistrations(store, store.registration),
    seasons: fakeSeasons(store.registration),
    audit: fakeAuditLog(store),
  };
  return { infra, store, clock, limiter, players };
}
