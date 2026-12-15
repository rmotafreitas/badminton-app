import { type ClubRegistrationList, DATA_EXPORT_MAX_ROWS, type Registration, type RegistrationForm } from "@bb/contracts";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowSquareOutIcon, CalendarDotsIcon, CaretRightIcon, DownloadSimpleIcon, FileArrowUpIcon, SlidersHorizontalIcon, TrashIcon } from "@phosphor-icons/react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useAppContext } from "@/app/context";
import { ExportButton } from "@/shared/components/export-button";
import { Page, PageHeader } from "@/shared/components/page-header";
import { PlayerAvatar } from "@/shared/components/player-avatar";
import { ResponsiveSheet } from "@/shared/components/responsive-sheet";
import { useDictionary, useLanguage } from "@/shared/i18n";
import { useErrorMessage } from "@/shared/i18n/errors";
import { fmt } from "@/shared/i18n/ui";
import { normalizeSearch } from "@/shared/lib/search";
import { cn } from "@/shared/lib/utils";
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
import { Card, CardContent } from "@/shared/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/shared/ui/field";
import { Input } from "@/shared/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select";
import { Skeleton } from "@/shared/ui/skeleton";
import { Spinner } from "@/shared/ui/spinner";
import { Switch } from "@/shared/ui/switch";
import { Textarea } from "@/shared/ui/textarea";
import {
  clubRegistrationsQuery,
  registrationSetupQuery,
  deleteRegistration,
  invalidateRegistrations,
  memberRegistrationQuery,
  registrationFormQuery,
  registrationKeys,
  removeSignedFile,
  signedFileUrl,
  updateRegistration,
  updateRegistrationForm,
  uploadSignedFile,
} from "./api";
import { useCategoryNames } from "./categories";
import { DetailsSheet } from "./details-sheet";
import { SetupSheet } from "./setup-sheet";
import { CategoryChips, missingCount, useDownloadForm } from "./registration-page";

type Row = ClubRegistrationList["rows"][number];
type Filter = "all" | "none" | "pending" | "received" | "approved";

const statusOf = (r: Registration | null): Exclude<Filter, "all"> => (r ? r.status : "none");

function StatusBadge({ registration }: { registration: Registration | null }) {
  const t = useDictionary().ui.registration;
  const status = statusOf(registration);
  const label = { none: t.badgeNone, pending: t.badgePending, received: t.badgeReceived, approved: t.badgeApproved }[status];
  return (
    <Badge
      variant={status === "approved" ? "default" : "secondary"}
      className={cn(
        status === "received" && "bg-primary/12 text-primary hover:bg-primary/12",
        status === "pending" && "bg-amber-500/15 text-amber-700 hover:bg-amber-500/15 dark:text-amber-300",
      )}
    >
      {label}
    </Badge>
  );
}

/**
 * One member's registration from the club's side: their form, the signed paper, approval, notes. In a past season
 * (`current` false) only that season's registration is shown: printing is for the current one.
 */
