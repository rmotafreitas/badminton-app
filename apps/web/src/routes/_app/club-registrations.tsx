import { useQuery } from "@tanstack/react-query";
import { createFileRoute, notFound, useNavigate } from "@tanstack/react-router";
import { useAppContext } from "@/app/context";
import { hasRole, requireRole, useSessionUser } from "@/features/auth";
import { clubsQuery } from "@/features/clubs";
import { ClubRegistrationsPage } from "@/features/registrations";
import { Page } from "@/shared/components/page-header";
import { useDictionary } from "@/shared/i18n";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select";
import { Skeleton } from "@/shared/ui/skeleton";

const isId = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{24}$/.test(v);

/**
 * Club admins: their club's registrations. System admins pick a club (`club`), their own by default. `member` opens
 * one member's sheet.
 */
export const Route = createFileRoute("/_app/club-registrations")({
  beforeLoad: ({ context }) => {
    requireRole(context.user, "SYSTEM_ADMIN", "CLUB_ADMIN");
    if (!context.user.clubId && !hasRole(context.user, "SYSTEM_ADMIN")) throw notFound();
  },
  validateSearch: (search: Record<string, unknown>): { member?: string; club?: string } => ({
    member: isId(search.member) ? search.member : undefined,
    club: isId(search.club) ? search.club : undefined,
  }),
  component: ClubRegistrations,
});

function ClubPicker({ clubId }: { clubId: string | undefined }) {
  const { api } = useAppContext();
  const clubs = useQuery(clubsQuery(api));
  const navigate = useNavigate({ from: Route.fullPath });
  const t = useDictionary().ui.registration;
  if (!clubs.data) return <Skeleton className="h-10 w-full sm:w-64" />;
  return (
    <Select value={clubId ?? ""} onValueChange={(club) => void navigate({ search: { club } })}>
      <SelectTrigger className="h-10 w-full sm:w-64" aria-label={t.pickClub}>
        <SelectValue placeholder={t.pickClub} />
      </SelectTrigger>
      <SelectContent>
        {clubs.data.map((c) => (
          <SelectItem key={c.id} value={c.id}>
            {c.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function ClubRegistrations() {
  const { member, club } = Route.useSearch();
  const user = useSessionUser();
  const { api } = useAppContext();
  const system = hasRole(user, "SYSTEM_ADMIN");
  const clubs = useQuery({ ...clubsQuery(api), enabled: system && !club && !user.clubId });
  const clubId = (system ? club : undefined) ?? user.clubId ?? clubs.data?.[0]?.id;
  if (!clubId) {
    return <Page>{system && clubs.data?.length === 0 ? null : <Skeleton className="h-40" />}</Page>;
  }
  return <ClubRegistrationsPage key={clubId} clubId={clubId} member={member} clubPicker={system ? <ClubPicker clubId={clubId} /> : undefined} />;
}
