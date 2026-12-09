import { createFileRoute } from "@tanstack/react-router";
import { useSessionUser } from "@/features/auth";
import { ProfilePage, profileQuery } from "@/features/profiles";

export const Route = createFileRoute("/_app/profile/")({
  // Never awaited: the page starts from what the session knows about the person (see `fromSession`), so the tab
  // opens at once, with or without a connection. One's own profile can't be "not found".
  loader: ({ context: { queryClient, api, user } }) => void queryClient.prefetchQuery(profileQuery(api, user.id)),
  component: MyProfile,
});

function MyProfile() {
  const user = useSessionUser();
  return <ProfilePage userId={user.id} viewer={user} />;
}
