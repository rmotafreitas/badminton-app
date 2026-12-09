import { createFileRoute } from "@tanstack/react-router";
import { routeQuery } from "@/app/loaders";
import { useSessionUser } from "@/features/auth";
import { clubQuery } from "@/features/clubs";
import { ProfilePage, profileQuery } from "@/features/profiles";

export const Route = createFileRoute("/_app/profile/$userId")({
  loader: async ({ context: { queryClient, api, user }, params }) => {
    // A clubmate: the roster on this phone already has their name, photo and ratings, so the page opens with those
    // and the full profile fills in when the server answers. Anyone else has to be asked for first.
    const roster = user.clubId ? queryClient.getQueryData(clubQuery(api, user.clubId).queryKey) : undefined;
    const clubmate = roster?.members.find((member) => member.id === params.userId);
    // (One's own page, reached by its address, starts from the session as the Profile tab does.)
    if (clubmate || params.userId === user.id) void queryClient.prefetchQuery(profileQuery(api, params.userId));
    else await routeQuery(queryClient, profileQuery(api, params.userId));
    return { clubmate };
  },
  component: PlayerProfile,
});

function PlayerProfile() {
  const { userId } = Route.useParams();
  const { clubmate } = Route.useLoaderData();
  return <ProfilePage key={userId} userId={userId} viewer={useSessionUser()} clubmate={clubmate} />;
}