function MemberSheet({
  row,
  clubId,
  list,
  season,
  current,
  onClose,
}: {
  row: Row;
  clubId: string;
  list: ClubRegistrationList;
  /** The season asked for (undefined: the current one), as in the list's query key. */
  season: string | undefined;
  current: boolean;
  onClose: () => void;
}) {
  const storageConfigured = list.storageConfigured;
  const dict = useDictionary().ui;
  const say = useErrorMessage();
  const t = dict.registration;
  const { api, queryClient } = useAppContext();
  const sheet = useQuery(memberRegistrationQuery(api, row.member.id));
  const registration = current ? (sheet.data?.registration ?? row.registration) : row.registration;
  const [categories, setCategories] = useState<string[]>([...(registration?.categories ?? [])]);
  const [notes, setNotes] = useState(registration?.notes ?? "");
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const download = useDownloadForm(sheet.data, row.member.id);

  /** Writes the server's answer into the member's sheet and the club list at once. */
  const remember = (updated: Registration | null) => {
    if (current && sheet.data) queryClient.setQueryData(registrationKeys.member(row.member.id), { ...sheet.data, registration: updated });
    queryClient.setQueryData<ClubRegistrationList>(registrationKeys.club(clubId, season), (old) =>
      old && { ...old, rows: old.rows.map((r) => (r.member.id === row.member.id ? { ...r, registration: updated } : r)) },
    );
    invalidateRegistrations(queryClient);
  };
  const update = useMutation({
    mutationFn: (changes: { signedReceived?: boolean; approved?: boolean; notes?: string | null }) => updateRegistration(api, registration!.id, changes),
    onSuccess: (r) => {
      remember(r);
      toast.success(t.updated);
    },
    onError: (e) => toast.error(say(e)),
  });
  const upload = useMutation({
    mutationFn: (file: File) => uploadSignedFile(api, registration!.id, file),
    onSuccess: (r) => {
      remember(r);
      toast.success(t.uploaded);
    },
    onError: (e) => toast.error(say(e)),
  });
  const removeScan = useMutation({ mutationFn: () => removeSignedFile(api, registration!.id), onSuccess: remember, onError: (e) => toast.error(say(e)) });
  const remove = useMutation({
    mutationFn: () => deleteRegistration(api, registration!.id),
    onSuccess: () => {
      remember(null);
      toast.success(t.deleted);
      onClose();
    },
    onError: (e) => toast.error(say(e)),
  });
  const openScan = async () => {
    // Open the tab inside the tap (popup blockers), then point it at the short-lived link.
    const tab = window.open("", "_blank");
    try {
      const { url } = await signedFileUrl(api, registration!.id);
      if (tab) tab.location.href = url;
      else window.location.href = url;
    } catch (e) {
      tab?.close();
      toast.error(say(e));
    }
  };

  const name = row.member.name || row.member.email || dict.common.unknownPlayer;
  const approved = registration?.status === "approved";
  const ticked = approved || !current ? [...(registration?.categories ?? [])] : categories;
  return (
    <>
      <ResponsiveSheet open onOpenChange={(o) => !o && onClose()} title={name} description={registration ? `${t.season} ${registration.season}` : undefined}>
        <div className="space-y-6">
          <section className="space-y-3">
            <h3 className="text-sm font-semibold">{t.categoriesFor}</h3>
            <CategoryChips categories={list.categories} value={ticked} onChange={setCategories} disabled={approved || !current} />
            {current && (
              <div className="flex flex-wrap gap-2">
                <Button className="h-11" disabled={!sheet.data || download.isPending || ticked.length === 0} onClick={() => download.mutate(ticked)}>
                  {download.isPending ? <Spinner /> : <DownloadSimpleIcon />} {registration ? t.downloadFor : t.start}
                </Button>
                <Button variant="outline" className="h-11" disabled={!sheet.data} onClick={() => setEditing(true)}>
                  {t.editDetails}
                </Button>
              </div>
            )}
            {sheet.data && missingCount(sheet.data) > 0 && <p className="text-sm text-muted-foreground">{fmt(t.missing, { count: missingCount(sheet.data) })}</p>}
          </section>

          {registration && (
            <>
              <section className="space-y-4 border-t pt-5">
                <Field orientation="horizontal">
                  <Switch id="reg-received" checked={registration.signedReceived} disabled={update.isPending} onCheckedChange={(v) => update.mutate({ signedReceived: v })} />
                  <div>
                    <FieldLabel htmlFor="reg-received">{t.received}</FieldLabel>
                    <FieldDescription>{t.receivedHint}</FieldDescription>
                  </div>
                </Field>
                <Field orientation="horizontal">
                  <Switch
                    id="reg-approved"
                    checked={approved}
                    disabled={update.isPending || !registration.signedReceived}
                    onCheckedChange={(v) => update.mutate({ approved: v })}
                  />
                  <div>
                    <FieldLabel htmlFor="reg-approved">{t.approved}</FieldLabel>
                    <FieldDescription>{t.approvedHint}</FieldDescription>
                  </div>
                </Field>
              </section>

              <section className="space-y-3 border-t pt-5">
                <h3 className="text-sm font-semibold">{t.scan}</h3>
                {storageConfigured ? (
                  <div className="flex flex-wrap gap-2">
                    <input
                      ref={fileInput}
                      type="file"
                      accept="application/pdf,image/*"
                      className="sr-only"
                      // The visible button opens it; hidden from assistive tech so it isn't announced twice.
                      aria-hidden="true"
                      tabIndex={-1}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (file) upload.mutate(file);
                      }}
                    />
                    <Button variant="outline" className="h-11" disabled={upload.isPending} onClick={() => fileInput.current?.click()}>
                      {upload.isPending ? <Spinner /> : <FileArrowUpIcon />} {upload.isPending ? t.uploading : t.upload}
                    </Button>
                    {registration.hasSignedFile && (
                      <>
                        <Button variant="outline" className="h-11" onClick={openScan}>
                          <ArrowSquareOutIcon /> {t.openScan}
                        </Button>
                        <Button variant="ghost" className="h-11" disabled={removeScan.isPending} onClick={() => removeScan.mutate()}>
                          {t.removeScan}
                        </Button>
                      </>
                    )}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">{t.noStorage}</p>
                )}
              </section>

              <section className="space-y-2 border-t pt-5">
                <FieldLabel htmlFor="reg-notes">{t.notes}</FieldLabel>
                <Textarea id="reg-notes" value={notes} maxLength={500} rows={2} onChange={(e) => setNotes(e.target.value)} />
                {(notes || null) !== (registration.notes || null) && (
                  <Button variant="outline" className="h-10" disabled={update.isPending} onClick={() => update.mutate({ notes: notes.trim() || null })}>
                    {dict.common.save}
                  </Button>
                )}
              </section>

              <Button variant="ghost" className="h-11 text-destructive hover:text-destructive" onClick={() => setConfirmDelete(true)}>
                <TrashIcon /> {t.deleteRegistration}
              </Button>
            </>
          )}
        </div>
      </ResponsiveSheet>
      {editing && sheet.data && <DetailsSheet sheet={sheet.data} userId={row.member.id} onClose={() => setEditing(false)} />}
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{fmt(t.deleteTitle, { name })}</AlertDialogTitle>
            <AlertDialogDescription>{t.deleteBody}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{dict.common.cancel}</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-white hover:bg-destructive/90" onClick={() => remove.mutate()}>
              {dict.common.delete}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** The club's form text: declaration and footer (seasons and fees are in "Seasons and categories"). */
