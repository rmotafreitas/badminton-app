import { createFileRoute, notFound } from "@tanstack/react-router";
import { useSessionUser } from "@/features/auth";
import { RecapPage } from "@/features/recap";

export const Route = createFileRoute("/_app/recap/$period")({
  beforeLoad: ({ params }) => {
    if (!/^\d{4}(-(0[1-9]|1[0-2]))?$/.test(params.period)) throw notFound();
  },
  component: RecapRoute,
});

function RecapRoute() {
  const { period } = Route.useParams();
  return <RecapPage key={period} period={period} user={useSessionUser()} />;
}
