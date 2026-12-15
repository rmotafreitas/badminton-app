import {
  ChangePasswordBodySchema,
  ChangePasswordResponseSchema,
  CompleteSignInBodySchema,
  EndedSessionsSchema,
  ErrorResponseSchema,
  IdParamsSchema,
  InspectPasswordLinkBodySchema,
  PasswordLinkInfoSchema,
  PasswordLinkSchema,
  SecuritySchema,
  SessionResponseSchema,
  SignInResponseSchema,
  StartSignInBodySchema,
  StartSignInResponseSchema,
  UsePasswordLinkBodySchema,
  UserListSchema,
} from "@bb/contracts";
import { Elysia } from "elysia";
import { z } from "zod";
import { type Authentication, appendSetCookie, clearedLegacyCookies, clearedSessionCookie, clientIp, currentRequestId, sessionCookie } from "@/http";
import type { ApiDeps } from "@/modules/deps";
import { presentSessionUser, presentUserSummary } from "@/modules/presenters";

const errors = { 401: ErrorResponseSchema, 403: ErrorResponseSchema, 422: ErrorResponseSchema, 429: ErrorResponseSchema };
const adminErrors = { ...errors, 404: ErrorResponseSchema };
const iso = (d: Date) => d.toISOString();

/** Sign-in, the session query, sign-out, set-password links, the account's own security, and the admin user list. */
export function identityRoutes(auth: Authentication, deps: ApiDeps) {
  return (
    new Elysia({ name: "module.identity" })
      .use(auth)
      // Anonymous is a normal answer (200 null), not an error. A dead cookie was already cleared by the macro.
      .get(
        "/auth/session",
        ({ user, request, set }) => {
          appendSetCookie(set, ...clearedLegacyCookies(request.headers.get("cookie")));
          if (!user) return Response.json(null, { headers: { "cache-control": "private, no-store" } });
          return { user: presentSessionUser(user) };
        },
        { optionalAuth: true, response: { 200: SessionResponseSchema } },
      )
      .post("/auth/sign-in/start", ({ body }) => deps.startSignIn.execute(body), {
        body: StartSignInBodySchema,
        response: { 200: StartSignInResponseSchema, ...errors },
      })
      .post(
        "/auth/sign-in/complete",
        async ({ body, request, set }) => {
          const issued = await deps.completeSignIn.execute(body, {
            userAgent: request.headers.get("user-agent"),
            ip: clientIp(request),
            requestId: currentRequestId(set),
          });
          appendSetCookie(
            set,
            sessionCookie(issued.token, issued.expiresAt, deps.clock.now()),
            ...clearedLegacyCookies(request.headers.get("cookie")),
          );
          return { user: presentSessionUser(issued.user) };
        },
        { body: CompleteSignInBodySchema, response: { 200: SignInResponseSchema, 400: ErrorResponseSchema, ...errors } },
      )
      // Idempotent: signed out already is still 204, and the cookies are cleared either way.
      .post(
        "/auth/sign-out",
        async ({ actor, request, set, status }) => {
          if (actor) await deps.signOut.execute({ sessionId: actor.sessionId });
          appendSetCookie(set, clearedSessionCookie(), ...clearedLegacyCookies(request.headers.get("cookie")));
          return status(204, undefined);
        },
        { optionalAuth: true, response: { 204: z.void() } },
      )
      .get("/users", async ({ actor }) => (await deps.listUsers.execute({ actor })).map(presentUserSummary), {
        auth: true,
        response: { 200: UserListSchema, ...errors },
      })
      // Set-password links: an admin creates one, the person opens it (anonymous) and chooses a password.
      .post(
        "/users/:id/password-link",
        async ({ actor, params }) => {
          const link = await deps.createPasswordLink.execute({ actor, userId: params.id });
          return { url: link.url, purpose: link.purpose, expiresAt: iso(link.expiresAt) };
        },
        { auth: true, params: IdParamsSchema, response: { 200: PasswordLinkSchema, ...adminErrors } },
      )
      .post(
        "/users/:id/sessions/end",
        ({ actor, params }) => deps.endUserSessions.execute({ actor, userId: params.id }),
        { auth: true, params: IdParamsSchema, response: { 200: EndedSessionsSchema, ...adminErrors } },
      )
      // GDPR erasure keeping the account for its games (system admins). Can't be undone.
      .post(
        "/users/:id/anonymise",
        async ({ actor, params, status }) => {
          await deps.anonymiseAccount.execute({ actor, userId: params.id });
          return status(204, undefined);
        },
        { auth: true, params: IdParamsSchema, response: { 204: z.void(), ...adminErrors } },
      )
      .post(
        "/auth/password-link/inspect",
        async ({ body, request }) => {
          const info = await deps.inspectPasswordLink.execute({ token: body.token, ip: clientIp(request) ?? "unknown" });
          return { ...info, expiresAt: iso(info.expiresAt) };
        },
        { body: InspectPasswordLinkBodySchema, response: { 200: PasswordLinkInfoSchema, 404: ErrorResponseSchema, ...errors } },
      )
      .post(
        "/auth/password-link/use",
        async ({ body, request, set }) => {
          const issued = await deps.usePasswordLink.execute(body, {
            ip: clientIp(request) ?? "unknown",
            userAgent: request.headers.get("user-agent"),
            requestId: currentRequestId(set),
          });
          appendSetCookie(set, sessionCookie(issued.token, issued.expiresAt, deps.clock.now()), ...clearedLegacyCookies(request.headers.get("cookie")));
          return { user: presentSessionUser(issued.user) };
        },
        { body: UsePasswordLinkBodySchema, response: { 200: SignInResponseSchema, 404: ErrorResponseSchema, ...errors } },
      )
      // The account's own password and devices.
      .get(
        "/auth/security",
        async ({ actor }) => {
          const security = await deps.getMySecurity.execute({ actor });
          return {
            hasPassword: security.hasPassword,
            passwordSetAt: security.passwordSetAt ? iso(security.passwordSetAt) : null,
            sessions: security.sessions.map((s) => ({
              id: s.id,
              userAgent: s.userAgent,
              createdAt: iso(s.createdAt),
              lastUsedAt: s.lastUsedAt ? iso(s.lastUsedAt) : null,
              expiresAt: iso(s.expiresAt),
              current: s.current,
            })),
          };
        },
        { auth: true, response: { 200: SecuritySchema, ...errors } },
      )
      .post("/auth/password", ({ actor, body }) => deps.changeOwnPassword.execute({ actor, current: body.current, next: body.next }), {
        auth: true,
        body: ChangePasswordBodySchema,
        response: { 200: ChangePasswordResponseSchema, ...errors },
      })
      .post("/auth/sessions/end-others", ({ actor }) => deps.endMyOtherSessions.execute({ actor }), {
        auth: true,
        response: { 200: EndedSessionsSchema, ...errors },
      })
      .delete(
        "/auth/sessions/:id",
        async ({ actor, params, status }) => {
          await deps.endMySession.execute({ actor, sessionId: params.id });
          return status(204, undefined);
        },
        { auth: true, params: IdParamsSchema, response: { 204: z.void(), 404: ErrorResponseSchema, ...errors } },
      )
  );
}
