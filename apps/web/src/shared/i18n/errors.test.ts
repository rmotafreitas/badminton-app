import { describe, expect, it } from "vitest";
import { ApiError, NetworkError } from "@/app/api";
import { errorText } from "./errors";
import { uiEnUS, uiPtPT } from "./ui";

const pt = (error: unknown) => errorText(error, "pt-PT", uiPtPT.errors);
const en = (error: unknown) => errorText(error, "en-US", uiEnUS.errors);
const api = (status: number, code: string, message: string, retryAfterSeconds?: number) => new ApiError(status, code, message, "req", retryAfterSeconds);

describe("errors in the person's language", () => {
  it("Portuguese: the code picks the text, never the server's English", () => {
    expect(pt(api(422, "score_winBy2", "A set is won by two points (or 30–29)."))).toBe("Um set ganha-se por 2 pontos (ou 30–29).");
    expect(pt(api(409, "email_taken", "Another account already uses this email."))).toBe("Já existe outra conta com este email.");
    expect(pt(api(401, "invalid_credentials", "Wrong email/phone or password."))).toBe("Email/telemóvel ou palavra-passe errados.");
  });

  it("Portuguese: a generic code gets a plain sentence for what happened", () => {
    expect(pt(api(403, "forbidden", "Players can only register games they played in."))).toBe(uiPtPT.errors.denied);
    expect(pt(api(404, "not_found", "Game not found."))).toBe(uiPtPT.errors.gone);
    expect(pt(api(422, "rule_violation", "A note has at most 1000 characters."))).toBe(uiPtPT.errors.refused);
    expect(pt(api(409, "conflict", "This conflicts with the current state."))).toBe(uiPtPT.errors.conflict);
    expect(pt(api(500, "internal", "Something went wrong. Try again in a moment."))).toBe(uiPtPT.errors.server);
  });

  it("Portuguese: a message that names a field keeps the detail", () => {
    expect(pt(api(422, "invalid_value", "Email: not an email address"))).toBe("Valor inválido (Email: not an email address).");
  });

  it("English: the server's message is the specific one, so it is shown as it is", () => {
    expect(en(api(403, "forbidden", "Players can only register games they played in."))).toBe("Players can only register games they played in.");
    expect(en(api(422, "score_draw", "A set needs a winner."))).toBe("A set needs a winner.");
  });

  it("no answer at all, or an answer that isn't ours, never shows raw text in either language", () => {
    expect(pt(new NetworkError())).toBe(uiPtPT.errors.network);
    expect(en(new NetworkError())).toBe(uiEnUS.errors.network);
    expect(en(api(502, "unknown_error", "The request failed (HTTP 502)."))).toBe(uiEnUS.errors.server);
    expect(pt(new Error("boom"))).toBe(uiPtPT.errors.title);
  });

  it("a throttle says how long to wait", () => {
    expect(pt(api(429, "rate_limited", "Too many attempts. Try again later.", 40))).toBe("Demasiadas tentativas. Tenta de novo daqui a 40 s.");
    expect(en(api(429, "rate_limited", "Too many attempts. Try again later.", 600))).toBe("Too many attempts. Try again in 10 min.");
    expect(en(api(429, "rate_limited", "Too many attempts. Try again later."))).toBe(uiEnUS.errors.tooMany);
  });

  it("every code the API raises with a message of its own has a Portuguese text", async () => {
    const { readdirSync, readFileSync, statSync } = await import("node:fs");
    const { join } = await import("node:path");
    const root = join(import.meta.dirname, "../../../../..");
    const files = (dir: string): string[] =>
      readdirSync(dir)
        .filter((entry) => entry !== "node_modules")
        .flatMap((entry) => {
          const full = join(dir, entry);
          return statSync(full).isDirectory() ? files(full) : /(?<!\.test)\.ts$/.test(entry) ? [full] : [];
        });
    const { PT_ERROR_CODES } = await import("./errors");
    const known = new Set(PT_ERROR_CODES);
    // Said by the status alone ("not allowed", "not there", "try again"), or never shown to a person.
    const generic = new Set(["forbidden", "not_found", "conflict", "rule_violation", "bad_request", "csrf_refused", "internal", "rate_limited"]);
    const raised = /new (?:Forbidden|NotFound|Conflict|BusinessRuleViolation|BadRequest|Unauthenticated)\([^;]*?,\s*"([a-z][a-z0-9_]*)"\s*[,)]/gs;
    const problem = /\bcode: "([a-z][a-z0-9_]*)", message:/g;
    const missing = new Set<string>();
    for (const dir of ["packages/domain/src", "packages/application/src", "packages/infrastructure/src", "apps/api/src"]) {
      for (const file of files(join(root, dir))) {
        const source = readFileSync(file, "utf8");
        for (const match of [...source.matchAll(raised), ...source.matchAll(problem)]) {
          const code = match[1] as string;
          if (!known.has(code) && !generic.has(code)) missing.add(code);
        }
      }
    }
    expect([...missing].sort()).toEqual([]);
  });

  it("every Portuguese text is for a code the API can send", async () => {
    // Guards against a typo in a code: each key must appear in the backend's sources.
    const { readdirSync, readFileSync, statSync } = await import("node:fs");
    const { join } = await import("node:path");
    const root = join(import.meta.dirname, "../../../../..");
    const read = (dir: string): string =>
      readdirSync(dir)
        .filter((entry) => entry !== "node_modules")
        .map((entry) => {
          const full = join(dir, entry);
          return statSync(full).isDirectory() ? read(full) : /\.ts$/.test(entry) ? readFileSync(full, "utf8") : "";
        })
        .join("\n");
    const backend = ["packages/domain/src", "packages/application/src", "packages/infrastructure/src", "apps/api/src"].map((d) => read(join(root, d))).join("\n");
    const { PT_ERROR_CODES } = await import("./errors");
    const unknown = PT_ERROR_CODES.filter((code) => !backend.includes(`"${code}"`) && !(code.startsWith("score_") && backend.includes("`score_${")));
    expect(unknown).toEqual([]);
  });
});
