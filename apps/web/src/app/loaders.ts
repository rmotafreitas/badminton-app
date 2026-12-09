import type { EnsureQueryDataOptions, QueryClient, QueryKey } from "@tanstack/react-query";
import { notFound } from "@tanstack/react-router";
import { isApiError } from "./api";

/**
 * Wrap what a route loader awaits in the app's error policy: an API 404 becomes `notFound()` so the not-found page
 * renders inside the layout; everything else (403, 5xx) reaches the route's error component.
 */
export async function routeData<T>(load: Promise<T>): Promise<T> {
  try {
    return await load;
  } catch (error) {
    if (isApiError(error, 404)) throw notFound();
    throw error;
  }
}

/**
 * A query a route can't paint without, under the same error policy. What is cached answers at once. With nothing
 * cached and no connection it fails at once (the error screen says the phone is offline and loads the page when the
 * connection returns): Query's default would park the request until then, and the screen would sit on its skeleton.
 */
export function routeQuery<TQueryFnData, TError, TData, TQueryKey extends QueryKey>(
  queryClient: QueryClient,
  options: EnsureQueryDataOptions<TQueryFnData, TError, TData, TQueryKey>,
): Promise<TData> {
  return routeData(queryClient.ensureQueryData({ ...options, networkMode: "offlineFirst" }));
}