function FormSettingsSheet({ clubId, onClose }: { clubId: string; onClose: () => void }) {
  const dict = useDictionary().ui;
  const say = useErrorMessage();
  const t = dict.registration;
  const { api, queryClient } = useAppContext();
  const current = useQuery(registrationFormQuery(api, clubId));
  const [form, setForm] = useState<RegistrationForm | null>(null);
  const value = form ?? current.data ?? null;
  const save = useMutation({
    mutationFn: () => updateRegistrationForm(api, clubId, value!),
    onSuccess: (saved) => {
      queryClient.setQueryData(registrationKeys.form(clubId), saved);
      invalidateRegistrations(queryClient);
      toast.success(t.formSaved);
      onClose();
    },
  });
  return (
    <ResponsiveSheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={t.formSettings}
      footer={
        <Button type="submit" form="registration-form-settings" className="h-12 w-full text-base" disabled={!value || save.isPending}>
          {save.isPending && <Spinner />} {dict.common.save}
        </Button>
      }
    >
      {value ? (
        <form
          id="registration-form-settings"
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <Field>
            <FieldLabel htmlFor="form-declaration">{t.declaration}</FieldLabel>
            <Textarea id="form-declaration" rows={8} value={value.declaration} maxLength={4000} onChange={(e) => setForm({ ...value, declaration: e.target.value })} />
            <FieldDescription>{t.declarationHint}</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="form-footer">{t.footer}</FieldLabel>
            <Textarea id="form-footer" rows={3} value={value.footer} maxLength={600} onChange={(e) => setForm({ ...value, footer: e.target.value })} />
          </Field>
          {save.error && <p className="text-sm text-destructive">{say(save.error)}</p>}
        </form>
      ) : (
        <Skeleton className="h-80" />
      )}
    </ResponsiveSheet>
  );
}

