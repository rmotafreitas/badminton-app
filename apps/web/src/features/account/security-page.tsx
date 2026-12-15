import type { DeviceSession } from "@bb/contracts";
import { useMutation, useQuery } from "@tanstack/react-query";
import { DesktopIcon, DeviceMobileIcon, KeyIcon, SignOutIcon } from "@phosphor-icons/react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { useAppContext } from "@/app/context";
import { Page, PageHeader } from "@/shared/components/page-header";
import { ResponsiveSheet } from "@/shared/components/responsive-sheet";
import { useDictionary, useLanguage } from "@/shared/i18n";
import { useErrorMessage } from "@/shared/i18n/errors";
import { fmt } from "@/shared/i18n/ui";
import { formatDate } from "@/shared/lib/format";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/shared/ui/field";
import { Skeleton } from "@/shared/ui/skeleton";
import { Spinner } from "@/shared/ui/spinner";
import { accountKeys, changePassword, endMyOtherSessions, endMySession, securityQuery } from "./api";
import { describeDevice } from "./device";
import { PasswordInput } from "./password-input";

function PasswordSheet({ hasPassword, open, onOpenChange }: { hasPassword: boolean; open: boolean; onOpenChange: (open: boolean) => void }) {
  const ui = useDictionary().ui;
  const dict = ui.access;
  const say = useErrorMessage();
  const { api, queryClient } = useAppContext();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const save = useMutation({
    mutationFn: () => changePassword(api, next, hasPassword ? current : undefined),
    onSuccess: ({ endedSessions }) => {
      toast.success(endedSessions === 0 ? dict.passwordChanged : fmt(endedSessions === 1 ? dict.passwordChangedOne : dict.passwordChangedMany, { n: endedSessions }));
      void queryClient.invalidateQueries({ queryKey: accountKeys.security() });
      onOpenChange(false);
    },
  });
  return (
    <ResponsiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title={hasPassword ? dict.changePassword : dict.setPassword}
      footer={
        <Button type="submit" form="password-form" className="h-12 w-full text-base" disabled={save.isPending || !next || (hasPassword && !current)}>
          {save.isPending && <Spinner />} {ui.common.save}
        </Button>
      }
    >
      <form
        id="password-form"
        className="space-y-5"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (next && (!hasPassword || current)) save.mutate();
        }}
      >
        {hasPassword && (
          <Field>
            <FieldLabel htmlFor="current-password">{dict.currentPassword}</FieldLabel>
            <PasswordInput id="current-password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
          </Field>
        )}
        <Field>
          <FieldLabel htmlFor="next-password">{dict.newPassword}</FieldLabel>
          <PasswordInput
            id="next-password"
            autoComplete="new-password"
            value={next}
            onChange={(e) => {
              setNext(e.target.value);
              if (save.error) save.reset();
            }}
            required
          />
          <FieldDescription>{dict.rules}</FieldDescription>
        </Field>
        {save.error && <p className="text-sm text-destructive">{say(save.error)}</p>}
      </form>
    </ResponsiveSheet>
  );
}

function DeviceRow({ session }: { session: DeviceSession }) {
  const dict = useDictionary().ui.access;
  const say = useErrorMessage();
  const { lang } = useLanguage();
  const { api, queryClient } = useAppContext();
  const end = useMutation({
    mutationFn: () => endMySession(api, session.id),
    onSuccess: () => {
      toast.success(dict.deviceSignedOut);
      void queryClient.invalidateQueries({ queryKey: accountKeys.security() });
    },
    onError: (e) => toast.error(say(e)),
  });
  const name = describeDevice(session.userAgent) ?? dict.unknownDevice;
  const mobile = /iPhone|iPad|Android/.test(session.userAgent ?? "");
  const Icon = mobile ? DeviceMobileIcon : DesktopIcon;
  const used = session.lastUsedAt ?? session.createdAt;
  return (
    <li className="flex items-center gap-3 py-3">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted">
        <Icon className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
          {name}
          {session.current && <Badge variant="secondary">{dict.thisDevice}</Badge>}
        </p>
        <p className="text-xs text-muted-foreground">
          {fmt(dict.lastUsed, { when: formatDate(used, lang, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) })} ·{" "}
          {fmt(dict.signedInOn, { date: formatDate(session.createdAt, lang) })}
        </p>
      </div>
      {!session.current && (
        <Button variant="ghost" size="sm" className="h-10 shrink-0" disabled={end.isPending} onClick={() => end.mutate()}>
          {end.isPending ? <Spinner /> : <SignOutIcon />} <span className="sr-only sm:not-sr-only">{dict.signOutDevice}</span>
        </Button>
      )}
    </li>
  );
}

/** `/account`: the person's own password and signed-in devices. */
export function SecurityPage() {
  const dict = useDictionary().ui.access;
  const say = useErrorMessage();
  const { lang } = useLanguage();
  const { api, queryClient } = useAppContext();
  const security = useQuery(securityQuery(api));
  const [changing, setChanging] = useState(false);
  const endOthers = useMutation({
    mutationFn: () => endMyOtherSessions(api),
    onSuccess: ({ ended }) => {
      toast.success(fmt(ended === 1 ? dict.othersSignedOutOne : dict.othersSignedOutMany, { n: ended }));
      void queryClient.invalidateQueries({ queryKey: accountKeys.security() });
    },
    onError: (e) => toast.error(say(e)),
  });
  const data = security.data;
  const others = data?.sessions.filter((s) => !s.current).length ?? 0;

  return (
    <Page className="max-w-2xl">
      <PageHeader title={dict.pageTitle} description={dict.pageSubtitle} />
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <KeyIcon className="size-5" /> {dict.password}
          </CardTitle>
          <CardDescription>
            {!data ? (
              <Skeleton className="h-4 w-40" />
            ) : data.hasPassword ? (
              data.passwordSetAt ? fmt(dict.passwordSetOn, { date: formatDate(data.passwordSetAt, lang) }) : null
            ) : (
              dict.noPassword
            )}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button className="h-11 w-full sm:w-auto" disabled={!data} onClick={() => setChanging(true)}>
            {data?.hasPassword === false ? dict.setPassword : dict.changePassword}
          </Button>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{dict.devices}</CardTitle>
          <CardDescription>{dict.devicesHint}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {security.error ? (
            <p className="text-sm text-destructive">{say(security.error)}</p>
          ) : !data ? (
            <div className="space-y-3">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : (
            <ul className="divide-y" data-testid="devices">
              {data.sessions.map((s) => (
                <DeviceRow key={s.id} session={s} />
              ))}
            </ul>
          )}
          {data &&
            (others > 0 ? (
              <Button variant="outline" className="h-11 w-full sm:w-auto" disabled={endOthers.isPending} onClick={() => endOthers.mutate()}>
                {endOthers.isPending && <Spinner />} {dict.signOutOthers}
              </Button>
            ) : (
              <p className="text-sm text-muted-foreground">{dict.noOtherDevices}</p>
            ))}
        </CardContent>
      </Card>
      {data && <PasswordSheet key={String(changing)} hasPassword={data.hasPassword} open={changing} onOpenChange={setChanging} />}
    </Page>
  );
}
