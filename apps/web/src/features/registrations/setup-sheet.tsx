import type { RegistrationSetup, SeasonBody, SeasonPrice } from "@bb/contracts";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CaretRightIcon, PlusIcon, TrashIcon, XIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { toast } from "sonner";
import { useAppContext } from "@/app/context";
import { ResponsiveSheet } from "@/shared/components/responsive-sheet";
import { useDictionary, useLanguage } from "@/shared/i18n";
import { useErrorMessage } from "@/shared/i18n/errors";
import { fmt } from "@/shared/i18n/ui";
import { formatDate } from "@/shared/lib/format";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/shared/ui/field";
import { Input } from "@/shared/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select";
import { Skeleton } from "@/shared/ui/skeleton";
import { Spinner } from "@/shared/ui/spinner";
import {
  createSeason,
  deleteSeason,
  invalidateRegistrations,
  makeSeasonCurrent,
  registrationKeys,
  registrationSetupQuery,
  saveCategories,
  updateSeason,
} from "./api";
import { useCategoryLabel } from "./categories";
import { PriceList } from "./prices";

type SetupSeason = RegistrationSetup["seasons"][number];
type SetupCategory = RegistrationSetup["categories"][number];

const MAX_CATEGORIES = 6;
const MAX_PRICES = 12;

/**
 * What "Add a season" proposes: the year after the newest one (clubs run calendar-year seasons), never one already
 * past; "2025/2026" style names go on in their own style.
 */
export function nextSeason(latest: Pick<SetupSeason, "name"> | undefined, today = new Date()): Pick<SeasonBody, "name" | "startsOn" | "endsOn"> {
  const pair = latest && /^(\d{4})\s*\/\s*(\d{4})$/.exec(latest.name);
  if (pair) {
    const start = Number(pair[1]) + 1;
    return { name: `${start}/${start + 1}`, startsOn: `${start}-09-01`, endsOn: `${start + 1}-08-31` };
  }
  const year = latest && /^(\d{4})$/.exec(latest.name);
  const y = Math.max(year ? Number(year[1]) + 1 : 0, today.getFullYear());
  return { name: String(y), startsOn: `${y}-01-01`, endsOn: `${y}-12-31` };
}

type PriceRow = { label: string; amount: string; per: SeasonPrice["per"]; quota: boolean };

const parseAmount = (text: string) => {
  const n = Number(text.replace(",", ".").replace(/[^\d.]/g, ""));
  return Number.isFinite(n) ? n : 0;
};

