import {
  AnonymiseAccount,
  type AuditLog,
  Auditor,
  AcquireAnalysisLock,
  CompleteSignedUpload,
  DeleteRegistration,
  EraseMyDetails,
  GetRegistrationForm,
  GetRegistrationSheet,
  GetSignedFileUrl,
  ListClubRegistrations,
  type MemberDetailsRepository,
  PrepareRegistration,
  type RegistrationFormRepository,
  type RegistrationRepository,
  type SeasonRepository,
  GetRegistrationSetup,
  CreateSeason,
  UpdateSeason,
  SetCurrentSeason,
  DeleteSeason,
  SaveRegistrationCategories,
  RemoveSignedFile,
  RequestSignedUpload,
  SaveMemberDetails,
  UpdateRegistration,
  UpdateRegistrationForm,
  AddClubMember,
  CreateAccount,
  DataTables,
  ModerateRallySession,
  RemoveTrainingReview,
  DeleteAccount,
  RemoveClubMember,
  type RecordStore,
  SetMemberRoles,
  UpdateClubMember,
  UpdateAccount,
  AssignUserToClub,
  type ClubRepository,
  type Clock,
  CheckReadiness,
  EndAllSessions,
  GetSystemOverview,
  ReadBackupPage,
  type BackupSource,
  ChangeOwnPassword,
  CompleteSignIn,
  CreatePasswordLink,
  EndMyOtherSessions,
  EndMySession,
  EndUserSessions,
  GetMySecurity,
  InspectPasswordLink,
  SignInRevoker,
  UsePasswordLink,
  CompleteVideoUpload,
  CreateClub,
  CreateRallySession,
  DeleteClub,
  DeleteGame,
  DeleteRallySession,
  DeleteTrainingReview,
  GetClub,
  GetGame,
  GetImage,
  IMAGE_FIELDS,
  ImageCleanup,
  type ImageFieldTable,
  type ImageSlotRepository,
  ImageStore,
  MoveImages,
  type OrphanedObjectRepository,
  RemoveImage,
  SetImage,
  SweepOrphanedObjects,
  assertImageStorage,
  GetMyTrainingReview,
  GetProfile,
  GetRallySession,
  GetRallyUsage,
  GetClubStandings,
  GetGameRatings,
  GetRatingHistory,
  GetPlayerBadges,
  GetMyRecap,
  GetResultUrl,
  GetVideoUrl,
  type GameRepository,
  type GoogleVerifier,
  type HealthProbe,
  type ImageProcessor,
  LeaveRallySession,
  ListClubGames,
  ListClubs,
  ListGameRallySessions,
  ListMyRallySessions,
  ListMyTrainingReviews,
  ListPlayerGames,
  ListProfileRallySessions,
  ListSharedGames,
  ListUsers,
  type Logger,
  type ObjectStorage,
  type PasswordHasher,
  type PasswordLinkRepository,
  type PasswordVerifier,
  type PlayerDirectory,
  type ProfileRepository,
  PurgeExpiredCredentials,
  PurgeExpiredVideos,
  RatingService,
  type RallySessionRepository,
  type RateLimiter,
  RegisterGame,
  ReleaseAnalysisLock,
  RequestResultUpload,
  RequestVideoUpload,
  ResolveSession,
  SaveTrainingReview,
  type Secrets,
  type SessionRepository,
  type SignInChallengeRepository,
  type SignInMessenger,
  SignOut,
  StartSignIn,
  SubmitAnalysisResult,
  type TrainingReviewRepository,
  UpdateClub,
  UpdateGame,
  UpdateMyProfile,
  UpdateRallySession,
  type UserRepository,
} from "@bb/application";
import type { Config, SignInProvider } from "@bb/config";
import {
  bcryptPasswords,
  consoleLogger,
  createDatabase,
  createMessenger,
  cryptoSecrets,
  googleVerifier,
  MongoBackupSource,
  PrismaAuditLog,
  MongoRateLimiter,
  mongoHealth,
  PrismaChallengeRepository,
  PrismaPasswordLinkRepository,
  PrismaClubRepository,
  PrismaGameRepository,
  PrismaPlayerDirectory,
  PrismaImageSlotRepository,
  PrismaOrphanedObjectRepository,
  PrismaProfileRepository,
  PrismaMemberDetailsRepository,
  PrismaRecordStore,
  PrismaRegistrationFormRepository,
  PrismaRegistrationRepository,
  PrismaSeasonRepository,
  PrismaRallySessionRepository,
  PrismaSessionRepository,
  PrismaTrainingReviewRepository,
  PrismaUserRepository,
  S3ObjectStorage,
  sharpImageProcessor,
  systemClock,
  unconfiguredStorage,
} from "@bb/infrastructure";

