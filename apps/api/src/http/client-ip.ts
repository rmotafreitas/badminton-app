/**
 * The caller's address, for per-address rate limits. Vercel and our nginx overwrite `x-real-ip` / `x-forwarded-for`
 * with the address they saw, so a client can't choose its own. Null when neither is there (tests, a bare local server):
 * the per-address limits are then skipped and the per-account ones still apply.
 */
export function clientIp(request: Request): string | null {
  const real = request.headers.get("x-real-ip")?.trim();
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = real || forwarded;
  return ip && /^[0-9a-fA-F:.]{3,45}$/.test(ip) ? ip : null;
}
