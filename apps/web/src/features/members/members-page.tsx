import type { Club, ClubDetail, Role, SessionUser, UserSummary } from "@bb/contracts";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { MagnifyingGlassIcon, PencilSimpleIcon, UserPlusIcon, UsersIcon } from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { useAppContext } from "@/app/context";
import { type LinkTarget, PasswordLinkSheet } from "@/features/account";
import { hasRole } from "@/features/auth";
import { assignUser, ClubDialog, clubQuery, clubsQuery, invalidateClubs } from "@/features/clubs";
import { usersQuery } from "@/features/users";
import { Page, PageHeader } from "@/shared/components/page-header";
import { PlayerAvatar } from "@/shared/components/player-avatar";
import { DisciplineToggle } from "@/shared/components/discipline-toggle";
import { Rating } from "@/shared/components/rating";
import { useDictionary, useLanguage } from "@/shared/i18n";
import { useErrorMessage } from "@/shared/i18n/errors";
import { fmt } from "@/shared/i18n/ui";
import { formatDate } from "@/shared/lib/format";
import { standings, useRankBy } from "@/shared/lib/ranking";
import { normalizeSearch } from "@/shared/lib/search";
import { cn } from "@/shared/lib/utils";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/shared/ui/empty";
import { Input } from "@/shared/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select";
import { Skeleton } from "@/shared/ui/skeleton";
import { Spinner } from "@/shared/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/shared/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/shared/ui/tabs";
import { AddMemberSheet, MemberActions } from "./member-management";

function RoleBadges({ roles }: { roles: Role[] }) {
  const dict = useDictionary().ui;
  return (
    <div className="flex flex-wrap gap-1">
      {roles.map((r) => (
        <Badge key={r} variant={r === "PLAYER" ? "secondary" : "default"} className={r === "PLAYER" ? "" : "bg-primary/12 text-primary hover:bg-primary/12"}>
          {dict.roles[r]}
        </Badge>
      ))}
    </div>
  );
}

function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div className="relative w-full sm:max-w-xs">
      <MagnifyingGlassIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="pl-9" />
    </div>
  );
}