/** Every adapter the use cases need, built once per process. Tests replace any of them through `overrides`. */
export interface Infrastructure {
  readonly clock: Clock;
  readonly logger: Logger;
  readonly health: HealthProbe;
  readonly backups: BackupSource;
  readonly limiter: RateLimiter;
  readonly secrets: Secrets;
  readonly passwords: PasswordVerifier & PasswordHasher;
  readonly google: GoogleVerifier;
  readonly messenger: SignInMessenger;
  readonly images: ImageProcessor;
  readonly storage: ObjectStorage;
  readonly imageSlots: ImageSlotRepository;
  readonly orphans: OrphanedObjectRepository;
  readonly users: UserRepository;
  readonly sessions: SessionRepository;
  readonly challenges: SignInChallengeRepository;
  readonly passwordLinks: PasswordLinkRepository;
  readonly clubs: ClubRepository;
  readonly games: GameRepository;
  readonly players: PlayerDirectory;
  readonly profiles: ProfileRepository;
  readonly reviews: TrainingReviewRepository;
  readonly rally: RallySessionRepository;
  readonly records: RecordStore;
  readonly memberDetails: MemberDetailsRepository;
  readonly registrationForms: RegistrationFormRepository;
  readonly registrations: RegistrationRepository;
  readonly seasons: SeasonRepository;
  readonly audit: AuditLog;
}

export type InfrastructureOverrides = Partial<Infrastructure>;

export interface AppSettings {
  readonly appOrigin: string;
  readonly registrationOpen: boolean;
  /** Undefined: every sign-in method. */
  readonly signInProviders?: readonly SignInProvider[];
  /** Where each image field is stored. Default: `IMAGE_FIELDS`; tests swap backends. */
  readonly imageFields?: ImageFieldTable;
  /** Shown on the Sistema page. */
  readonly environment?: string;
  readonly release?: string | null;
}

export function createInfrastructure(config: Config, overrides: InfrastructureOverrides = {}): Infrastructure {
  const db = createDatabase(config.databaseUrl);
  const logger = overrides.logger ?? consoleLogger({ service: "api" });
  return {
    clock: systemClock,
    logger,
    health: mongoHealth(db),
    backups: new MongoBackupSource(db),
    limiter: new MongoRateLimiter(db),
    secrets: cryptoSecrets,
    passwords: bcryptPasswords,
    google: googleVerifier(config.googleClientId),
    messenger: createMessenger(
      { smtp: config.smtp, twilio: config.twilio, logInsteadOfSend: config.environment !== "production" },
      logger,
    ),
    images: sharpImageProcessor,
    storage: config.s3 ? new S3ObjectStorage(config.s3) : unconfiguredStorage,
    imageSlots: new PrismaImageSlotRepository(db),
    orphans: new PrismaOrphanedObjectRepository(db),
    users: new PrismaUserRepository(db),
    sessions: new PrismaSessionRepository(db),
    challenges: new PrismaChallengeRepository(db),
    passwordLinks: new PrismaPasswordLinkRepository(db),
    clubs: new PrismaClubRepository(db),
    games: new PrismaGameRepository(db),
    players: new PrismaPlayerDirectory(db),
    profiles: new PrismaProfileRepository(db),
    reviews: new PrismaTrainingReviewRepository(db),
    rally: new PrismaRallySessionRepository(db),
    records: new PrismaRecordStore(db),
    memberDetails: new PrismaMemberDetailsRepository(db),
    registrationForms: new PrismaRegistrationFormRepository(db),
    registrations: new PrismaRegistrationRepository(db),
    seasons: new PrismaSeasonRepository(db),
    audit: new PrismaAuditLog(db),
    ...overrides,
  };
}

