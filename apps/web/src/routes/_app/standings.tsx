import { createFileRoute } from "@tanstack/react-router";
import { useSessionUser } from "@/features/auth";
import { clubQuery } from "@/features/clubs";
import { StandingsPage, standingsQuery } from "@/features/standings";

export const Route = createFileRoute("/_app/standings")({
  // Started, never awaited: the page paints from the cache (or its skeleton) while the answer comes.
  loader: ({ context: { queryClient, api, user } }) => {
    if (!user.clubId) return;
    void queryClient.prefetchQuery(standingsQuery(api, user.clubId));
    void queryClient.prefetchQuery(clubQuery(api, user.clubId));
  },
  component: () => <StandingsPage user={useSessionUser()} />,
});