/** The club's roster. Club admins (and system admins) get a ⋯ menu per member: roles, remove. */
function Roster({ club, viewerId, canManage }: { club: ClubDetail; viewerId: string; canManage: boolean }) {
  const members = club.members;
  const dict = useDictionary().ui;
  const { lang } = useLanguage();
  const [query, setQuery] = useState("");
  const [rankBy, setRankBy] = useRankBy(members);
  // Places in the whole club first, the search after: looking someone up doesn't make them number one.
  const rows = useMemo(
    () => standings(members, rankBy).filter(({ member: m }) => normalizeSearch(`${m.name ?? ""} ${m.email ?? ""}`).includes(normalizeSearch(query))),
    [members, rankBy, query],
  );
  const rated = (by: typeof rankBy) => cn("text-right", rankBy !== by && "font-normal text-muted-foreground");
  return (
    <Card className="gap-4">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
        <SearchBox value={query} onChange={setQuery} placeholder={dict.members.search} />
        <DisciplineToggle value={rankBy} onChange={setRankBy} />
      </CardHeader>
      <CardContent className="px-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-8 pl-3 sm:w-10 sm:pl-6">#</TableHead>
              <TableHead>{dict.members.player}</TableHead>
              <TableHead className="hidden md:table-cell">{dict.members.roles}</TableHead>
              <TableHead className={rated("singles")}>{dict.common.singles}</TableHead>
              <TableHead className={cn("pr-3 sm:pr-2", rated("doubles"))}>{dict.common.doubles}</TableHead>
              <TableHead className={canManage ? "hidden text-right lg:table-cell" : "hidden pr-6 text-right lg:table-cell"}>{dict.members.joined}</TableHead>
              {canManage && <TableHead className="w-12 pr-3 sm:pr-4"><span className="sr-only">{dict.members.actions}</span></TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(({ member: m, rank }) => (
              <TableRow key={m.id} className={m.id === viewerId ? "bg-primary/5" : undefined}>
                <TableCell className="tabular pl-3 text-muted-foreground sm:pl-6">{rank ?? "—"}</TableCell>
                {/* A table cell only truncates with a width cap: on a phone the ratings must stay on screen. */}
                <TableCell className="max-w-[10rem] sm:max-w-none">
                  <Link to="/profile/$userId" params={{ userId: m.id }} className="flex items-center gap-3 hover:underline">
                    <PlayerAvatar id={m.id} name={m.name} photoUrl={m.photoUrl} className="size-8" />
                    <div className="min-w-0">
                      <div className="truncate font-medium">{m.name || dict.common.unknownPlayer}</div>
                      {m.email && <div className="truncate text-xs text-muted-foreground">{m.email}</div>}
                    </div>
                  </Link>
                </TableCell>
                <TableCell className="hidden md:table-cell">
                  <RoleBadges roles={m.roles} />
                </TableCell>
                <TableCell className={cn("tabular font-semibold whitespace-nowrap", rated("singles"))}>
                  <Rating value={m.eloSingles} games={m.singlesGames} />
                </TableCell>
                <TableCell className={cn("tabular pr-3 font-semibold whitespace-nowrap sm:pr-2", rated("doubles"))}>
                  <Rating value={m.eloDoubles} games={m.doublesGames} />
                </TableCell>
                <TableCell className={canManage ? "hidden text-right text-muted-foreground lg:table-cell" : "hidden pr-6 text-right text-muted-foreground lg:table-cell"}>
                  {formatDate(m.joinedAt, lang)}
                </TableCell>
                {canManage && (
                  <TableCell className="pr-1 text-right sm:pr-4">
                    <MemberActions club={club} member={m} />
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function AssignCard({ users, clubs }: { users: UserSummary[]; clubs: Club[] }) {
  const dict = useDictionary().ui;
  const say = useErrorMessage();
  const { api, queryClient } = useAppContext();
  const [userId, setUserId] = useState<string>();
  const [clubId, setClubId] = useState<string>();
  const assign = useMutation({
    mutationFn: () => assignUser(api, userId as string, clubId === "none" ? null : (clubId as string)),
    onSuccess: async () => {
      toast.success(dict.members.assigned);
      setUserId(undefined);
      void invalidateClubs(queryClient);
    },
    onError: (e) => toast.error(say(e)),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <UserPlusIcon className="size-4 text-primary" /> {dict.members.assignTitle}
        </CardTitle>
        <CardDescription>{dict.members.assignHint}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 sm:flex-row">
        <Select value={userId} onValueChange={setUserId}>
          <SelectTrigger className="w-full sm:flex-1">
            <SelectValue placeholder={dict.members.user} />
          </SelectTrigger>
          <SelectContent>
            {/* System admins run the platform: they're never in a club. */}
            {users.filter((u) => !u.roles.includes("SYSTEM_ADMIN")).map((u) => (
              <SelectItem key={u.id} value={u.id}>
                {u.name || u.email || u.phone}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={clubId} onValueChange={setClubId}>
          <SelectTrigger className="w-full sm:w-56">
            <SelectValue placeholder={dict.members.clubField} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">{dict.common.noClub}</SelectItem>
            {clubs.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button disabled={!userId || !clubId || assign.isPending} onClick={() => assign.mutate()}>
          {assign.isPending && <Spinner />} {dict.members.assign}
        </Button>
      </CardContent>
    </Card>
  );
}

function AllUsers({ users, clubs }: { users: UserSummary[]; clubs: Club[] }) {
  const dict = useDictionary().ui;
  const [query, setQuery] = useState("");
  const clubName = new Map(clubs.map((c) => [c.id, c.name]));
  const rows = users.filter((u) => normalizeSearch(`${u.name ?? ""} ${u.email ?? ""} ${u.phone ?? ""}`).includes(normalizeSearch(query)));
  return (
    <Card className="gap-4">
      <CardHeader>
        <SearchBox value={query} onChange={setQuery} placeholder={dict.members.search} />
      </CardHeader>
      <CardContent className="px-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-6">{dict.members.player}</TableHead>
              <TableHead className="hidden md:table-cell">{dict.members.roles}</TableHead>
              <TableHead className="pr-6">{dict.members.clubField}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((u) => (
              <TableRow key={u.id}>
                <TableCell className="pl-6">
                  <Link to="/profile/$userId" params={{ userId: u.id }} className="flex items-center gap-3 hover:underline">
                    <PlayerAvatar id={u.id} name={u.name} photoUrl={u.photoUrl} className="size-8" />
                    <div className="min-w-0">
                      <div className="truncate font-medium">{u.name || dict.common.unknownPlayer}</div>
                      <div className="truncate text-xs text-muted-foreground">{u.email ?? u.phone}</div>
                    </div>
                  </Link>
                </TableCell>
                <TableCell className="hidden md:table-cell">
                  <RoleBadges roles={u.roles} />
                </TableCell>
                <TableCell className="pr-6 text-muted-foreground">{u.clubId ? clubName.get(u.clubId) : dict.common.noClub}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

export function MembersPage({ user }: { user: SessionUser }) {
  const dict = useDictionary().ui;
  const { api } = useAppContext();
  const admin = hasRole(user, "SYSTEM_ADMIN");
  const club = useQuery({ ...clubQuery(api, user.clubId ?? ""), enabled: !!user.clubId });
  const users = useQuery({ ...usersQuery(api), enabled: admin });
  const clubs = useQuery({ ...clubsQuery(api), enabled: admin });
  // Club admins manage their own club; system admins can too when they're in one.
  const canManage = !!user.clubId && hasRole(user, "SYSTEM_ADMIN", "CLUB_ADMIN");
  const [adding, setAdding] = useState(false);
  const [linkFor, setLinkFor] = useState<LinkTarget | null>(null);
  const [editingClub, setEditingClub] = useState(false);

  const roster = user.clubId ? (
    club.data ? (
      <Roster club={club.data} viewerId={user.id} canManage={canManage} />
    ) : (
      <Skeleton className="h-96 rounded-xl" />
    )
  ) : (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <UsersIcon />
        </EmptyMedia>
        <EmptyTitle>{dict.dashboard.noClubTitle}</EmptyTitle>
        <EmptyDescription>{dict.dashboard.noClubBody}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );

  return (
    <Page>
      <PageHeader
        title={dict.members.title}
        description={club.data ? fmt(dict.members.subtitle, { club: club.data.name }) : undefined}
        actions={
          canManage &&
          club.data && (
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setEditingClub(true)}>
                <PencilSimpleIcon /> {dict.members.editClub}
              </Button>
              <Button onClick={() => setAdding(true)}>
                <UserPlusIcon /> {dict.members.add}
              </Button>
            </div>
          )
        }
      />
      {club.data && adding && (
        <AddMemberSheet
          club={club.data}
          open
          onOpenChange={setAdding}
          // A new account can't sign in until it has a password: offer its link right away.
          onAdded={(added) => !added.hasPassword && added.phone && setLinkFor({ id: added.id, name: added.name || added.phone })}
        />
      )}
      <PasswordLinkSheet target={linkFor} onClose={() => setLinkFor(null)} />
      {club.data && editingClub && <ClubDialog club={club.data} open onOpenChange={setEditingClub} />}
      {admin ? (
        <>
          {users.data && clubs.data && <AssignCard users={users.data} clubs={clubs.data} />}
          <Tabs defaultValue={user.clubId ? "club" : "all"}>
            <TabsList>
              {user.clubId && <TabsTrigger value="club">{club.data?.name ?? dict.nav.members}</TabsTrigger>}
              <TabsTrigger value="all">{dict.members.allUsers}</TabsTrigger>
            </TabsList>
            <TabsContent value="club">{roster}</TabsContent>
            <TabsContent value="all">{users.data && clubs.data ? <AllUsers users={users.data} clubs={clubs.data} /> : <Skeleton className="h-96 rounded-xl" />}</TabsContent>
          </Tabs>
        </>
      ) : (
        roster
      )}
    </Page>
  );
}