/** Writes the audit trail for the use cases (cheap: one per module is fine). */
const auditor = (infra: Infrastructure) => new Auditor({ log: infra.audit, clock: infra.clock, logger: infra.logger });

/** One factory per bounded context: the use cases, constructed with their adapters. */
export function createIdentityModule(infra: Infrastructure, settings: AppSettings) {
  const enabledProviders = settings.signInProviders ? new Set(settings.signInProviders) : undefined;
  const audit = auditor(infra);
  const common = { users: infra.users, secrets: infra.secrets, limiter: infra.limiter, clock: infra.clock, audit };
  return {
    startSignIn: new StartSignIn({
      ...common,
      challenges: infra.challenges,
      messenger: infra.messenger,
      appOrigin: settings.appOrigin,
      registrationOpen: settings.registrationOpen,
      enabledProviders,
    }),
    completeSignIn: new CompleteSignIn({
      ...common,
      sessions: infra.sessions,
      challenges: infra.challenges,
      google: infra.google,
      passwords: infra.passwords,
      registrationOpen: settings.registrationOpen,
      enabledProviders,
    }),
    resolveSession: new ResolveSession({ sessions: infra.sessions, users: infra.users, secrets: infra.secrets, clock: infra.clock }),
    signOut: new SignOut({ sessions: infra.sessions }),
    purgeExpiredCredentials: new PurgeExpiredCredentials({
      sessions: infra.sessions,
      challenges: infra.challenges,
      passwordLinks: infra.passwordLinks,
      limiter: infra.limiter,
      audit: infra.audit,
      clock: infra.clock,
    }),
    createPasswordLink: new CreatePasswordLink({ ...common, passwordLinks: infra.passwordLinks, appOrigin: settings.appOrigin }),
    inspectPasswordLink: new InspectPasswordLink({ ...common, passwordLinks: infra.passwordLinks }),
    usePasswordLink: new UsePasswordLink({ ...common, passwordLinks: infra.passwordLinks, passwords: infra.passwords, sessions: infra.sessions }),
    changeOwnPassword: new ChangeOwnPassword({ ...common, passwords: infra.passwords, sessions: infra.sessions, passwordLinks: infra.passwordLinks }),
    getMySecurity: new GetMySecurity({ users: infra.users, sessions: infra.sessions, clock: infra.clock }),
    endMySession: new EndMySession({ sessions: infra.sessions }),
    endMyOtherSessions: new EndMyOtherSessions({ sessions: infra.sessions }),
    endUserSessions: new EndUserSessions({ users: infra.users, sessions: infra.sessions, audit }),
    checkReadiness: new CheckReadiness({ health: infra.health }),
    listUsers: new ListUsers({ users: infra.users }),
  };
}

/**
 * Images of every field, in whichever backend the field table says. Refuses to build when a field needs the bucket
 * and none is configured, so the API fails at start instead of on the first upload.
 */
export function createMediaModule(infra: Infrastructure, settings: Pick<AppSettings, "imageFields"> = {}) {
  const fields = settings.imageFields ?? IMAGE_FIELDS;
  assertImageStorage(fields, infra.storage.configured);
  const store = new ImageStore({ storage: infra.storage, orphans: infra.orphans, logger: infra.logger });
  const deps = { slots: infra.imageSlots, store, images: infra.images, limiter: infra.limiter, fields };
  return {
    setImage: new SetImage(deps),
    removeImage: new RemoveImage(deps),
    getImage: new GetImage(deps),
    imageCleanup: new ImageCleanup(deps),
    sweepOrphanedObjects: new SweepOrphanedObjects({ orphans: infra.orphans, storage: infra.storage }),
    moveImages: new MoveImages({ ...deps, storage: infra.storage }),
  };
}

type MediaModule = ReturnType<typeof createMediaModule>;

/** Ends someone's sessions and set-password links (deactivation, a new password). */
const signInRevoker = (infra: Infrastructure) =>
  new SignInRevoker({ sessions: infra.sessions, passwordLinks: infra.passwordLinks, clock: infra.clock });

