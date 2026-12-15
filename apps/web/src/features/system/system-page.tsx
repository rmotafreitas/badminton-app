import type { SystemOverview } from "@bb/contracts";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircleIcon, DownloadSimpleIcon, HardDrivesIcon, PulseIcon, SignOutIcon, WarningCircleIcon } from "@phosphor-icons/react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { useAppContext } from "@/app/context";
import { Page, PageHeader } from "@/shared/components/page-header";
import { useDictionary, useLanguage } from "@/shared/i18n";
import { useErrorMessage } from "@/shared/i18n/errors";
import { fmt } from "@/shared/i18n/ui";
import { ExportAborted, saveFile } from "@/shared/lib/export/collect";
import { formatDate } from "@/shared/lib/format";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/shared/ui/alert-dialog";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card";
import { Progress } from "@/shared/ui/progress";
import { Skeleton } from "@/shared/ui/skeleton";
import { Spinner } from "@/shared/ui/spinner";
import { endAllSessions, fetchBackupPage, systemOverviewQuery } from "./api";
import { backupFileName, collectBackup } from "./backup";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-2.5 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate text-right font-medium">{children}</dd>
    </div>
  );
}

function StatusCard({ overview, loading }: { overview: SystemOverview | undefined; loading: boolean }) {
  const dict = useDictionary().ui.system;
  const { lang } = useLanguage();
  const skew = overview ? Math.round((Date.now() - new Date(overview.serverTime).getTime()) / 60_000) : 0;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <PulseIcon className="size-5" /> {dict.status}
        </CardTitle>
      </CardHeader>
      <CardContent>
        {loading || !overview ? (
          <div className="space-y-3">
            <Skeleton className="h-5 w-full" />
            <Skeleton className="h-5 w-full" />
            <Skeleton className="h-5 w-full" />
          </div>
        ) : (
          <>
            <dl className="divide-y" data-testid="system-status">
              <Row label={dict.database}>
                {overview.database ? (
                  <span className="inline-flex items-center gap-1.5 text-primary">
                    <CheckCircleIcon weight="fill" className="size-4" /> {dict.databaseOk}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-destructive">
                    <WarningCircleIcon weight="fill" className="size-4" /> {dict.databaseDown}
                  </span>
                )}
              </Row>
              <Row label={dict.release}>
                <span className="font-mono">{overview.release ?? dict.unknownRelease}</span>
              </Row>
              <Row label={dict.environment}>{overview.environment}</Row>
              <Row label={dict.serverTime}>
                {formatDate(overview.serverTime, lang, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" })}
              </Row>
            </dl>
            {Math.abs(skew) >= 2 && <p className="pt-2 text-sm text-destructive">{fmt(dict.clockOff, { n: Math.abs(skew) })}</p>}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function BackupCard({ overview }: { overview: SystemOverview | undefined }) {
  const ui = useDictionary().ui;
  const dict = ui.system;
  const say = useErrorMessage();
  const { api } = useAppContext();
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const run = useRef<AbortController | null>(null);
  const busy = progress !== null;

  const start = async () => {
    if (!overview || busy) return;
    const controller = new AbortController();
    run.current = controller;
    setFailed(null);
    const collections = overview.collections.filter((c) => c.backedUp);
    setProgress({ done: 0, total: collections.reduce((n, c) => n + c.count, 0) });
    try {
      const data = await collectBackup({
        collections,
        fetchPage: (name, after, signal) => fetchBackupPage(api, name, after, signal),
        signal: controller.signal,
        onProgress: setProgress,
      });
      const { zipBackup } = await import("./backup-zip");
      const createdAt = new Date();
      saveFile(zipBackup(data, { createdAt, release: overview.release, environment: overview.environment }) as Uint8Array<ArrayBuffer>, backupFileName(createdAt), "application/zip");
      toast.success(fmt(dict.backupDone, { n: data.reduce((n, c) => n + c.documents.length, 0) }));
    } catch (error) {
      if (!(error instanceof ExportAborted)) setFailed(error);
    } finally {
      run.current = null;
      setProgress(null);
    }
  };

  const percent = progress && progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <HardDrivesIcon className="size-5" /> {dict.backup}
        </CardTitle>
        <CardDescription>{dict.backupHint}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">{dict.backupWarning}</p>
        {progress ? (
          <div className="space-y-2" aria-live="polite">
            <div className="flex items-center justify-between text-sm">
              <span className="flex items-center gap-2">
                <Spinner /> {dict.backingUp}
              </span>
              <span className="tabular-nums text-muted-foreground">{fmt(dict.backupProgress, { done: progress.done, total: progress.total })}</span>
            </div>
            <Progress value={percent} />
            <Button variant="outline" className="h-11 w-full sm:w-auto" onClick={() => run.current?.abort()}>
              {ui.common.cancel}
            </Button>
          </div>
        ) : (
          <>
            {failed !== null && (
              <p className="text-sm text-destructive">
                {dict.backupFailed} {say(failed)}
              </p>
            )}
            <Button className="h-12 w-full sm:w-auto" disabled={!overview?.database} onClick={() => void start()}>
              <DownloadSimpleIcon /> {failed !== null ? dict.tryAgain : dict.downloadBackup}
            </Button>
          </>
        )}
        <p className="text-xs text-muted-foreground">{dict.restoreHint}</p>
      </CardContent>
    </Card>
  );
}

function CollectionsCard({ overview }: { overview: SystemOverview | undefined }) {
  const dict = useDictionary().ui.system;
  const { lang } = useLanguage();
  if (!overview?.database) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{dict.collections}</CardTitle>
        <CardDescription>{dict.collectionsHint}</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="divide-y" data-testid="system-collections">
          {overview.collections.map((c) => (
            <li key={c.name} className="flex items-center justify-between gap-3 py-2.5 text-sm">
              <span className="min-w-0 truncate font-mono">{c.name}</span>
              <span className="flex shrink-0 items-center gap-2">
                <span className="tabular-nums">{c.count.toLocaleString(lang)}</span>
                <Badge variant={c.backedUp ? "secondary" : "outline"}>{c.backedUp ? dict.inBackup : dict.notInBackup}</Badge>
              </span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

function EmergencyCard() {
  const ui = useDictionary().ui;
  const dict = ui.system;
  const say = useErrorMessage();
  const { api } = useAppContext();
  const [confirming, setConfirming] = useState(false);
  const end = useMutation({
    mutationFn: () => endAllSessions(api),
    onSuccess: ({ ended }) => {
      toast.success(fmt(dict.endedAll, { n: ended }));
      setConfirming(false);
    },
    onError: (e) => toast.error(say(e)),
  });
  return (
    <Card className="border-destructive/40">
      <CardHeader>
        <CardTitle>{dict.emergency}</CardTitle>
        <CardDescription>{dict.endAllHint}</CardDescription>
      </CardHeader>
      <CardContent>
        <Button variant="outline" className="h-11 w-full border-destructive/50 text-destructive sm:w-auto" onClick={() => setConfirming(true)}>
          <SignOutIcon /> {dict.endAll}
        </Button>
        <AlertDialog open={confirming} onOpenChange={setConfirming}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{dict.endAllTitle}</AlertDialogTitle>
              <AlertDialogDescription>{dict.endAllBody}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{ui.common.cancel}</AlertDialogCancel>
              <AlertDialogAction
                className="bg-destructive text-white hover:bg-destructive/90"
                disabled={end.isPending}
                onClick={(e) => {
                  e.preventDefault();
                  end.mutate();
                }}
              >
                {end.isPending && <Spinner />} {dict.endAll}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </CardContent>
    </Card>
  );
}

/** `/system` (system admins): health, a full backup, and signing everyone out. */
export function SystemPage() {
  const dict = useDictionary().ui.system;
  const say = useErrorMessage();
  const { api } = useAppContext();
  const overview = useQuery(systemOverviewQuery(api));
  return (
    <Page className="max-w-2xl">
      <PageHeader title={dict.pageTitle} description={dict.pageSubtitle} />
      {overview.error && <p className="text-sm text-destructive">{say(overview.error)}</p>}
      <StatusCard overview={overview.data} loading={overview.isPending} />
      <BackupCard overview={overview.data} />
      <CollectionsCard overview={overview.data} />
      <EmergencyCard />
    </Page>
  );
}
