import { createFileRoute } from "@tanstack/react-router";
import { requireRole } from "@/features/auth";
import { SystemPage, systemOverviewQuery } from "@/features/system";

/** System admins only; for anyone else the page doesn't exist. */
export const Route = createFileRoute("/_app/system")({
  beforeLoad: ({ context }) => requireRole(context.user, "SYSTEM_ADMIN"),
  loader: ({ context: { queryClient, api } }) => void queryClient.prefetchQuery(systemOverviewQuery(api)),
  component: SystemPage,
});