export function createClubsModule(infra: Infrastructure, media: Pick<MediaModule, "imageCleanup">) {
  const deps = {
    clubs: infra.clubs,
    users: infra.users,
    profiles: infra.profiles,
    imageCleanup: media.imageCleanup,
    revoker: signInRevoker(infra),
    audit: auditor(infra),
  };
  return {
    getClub: new GetClub(deps),
    listClubs: new ListClubs(deps),
    createClub: new CreateClub(deps),
    updateClub: new UpdateClub(deps),
    deleteClub: new DeleteClub(deps),
    assignUserToClub: new AssignUserToClub(deps),
    addClubMember: new AddClubMember(deps),
    removeClubMember: new RemoveClubMember(deps),
    setMemberRoles: new SetMemberRoles(deps),
    updateClubMember: new UpdateClubMember(deps),
  };
}

/** Accounts (system admins) and the generic Data screens, which write through the other modules' use cases. */
export function createDataModule(
  infra: Infrastructure,
  modules: Pick<
    ReturnType<typeof createClubsModule> & ReturnType<typeof createGamesModule> & MediaModule,
    | "createClub"
    | "updateClub"
    | "deleteClub"
    | "addClubMember"
    | "removeClubMember"
    | "updateClubMember"
    | "updateGame"
    | "deleteGame"
    | "setImage"
    | "removeImage"
    | "imageCleanup"
  >,
) {
  const accountDeps = {
    users: infra.users,
    clubs: infra.clubs,
    profiles: infra.profiles,
    games: infra.games,
    rally: infra.rally,
    registrations: infra.registrations,
    details: infra.memberDetails,
    storage: infra.storage,
    imageCleanup: modules.imageCleanup,
    revoker: signInRevoker(infra),
    audit: auditor(infra),
  };
  const accounts = {
    createAccount: new CreateAccount(accountDeps),
    updateAccount: new UpdateAccount(accountDeps),
    deleteAccount: new DeleteAccount(accountDeps),
    anonymiseAccount: new AnonymiseAccount(accountDeps),
  };
  const dataTables = new DataTables({
    ...modules,
    ...accounts,
    store: infra.records,
    clock: infra.clock,
    audit: accountDeps.audit,
    sessions: infra.sessions,
    removeTrainingReview: new RemoveTrainingReview({ reviews: infra.reviews }),
    moderateRallySession: new ModerateRallySession({ sessions: infra.rally, users: infra.users, storage: infra.storage, clock: infra.clock }),
  });
  return { ...accounts, dataTables };
}

export function createGamesModule(infra: Infrastructure) {
  const ratings = new RatingService({ games: infra.games, users: infra.users, log: infra.logger });
  const deps = { games: infra.games, users: infra.users, players: infra.players, ratings, clock: infra.clock, audit: auditor(infra) };
  return {
    ratings,
    registerGame: new RegisterGame(deps),
    getGame: new GetGame(deps),
    updateGame: new UpdateGame(deps),
    deleteGame: new DeleteGame(deps),
    listClubGames: new ListClubGames(deps),
    listPlayerGames: new ListPlayerGames(deps),
    listSharedGames: new ListSharedGames(deps),
    getRatingHistory: new GetRatingHistory(deps),
    getGameRatings: new GetGameRatings(deps),
    getClubStandings: new GetClubStandings(deps),
    getPlayerBadges: new GetPlayerBadges(deps),
    getMyRecap: new GetMyRecap({ ...deps, clubs: infra.clubs, profiles: infra.profiles, reviews: infra.reviews }),
  };
}

export function createProfilesModule(infra: Infrastructure) {
  return {
    getProfile: new GetProfile({ profiles: infra.profiles }),
    updateMyProfile: new UpdateMyProfile({ profiles: infra.profiles }),
  };
}

export function createTrainingModule(infra: Infrastructure) {
  const deps = { reviews: infra.reviews };
  return {
    saveTrainingReview: new SaveTrainingReview(deps),
    listMyTrainingReviews: new ListMyTrainingReviews(deps),
    getMyTrainingReview: new GetMyTrainingReview(deps),
    deleteTrainingReview: new DeleteTrainingReview(deps),
  };
}