/** The club admin's season overview: who has handed in the signed form, and who's approved. */
/** `member`: open that member's sheet once the list is here (links from the Data screens). */
export function ClubRegistrationsPage({ clubId, member, clubPicker }: { clubId: string; member?: string; clubPicker?: ReactNode }) {
  const dict = useDictionary().ui;
  const t = dict.registration;
  const lang = useLanguage().lang.startsWith("pt") ? ("pt" as const) : ("en" as const);
  const { api } = useAppContext();
  const [season, setSeason] = useState<string | undefined>(undefined);
  const list = useQuery(clubRegistrationsQuery(api, clubId, season));
  const setup = useQuery(registrationSetupQuery(api, clubId));
  const currentName = setup.data?.seasons.find((s) => s.current)?.name;
  const isCurrent = !season || season === currentName;
  const names = useCategoryNames(list.data?.categories ?? []);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Row | null>(null);
  const [settings, setSettings] = useState(false);
  const [seasons, setSeasons] = useState(false);
  const linked = useRef(false);

  useEffect(() => {
    if (linked.current || !member || !list.data) return;
    linked.current = true;
    const row = list.data.rows.find((r) => r.member.id === member);
    if (row) setOpen(row);
  }, [member, list.data]);

  const rows = (list.data?.rows ?? [])
    .filter((r) => filter === "all" || statusOf(r.registration) === filter)
    .filter((r) => normalizeSearch(`${r.member.name ?? ""} ${r.member.email ?? ""}`).includes(normalizeSearch(query)))
    .sort((a, b) => (a.member.name ?? "").localeCompare(b.member.name ?? ""));
  const count = (f: Filter) => (list.data?.rows ?? []).filter((r) => f === "all" || statusOf(r.registration) === f).length;
  const filters: [Filter, string][] = [
    ["all", t.filterAll],
    ["none", t.filterNone],
    ["pending", t.filterPending],
    ["received", t.filterReceived],
    ["approved", t.filterApproved],
  ];
  const statusText = { none: t.badgeNone, pending: t.badgePending, received: t.badgeReceived, approved: t.badgeApproved };
  // The export is what's on screen: this status and search, already loaded, so it downloads at once.
  const exportHeaders = [t.colName, t.colEmail, t.season, t.colStatus, t.categoriesFor, t.received, t.approved, t.notes];
  const exportPage = async () => ({
    total: rows.length,
    rows: rows.map(({ member: m, registration: r }) => [
      m.name,
      m.email,
      list.data?.season ?? null,
      statusText[statusOf(r)],
      (r && names(r.categories).join(", ")) || null,
      r ? (r.signedReceived ? dict.data.yes : dict.data.no) : null,
      r?.approvedAt ? new Date(r.approvedAt) : null,
      r?.notes ?? null,
    ]),
  });

  return (
    <Page>
      <PageHeader
        title={t.clubTitle}
        description={
          list.data && (
            <>
              {fmt(t.clubSubtitle, { season: list.data.season })} {fmt(t.progress, { done: count("approved"), total: count("all") })}
            </>
          )
        }
        actions={
          <div className="flex gap-2">
            <ExportButton
              name={`registrations-${(list.data?.season ?? "").replace(/[^\w-]+/g, "-")}`}
              title={t.clubTitle}
              headers={exportHeaders}
              fetchPage={exportPage}
              pageSize={Math.max(rows.length, 1)}
              maxRows={DATA_EXPORT_MAX_ROWS}
              lang={lang}
              disabled={!rows.length}
            />
            <Button variant="outline" onClick={() => setSeasons(true)}>
              <CalendarDotsIcon /> {t.setupTitle}
            </Button>
            <Button variant="outline" onClick={() => setSettings(true)}>
              <SlidersHorizontalIcon /> {t.formSettings}
            </Button>
          </div>
        }
      />
      {clubPicker}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        {(setup.data?.seasons.length ?? 0) > 1 && (
          <Select value={season ?? currentName ?? ""} onValueChange={(v) => setSeason(v === currentName ? undefined : v)}>
            <SelectTrigger className="h-10 sm:w-48" aria-label={t.season}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {setup.data?.seasons.map((s) => (
                <SelectItem key={s.id} value={s.name}>
                  {s.current ? fmt(t.seasonCurrent, { name: s.name }) : s.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={dict.members.search} type="search" className="h-10 sm:max-w-xs" />
        <div className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
          {filters.map(([f, label]) => (
            <Button key={f} variant={filter === f ? "default" : "outline"} size="sm" className="h-9 shrink-0" aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {label} <span className="tabular opacity-70">{count(f)}</span>
            </Button>
          ))}
        </div>
      </div>
      <Card className="gap-0 overflow-hidden py-0">
        <CardContent className="divide-y px-0">
          {!list.data
            ? Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="m-3 h-12" />)
            : rows.map((row) => (
                <button key={row.member.id} type="button" onClick={() => setOpen(row)} className="tap-target flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/60 sm:px-6">
                  <PlayerAvatar id={row.member.id} name={row.member.name} photoUrl={row.member.photoUrl} className="size-9" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{row.member.name || row.member.email || dict.common.unknownPlayer}</div>
                    <div className="truncate text-xs text-muted-foreground">
                      {(row.registration && names(row.registration.categories).join(" · ")) || row.member.email}
                    </div>
                  </div>
                  <StatusBadge registration={row.registration} />
                  <CaretRightIcon className="size-4 shrink-0 text-muted-foreground" />
                </button>
              ))}
        </CardContent>
      </Card>
      {open && list.data && (
        <MemberSheet key={open.member.id} row={open} clubId={clubId} list={list.data} season={season} current={isCurrent} onClose={() => setOpen(null)} />
      )}
      {settings && <FormSettingsSheet clubId={clubId} onClose={() => setSettings(false)} />}
      {seasons && (
        <SetupSheet
          clubId={clubId}
          onClose={() => setSeasons(false)}
          onRenamed={(from, to) => season === from && setSeason(to)}
          onDeleted={(name) => season === name && setSeason(undefined)}
        />
      )}
    </Page>
  );
}
