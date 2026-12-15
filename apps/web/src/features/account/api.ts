import type { Role, SessionUser } from "@bb/contracts";
import { queryOptions } from "@tanstack/react-query";
import { type Api, unwrap } from "@/app/api";

export const accountKeys = {
  all: ["account"] as const,
  security: () => [...accountKeys.all, "security"] as const,
  link: (token: string) => [...accountKeys.all, "link", token] as const,
};

/** The account page: password state and signed-in devices. Never persisted (session ids). */
export const securityQuery = (api: Api) =>
  queryOptions({ queryKey: accountKeys.security(), queryFn: async () => unwrap(await api.auth.security.get()), staleTime: 30_000 });

/** Whose account a set-password link is for. Not retried: a dead link stays dead. */
export const passwordLinkQuery = (api: Api, token: string) =>
  queryOptions({
    queryKey: accountKeys.link(token),
    queryFn: async () => unwrap(await api.auth["password-link"].inspect.post({ token })),
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
  });

export const createPasswordLink = async (api: Api, userId: string) => unwrap(await api.users({ id: userId })["password-link"].post());
export const anonymiseAccount = async (api: Api, userId: string) => unwrap(await api.users({ id: userId }).anonymise.post());
export const endUserSessions = async (api: Api, userId: string) => unwrap(await api.users({ id: userId }).sessions.end.post());
export const submitPasswordLink = async (api: Api, token: string, password: string): Promise<SessionUser> =>
  unwrap(await api.auth["password-link"].use.post({ token, password })).user;
export const changePassword = async (api: Api, next: string, current?: string) =>
  unwrap(await api.auth.password.post({ next, ...(current ? { current } : {}) }));
export const endMySession = async (api: Api, sessionId: string) => unwrap(await api.auth.sessions({ id: sessionId }).delete());
export const endMyOtherSessions = async (api: Api) => unwrap(await api.auth.sessions["end-others"].post());

/**
 * Mirrors the server's `canManageAccount` (the server decides; this only hides buttons that would be refused): system
 * admins for anyone, club admins for their own club's members; never oneself, never a system admin from a club.
 */
export function canManageAccount(
  viewer: { id: string; roles: readonly Role[]; clubId: string | null },
  target: { id: string; roles: readonly Role[]; clubId: string | null },
): boolean {
  if (viewer.id === target.id) return false;
  if (viewer.roles.includes("SYSTEM_ADMIN")) return true;
  if (target.roles.includes("SYSTEM_ADMIN")) return false;
  return viewer.roles.includes("CLUB_ADMIN") && !!viewer.clubId && viewer.clubId === target.clubId;
}
