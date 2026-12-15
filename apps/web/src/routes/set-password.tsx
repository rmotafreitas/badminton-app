import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { SetPasswordPage } from "@/features/account";
import { startSession } from "@/features/auth";

/**
 * The token travels after `#` (never sent to a server or kept in a log). It is read once and wiped from the address
 * bar, so it isn't left in history or a screenshot. Signed in or not, the link is for the person it names.
 */
export const Route = createFileRoute("/set-password")({
  component: SetPassword,
});

function readToken(): string {
  const token = new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "";
  if (window.location.hash) window.history.replaceState(window.history.state, "", window.location.pathname);
  return token;
}

function SetPassword() {
  const router = useRouter();
  const context = Route.useRouteContext();
  const [token] = useState(readToken);
  return (
    <SetPasswordPage
      token={token}
      onSignedIn={async (user) => {
        await startSession(context, user);
        await router.invalidate();
        router.history.replace("/dashboard");
      }}
    />
  );
}
