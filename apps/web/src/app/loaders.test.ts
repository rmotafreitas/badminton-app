import { onlineManager, queryOptions } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, NetworkError } from "./api";
import { routeQuery } from "./loaders";
import { createQueryClient } from "./query-client";

const client = () => createQueryClient({ onUnauthenticated: () => undefined });
const setOnline = (online: boolean) => {
  vi.stubGlobal("navigator", { onLine: online });
  onlineManager.setOnline(online);
};

describe("a route's query", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    onlineManager.setOnline(true);
  });

  it("offline with nothing cached fails at once, instead of waiting for the connection", async () => {
    setOnline(false);
    const queryFn = vi.fn(async () => {
      throw new NetworkError();
    });
    const outcome = await Promise.race([
      routeQuery(client(), queryOptions({ queryKey: ["thing"], queryFn })).then(
        () => "loaded",
        (error: unknown) => error,
      ),
      new Promise((resolve) => setTimeout(() => resolve("still waiting"), 2_000)),
    ]);
    expect(outcome).toBeInstanceOf(NetworkError);
    expect(queryFn).toHaveBeenCalledTimes(1);
  });

  it("offline with the data cached answers from the cache", async () => {
    setOnline(false);
    const queryClient = client();
    const options = queryOptions({ queryKey: ["thing"], queryFn: async (): Promise<string> => Promise.reject(new NetworkError()) });
    queryClient.setQueryData(options.queryKey, "cached");
    expect(await routeQuery(queryClient, options)).toBe("cached");
  });

  it("a 404 becomes the router's not-found", async () => {
    setOnline(true);
    const options = queryOptions({ queryKey: ["thing"], queryFn: async () => Promise.reject(new ApiError(404, "not_found", "gone")) });
    await expect(routeQuery(client(), options)).rejects.toMatchObject({ isNotFound: true });
  });
});
