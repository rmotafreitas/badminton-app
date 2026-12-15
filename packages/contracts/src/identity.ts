import { z } from "zod";
import { IdSchema, ImageUrlSchema, IsoDateTime, RoleSchema } from "./common";

/** `POST /api/auth/sign-in/start`: send a magic link or a code. */
export const StartSignInBodySchema = z.discriminatedUnion("provider", [
  z.object({ provider: z.literal("email"), email: z.string().max(254) }),
  z.object({ provider: z.literal("email-code"), email: z.string().max(254) }),
  z.object({ provider: z.literal("phone"), phone: z.string().max(32) }),
]);
export type StartSignInBody = z.infer<typeof StartSignInBodySchema>;
export const StartSignInResponseSchema = z.object({ message: z.string() });

/** `POST /api/auth/sign-in/complete`: verify the credential; the session arrives as an HttpOnly cookie. */
export const CompleteSignInBodySchema = z.discriminatedUnion("provider", [
  z.object({
    provider: z.literal("google"),
    credential: z.string().max(4096).optional(),
    accessToken: z.string().max(4096).optional(),
  }),
  z.object({ provider: z.literal("email"), token: z.string().min(16).max(128) }),
  z.object({ provider: z.literal("email-code"), email: z.string().max(254), code: z.string().min(4).max(8) }),
  z.object({ provider: z.literal("phone"), phone: z.string().max(32), code: z.string().min(4).max(8) }),
  z.object({ provider: z.literal("password"), identifier: z.string().min(1).max(254), password: z.string().min(1).max(256) }),
]);
export type CompleteSignInBody = z.infer<typeof CompleteSignInBodySchema>;

/** The signed-in person, as every page needs it (header, permissions, ratings). Never contains a token. */
export const SessionUserSchema = z.object({
  id: IdSchema,
  name: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  roles: z.array(RoleSchema),
  clubId: IdSchema.nullable(),
  eloSingles: z.number(),
  eloDoubles: z.number(),
  photoUrl: ImageUrlSchema,
});
export type SessionUser = z.infer<typeof SessionUserSchema>;

/**
 * `GET /api/auth/session`: `{ user }` when signed in, `null` when anonymous. Being anonymous is a normal answer
 * (200), not an error, so public pages make no 401 noise.
 */
export const SessionResponseSchema = z.object({ user: SessionUserSchema }).nullable();
export type SessionResponse = z.infer<typeof SessionResponseSchema>;

export const SignInResponseSchema = z.object({ user: SessionUserSchema });

/** `GET /api/users` (system admins). `hasPassword`: false until the person sets one from a set-password link. */
export const UserSummarySchema = SessionUserSchema.omit({ eloSingles: true, eloDoubles: true }).extend({ hasPassword: z.boolean() });
export type UserSummary = z.infer<typeof UserSummarySchema>;
export const UserListSchema = z.array(UserSummarySchema);

// Set-password links and the account's own security.

export const PasswordLinkPurposeSchema = z.enum(["setup", "reset"]);

/** `POST /api/users/:id/password-link`: shown once to the admin, who passes it on. */
export const PasswordLinkSchema = z.object({ url: z.string(), purpose: PasswordLinkPurposeSchema, expiresAt: IsoDateTime });
export type PasswordLinkResponse = z.infer<typeof PasswordLinkSchema>;

const LinkToken = z.string().min(20).max(128);

/** `POST /api/auth/password-link/inspect`: whose account the link is for, before anything is typed. */
export const InspectPasswordLinkBodySchema = z.object({ token: LinkToken });
export const PasswordLinkInfoSchema = z.object({
  name: z.string().nullable(),
  phone: z.string().nullable(),
  purpose: PasswordLinkPurposeSchema,
  expiresAt: IsoDateTime,
});
export type PasswordLinkInfo = z.infer<typeof PasswordLinkInfoSchema>;

/** `POST /api/auth/password-link/use`: sets the password and signs in (the session arrives as a cookie). */
export const UsePasswordLinkBodySchema = z.object({ token: LinkToken, password: z.string().min(1).max(256) });

/** `POST /api/auth/password`: change one's own password (`current` is needed when there is one). */
export const ChangePasswordBodySchema = z.object({ current: z.string().max(256).optional(), next: z.string().min(1).max(256) });
export const ChangePasswordResponseSchema = z.object({ endedSessions: z.number().int().nonnegative() });

export const DeviceSessionSchema = z.object({
  id: IdSchema,
  userAgent: z.string().nullable(),
  createdAt: IsoDateTime,
  lastUsedAt: IsoDateTime.nullable(),
  expiresAt: IsoDateTime,
  current: z.boolean(),
});
export type DeviceSession = z.infer<typeof DeviceSessionSchema>;

/** `GET /api/auth/security`: the account page's password and signed-in devices. */
export const SecuritySchema = z.object({
  hasPassword: z.boolean(),
  passwordSetAt: IsoDateTime.nullable(),
  sessions: z.array(DeviceSessionSchema),
});
export type Security = z.infer<typeof SecuritySchema>;

export const EndedSessionsSchema = z.object({ ended: z.number().int().nonnegative() });