/** One season's name, dates and price list. `season` null: a new one, its prices copied from the current season. */
function SeasonEditor({
  clubId,
  season,
  setup,
  onClose,
  onRenamed,
}: {
  clubId: string;
  season: SetupSeason | null;
  setup: RegistrationSetup;
  onClose: () => void;
  onRenamed: (from: string, to: string) => void;
}) {
  const ui = useDictionary().ui;
  const t = ui.registration;
  const say = useErrorMessage();
  const { api, queryClient } = useAppContext();
  const template = season ?? setup.seasons.find((s) => s.current);
  const [form, setForm] = useState<{ name: string; startsOn: string; endsOn: string; prices: PriceRow[] }>(() => ({
    ...(season ? { name: season.name, startsOn: season.startsOn, endsOn: season.endsOn } : nextSeason(setup.seasons[0])),
    prices: (template?.prices ?? []).map((p) => ({ label: p.label, amount: String(p.amountEuros).replace(".", ","), per: p.per, quota: p.quota })),
  }));
  const body = (): SeasonBody => ({
    name: form.name.trim(),
    startsOn: form.startsOn,
    endsOn: form.endsOn,
    prices: form.prices.map((p) => ({ label: p.label.trim(), amountEuros: parseAmount(p.amount), per: p.per, quota: p.quota })),
  });
  const save = useMutation({
    mutationFn: () => (season ? updateSeason(api, clubId, season.id, body()) : createSeason(api, clubId, body())),
    onSuccess: (saved) => {
      if (season && saved.name !== season.name) onRenamed(season.name, saved.name);
      void queryClient.invalidateQueries({ queryKey: registrationKeys.setup(clubId) });
      invalidateRegistrations(queryClient);
      toast.success(t.seasonSaved);
      onClose();
    },
  });
  const setPrice = (i: number, patch: Partial<PriceRow>) => {
    setForm({
      ...form,
      // One quota: marking a line unmarks the others.
      prices: form.prices.map((p, j) => (j === i ? { ...p, ...patch } : patch.quota ? { ...p, quota: false } : p)),
    });
    if (save.error) save.reset();
  };
  return (
    <ResponsiveSheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={season ? fmt(t.editSeason, { name: season.name }) : t.newSeason}
      footer={
        <Button type="submit" form="season-form" className="h-12 w-full text-base" disabled={save.isPending || !form.name.trim() || form.prices.some((p) => !p.label.trim())}>
          {save.isPending && <Spinner />} {ui.common.save}
        </Button>
      }
    >
      <form
        id="season-form"
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Field>
          <FieldLabel htmlFor="season-name">{t.seasonName}</FieldLabel>
          <Input
            id="season-name"
            className="h-11"
            maxLength={20}
            required
            value={form.name}
            onChange={(e) => {
              setForm({ ...form, name: e.target.value });
              if (save.error) save.reset();
            }}
          />
          <FieldDescription>{t.seasonNameHint}</FieldDescription>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field>
            <FieldLabel htmlFor="season-start">{t.startsOn}</FieldLabel>
            <Input id="season-start" type="date" className="h-11" required value={form.startsOn} onChange={(e) => setForm({ ...form, startsOn: e.target.value })} />
          </Field>
          <Field>
            <FieldLabel htmlFor="season-end">{t.endsOn}</FieldLabel>
            <Input id="season-end" type="date" className="h-11" required value={form.endsOn} onChange={(e) => setForm({ ...form, endsOn: e.target.value })} />
          </Field>
        </div>
        <fieldset className="space-y-3">
          <legend className="text-sm font-medium">{t.prices}</legend>
          <p className="text-sm text-muted-foreground">{t.pricesHint}</p>
          <ul className="space-y-3" data-testid="price-rows">
            {form.prices.map((p, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: rows are only added at the end or removed
              <li key={i} className="space-y-2 rounded-lg border p-3">
                <div className="flex items-center gap-2">
                  <Input
                    aria-label={fmt(t.priceName, { n: i + 1 })}
                    className="h-11"
                    maxLength={60}
                    value={p.label}
                    onChange={(e) => setPrice(i, { label: e.target.value })}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-11 shrink-0"
                    aria-label={fmt(t.removePrice, { n: i + 1 })}
                    onClick={() => setForm({ ...form, prices: form.prices.filter((_, j) => j !== i) })}
                  >
                    <XIcon />
                  </Button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    aria-label={fmt(t.priceAmount, { n: i + 1 })}
                    inputMode="decimal"
                    className="h-11 w-24 text-right tabular-nums"
                    value={p.amount}
                    onChange={(e) => setPrice(i, { amount: e.target.value })}
                  />
                  <span className="text-sm text-muted-foreground">€</span>
                  <Select value={p.per} onValueChange={(per) => setPrice(i, { per: per as PriceRow["per"] })}>
                    <SelectTrigger className="h-11 w-32" aria-label={fmt(t.pricePer, { n: i + 1 })}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="once">{t.once}</SelectItem>
                      <SelectItem value="month">{t.month}</SelectItem>
                      <SelectItem value="year">{t.year}</SelectItem>
                    </SelectContent>
                  </Select>
                  <Button type="button" variant={p.quota ? "default" : "outline"} className="h-11" aria-pressed={p.quota} onClick={() => setPrice(i, { quota: !p.quota })}>
                    {t.isQuota}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
          {form.prices.length < MAX_PRICES && (
            <Button
              type="button"
              variant="outline"
              className="h-11"
              onClick={() => setForm({ ...form, prices: [...form.prices, { label: "", amount: "0", per: "once", quota: false }] })}
            >
              <PlusIcon /> {t.addPrice}
            </Button>
          )}
        </fieldset>
        {save.error && <p className="text-sm text-destructive">{say(save.error)}</p>}
      </form>
    </ResponsiveSheet>
  );
}

function SeasonRow({ clubId, season, onOpen, onDeleted }: { clubId: string; season: SetupSeason; onOpen: () => void; onDeleted: (name: string) => void }) {
  const t = useDictionary().ui.registration;
  const say = useErrorMessage();
  const { lang } = useLanguage();
  const { api, queryClient } = useAppContext();
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: registrationKeys.setup(clubId) });
    invalidateRegistrations(queryClient);
  };
  const current = useMutation({
    mutationFn: () => makeSeasonCurrent(api, clubId, season.id),
    onSuccess: () => {
      refresh();
      toast.success(fmt(t.madeCurrent, { name: season.name }));
    },
    onError: (e) => toast.error(say(e)),
  });
  const remove = useMutation({
    mutationFn: () => deleteSeason(api, clubId, season.id),
    onSuccess: () => {
      refresh();
      onDeleted(season.name);
      toast.success(t.seasonDeleted);
    },
    onError: (e) => toast.error(say(e)),
  });
  const day = (d: string) => formatDate(`${d}T12:00:00`, lang);
  return (
    <li className="flex items-center gap-2 py-2">
      <button type="button" onClick={onOpen} className="tap-target flex min-w-0 flex-1 items-center gap-2 rounded-md py-1 text-left hover:bg-muted/60">
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 font-medium">
            {season.name}
            {season.current && <Badge>{t.currentBadge}</Badge>}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {day(season.startsOn)} – {day(season.endsOn)} · {fmt(t.used, { n: season.registrations })}
          </p>
        </div>
        <CaretRightIcon className="size-4 shrink-0 text-muted-foreground" />
      </button>
      {!season.current && (
        <>
          <Button variant="outline" size="sm" className="h-10 shrink-0" disabled={current.isPending} onClick={() => current.mutate()}>
            {current.isPending && <Spinner />} {t.makeCurrent}
          </Button>
          {season.registrations === 0 && (
            <Button variant="ghost" size="icon" className="size-10 shrink-0 text-destructive" aria-label={t.deleteSeason} disabled={remove.isPending} onClick={() => remove.mutate()}>
              {remove.isPending ? <Spinner /> : <TrashIcon />}
            </Button>
          )}
        </>
      )}
    </li>
  );
}

