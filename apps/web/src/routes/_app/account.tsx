import { createFileRoute } from "@tanstack/react-router";
import { SecurityPage, securityQuery } from "@/features/account";

export const Route = createFileRoute("/_app/account")({
  loader: ({ context: { queryClient, api } }) => void queryClient.prefetchQuery(securityQuery(api)),
  component: SecurityPage,
});
