import { type ErrorComponentProps, Link, useRouter } from "@tanstack/react-router";
import { useQueryErrorResetBoundary } from "@tanstack/react-query";
import { CompassIcon, LockIcon, WarningCircleIcon, WifiSlashIcon } from "@phosphor-icons/react";
import { useEffect } from "react";
import { isApiError, NetworkError } from "@/app/api";
import { codeLoadFailed, reloadForMissingCode } from "@/app/service-worker";
import { useOnline } from "@/shared/hooks/use-online";
import { useDictionary } from "@/shared/i18n";
import { Button } from "@/shared/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/shared/ui/empty";
import { Skeleton } from "@/shared/ui/skeleton";

/** Shown while a route's loader waits longer than `pendingMs`: the page's rough shape, not a spinner. */
export function PendingFallback() {
  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 p-4 md:p-8" aria-busy="true">
      <div className="space-y-2">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-28 rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-72 rounded-xl" />
    </div>
  );
}

/**
 * A route that could not load. Without a connection that is no fault: the screen (its code or its data) simply isn't
 * on this phone yet, so it says that. When the connection returns it loads by itself: the root re-runs the loaders,
 * and a screen whose code is missing gets a fresh page.
 */
export function ErrorFallback({ error }: ErrorComponentProps) {
  const dict = useDictionary().ui;
  const router = useRouter();
  const { reset } = useQueryErrorResetBoundary();
  const online = useOnline();
  const forbidden = isApiError(error, 403);
  // An answer from the server is never "you're offline", whatever the connection did since.
  const offline = !online && !isApiError(error);
  // Data that could not be fetched is asked for again. Anything else, once a screen's code failed to load in this
  // page, is that code missing: only loading the page again fetches it.
  const missingCode = codeLoadFailed() && !isApiError(error) && !(error instanceof NetworkError);
  const retry = () => {
    if (missingCode && navigator.onLine) return window.location.reload();
    reset();
    void router.invalidate();
  };
  // The connection is back (the root asks every loader again, which is all a screen missing its data needs). Never
  // under someone who opened a sheet meanwhile, a score half entered: "Try again" is there for them.
  useEffect(() => {
    if (online && missingCode && !document.querySelector('[role="dialog"]')) reloadForMissingCode();
  }, [online, missingCode]);
  const [Glyph, title, body] = forbidden
    ? [LockIcon, dict.errors.forbiddenTitle, dict.errors.forbiddenBody]
    : offline
      ? [WifiSlashIcon, dict.errors.offlineTitle, dict.errors.offlineBody]
      : [WarningCircleIcon, dict.errors.title, dict.errors.body];
  return (
    <Empty className="m-4 min-h-[60vh] md:m-8">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Glyph />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{body}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="flex-row justify-center gap-2">
        {!forbidden && <Button onClick={retry}>{dict.common.retry}</Button>}
        <Button variant="outline" asChild>
          <Link to="/dashboard">{dict.errors.goHome}</Link>
        </Button>
      </EmptyContent>
    </Empty>
  );
}

export function NotFoundFallback() {
  const dict = useDictionary().ui;
  return (
    <Empty className="m-4 min-h-[60vh] md:m-8">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <CompassIcon />
        </EmptyMedia>
        <EmptyTitle>{dict.errors.notFoundTitle}</EmptyTitle>
        <EmptyDescription>{dict.errors.notFoundBody}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" asChild>
          <Link to="/dashboard">{dict.errors.goHome}</Link>
        </Button>
      </EmptyContent>
    </Empty>
  );
}