export function createRallyModule(infra: Infrastructure) {
  const deps = { sessions: infra.rally, users: infra.users, storage: infra.storage, clock: infra.clock };
  return {
    createRallySession: new CreateRallySession(deps),
    listMyRallySessions: new ListMyRallySessions(deps),
    listGameRallySessions: new ListGameRallySessions(deps),
    getRallySession: new GetRallySession(deps),
    updateRallySession: new UpdateRallySession(deps),
    leaveRallySession: new LeaveRallySession(deps),
    deleteRallySession: new DeleteRallySession(deps),
    getRallyUsage: new GetRallyUsage(deps),
    requestVideoUpload: new RequestVideoUpload(deps),
    completeVideoUpload: new CompleteVideoUpload(deps),
    getVideoUrl: new GetVideoUrl(deps),
    acquireAnalysisLock: new AcquireAnalysisLock(deps),
    releaseAnalysisLock: new ReleaseAnalysisLock(deps),
    requestResultUpload: new RequestResultUpload(deps),
    submitAnalysisResult: new SubmitAnalysisResult(deps),
    getResultUrl: new GetResultUrl(deps),
    purgeExpiredVideos: new PurgeExpiredVideos(deps),
    listProfileRallySessions: new ListProfileRallySessions(deps),
  };
}

export function createRegistrationsModule(infra: Infrastructure) {
  const deps = {
    users: infra.users,
    clubs: infra.clubs,
    profiles: infra.profiles,
    details: infra.memberDetails,
    forms: infra.registrationForms,
    seasons: infra.seasons,
    registrations: infra.registrations,
    storage: infra.storage,
    clock: infra.clock,
    audit: auditor(infra),
    limiter: infra.limiter,
  };
  return {
    getRegistrationSheet: new GetRegistrationSheet(deps),
    saveMemberDetails: new SaveMemberDetails(deps),
    eraseMyDetails: new EraseMyDetails(deps),
    prepareRegistration: new PrepareRegistration(deps),
    listClubRegistrations: new ListClubRegistrations(deps),
    updateRegistration: new UpdateRegistration(deps),
    requestSignedUpload: new RequestSignedUpload(deps),
    completeSignedUpload: new CompleteSignedUpload(deps),
    getSignedFileUrl: new GetSignedFileUrl(deps),
    removeSignedFile: new RemoveSignedFile(deps),
    deleteRegistration: new DeleteRegistration(deps),
    getRegistrationForm: new GetRegistrationForm(deps),
    updateRegistrationForm: new UpdateRegistrationForm(deps),
    getRegistrationSetup: new GetRegistrationSetup(deps),
    createSeason: new CreateSeason(deps),
    updateSeason: new UpdateSeason(deps),
    setCurrentSeason: new SetCurrentSeason(deps),
    deleteSeason: new DeleteSeason(deps),
    saveRegistrationCategories: new SaveRegistrationCategories(deps),
  };
}

/** The Sistema page (system admins): health, backups, signing everyone out. */
export function createSystemModule(infra: Infrastructure, settings: Pick<AppSettings, "environment" | "release">) {
  return {
    getSystemOverview: new GetSystemOverview({
      backups: infra.backups,
      health: infra.health,
      clock: infra.clock,
      environment: settings.environment ?? "development",
      release: settings.release ?? null,
    }),
    readBackupPage: new ReadBackupPage({ backups: infra.backups, limiter: infra.limiter, logger: infra.logger, audit: auditor(infra) }),
    endAllSessions: new EndAllSessions({ sessions: infra.sessions, logger: infra.logger, audit: auditor(infra) }),
  };
}

/** Everything the API needs, as one object (`ApiDeps` in apps/api mirrors it). */
export function createModules(infra: Infrastructure, settings: AppSettings) {
  const media = createMediaModule(infra, settings);
  const clubs = createClubsModule(infra, media);
  const games = createGamesModule(infra);
  return {
    ...createIdentityModule(infra, settings),
    ...media,
    ...clubs,
    ...games,
    ...createDataModule(infra, { ...clubs, ...games, ...media }),
    ...createProfilesModule(infra),
    ...createTrainingModule(infra),
    ...createRallyModule(infra),
    ...createRegistrationsModule(infra),
    ...createSystemModule(infra, settings),
  };
}

export type Modules = ReturnType<typeof createModules>;