/** The club's category boxes as an editable list; saved together. A used one can't be removed. */
function CategoriesEditor({ clubId, categories }: { clubId: string; categories: SetupCategory[] }) {
  const ui = useDictionary().ui;
  const t = ui.registration;
  const say = useErrorMessage();
  const label = useCategoryLabel();
  const { api, queryClient } = useAppContext();
  const [rows, setRows] = useState(() => categories.map((c) => ({ code: c.code as string | null, label: label(c), registrations: c.registrations })));
  const original = (code: string | null) => categories.find((c) => c.code === code);
  // A default category whose translated name wasn't touched keeps its stored (Portuguese) name.
  const body = () => rows.map((r) => ({ code: r.code, label: original(r.code) && r.label === label(original(r.code)!) ? original(r.code)!.label : r.label.trim() }));
  const dirty = JSON.stringify(body()) !== JSON.stringify(categories.map((c) => ({ code: c.code, label: c.label })));
  const save = useMutation({
    mutationFn: () => saveCategories(api, clubId, body()),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: registrationKeys.setup(clubId) });
      invalidateRegistrations(queryClient);
      toast.success(t.categoriesSaved);
    },
  });
  return (
    <section className="space-y-3">
      <div>
        <h3 className="font-semibold">{t.categoriesTitle}</h3>
        <p className="text-sm text-muted-foreground">{t.categoriesHint}</p>
      </div>
      <ul className="space-y-2">
        {rows.map((row, i) => (
          <li key={row.code ?? `new-${i}`} className="flex items-center gap-2">
            <Input
              aria-label={fmt(t.categoryName, { n: i + 1 })}
              className="h-11"
              maxLength={24}
              value={row.label}
              onChange={(e) => {
                setRows(rows.map((r, j) => (j === i ? { ...r, label: e.target.value } : r)));
                if (save.error) save.reset();
              }}
            />
            {row.registrations > 0 ? (
              <span className="w-24 shrink-0 text-right text-xs text-muted-foreground">{fmt(t.used, { n: row.registrations })}</span>
            ) : (
              <Button
                variant="ghost"
                size="icon"
                className="size-11 shrink-0"
                aria-label={fmt(t.removeCategory, { name: row.label })}
                disabled={rows.length === 1}
                onClick={() => setRows(rows.filter((_, j) => j !== i))}
              >
                <XIcon />
              </Button>
            )}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        {rows.length < MAX_CATEGORIES && (
          <Button variant="outline" className="h-11" onClick={() => setRows([...rows, { code: null, label: "", registrations: 0 }])}>
            <PlusIcon /> {t.addCategory}
          </Button>
        )}
        {dirty && (
          <Button className="h-11" disabled={save.isPending || rows.some((r) => !r.label.trim())} onClick={() => save.mutate()}>
            {save.isPending && <Spinner />} {ui.common.save}
          </Button>
        )}
      </div>
      {save.error && <p className="text-sm text-destructive">{say(save.error)}</p>}
    </section>
  );
}

/** "Seasons and categories": the club's seasons (fees, which is current) and the boxes of its form. */
export function SetupSheet({
  clubId,
  onClose,
  onRenamed,
  onDeleted,
}: {
  clubId: string;
  onClose: () => void;
  onRenamed: (from: string, to: string) => void;
  onDeleted: (name: string) => void;
}) {
  const t = useDictionary().ui.registration;
  const say = useErrorMessage();
  const { api } = useAppContext();
  const setup = useQuery(registrationSetupQuery(api, clubId));
  const [editing, setEditing] = useState<SetupSeason | "new" | null>(null);
  const data = setup.data;
  const current = data?.seasons.find((s) => s.current);
  return (
    <>
      <ResponsiveSheet open={editing === null} onOpenChange={(o) => !o && onClose()} title={t.setupTitle} description={t.setupHint}>
        {setup.error ? (
          <p className="text-sm text-destructive">{say(setup.error)}</p>
        ) : !data ? (
          <Skeleton className="h-80" />
        ) : (
          <div className="space-y-8">
            <section className="space-y-2">
              <h3 className="font-semibold">{t.seasons}</h3>
              <ul className="divide-y" data-testid="seasons">
                {data.seasons.map((s) => (
                  <SeasonRow key={s.id} clubId={clubId} season={s} onOpen={() => setEditing(s)} onDeleted={onDeleted} />
                ))}
              </ul>
              <Button variant="outline" className="h-11" onClick={() => setEditing("new")}>
                <PlusIcon /> {t.addSeason}
              </Button>
              {current && (
                <div className="space-y-1 pt-2">
                  <h4 className="text-sm font-medium">{fmt(t.pricesTitle, { season: current.name })}</h4>
                  <PriceList prices={current.prices} />
                </div>
              )}
            </section>
            {/* Remounted when the saved list changes, so it starts from what's stored. */}
            <CategoriesEditor key={JSON.stringify(data.categories)} clubId={clubId} categories={data.categories} />
          </div>
        )}
      </ResponsiveSheet>
      {editing && data && (
        <SeasonEditor clubId={clubId} season={editing === "new" ? null : editing} setup={data} onClose={() => setEditing(null)} onRenamed={onRenamed} />
      )}
    </>
  );
}
