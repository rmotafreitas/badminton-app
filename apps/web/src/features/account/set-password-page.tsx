import type { SessionUser } from "@bb/contracts";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { LinkBreakIcon } from "@phosphor-icons/react";
import { type FormEvent, useState } from "react";
import { useAppContext } from "@/app/context";
import { Brand } from "@/shared/components/logo";
import { useDictionary } from "@/shared/i18n";
import { useErrorMessage } from "@/shared/i18n/errors";
import { fmt } from "@/shared/i18n/ui";
import { Alert, AlertDescription } from "@/shared/ui/alert";
import { Button } from "@/shared/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/shared/ui/field";
import { Skeleton } from "@/shared/ui/skeleton";
import { Spinner } from "@/shared/ui/spinner";
import { passwordLinkQuery, submitPasswordLink } from "./api";
import { PasswordInput } from "./password-input";

/**
 * `/set-password#token=…`: the link an admin sent. Shows whose account it is, takes one password (with a show button)
 * and signs the person in. The token was read from the address and removed from it before this renders.
 */
export function SetPasswordPage({ token, onSignedIn }: { token: string; onSignedIn: (user: SessionUser) => Promise<void> }) {
  const dict = useDictionary().ui;
  const say = useErrorMessage();
  const { api } = useAppContext();
  const info = useQuery({ ...passwordLinkQuery(api, token), enabled: token.length > 0 });
  const [password, setPassword] = useState("");
  const save = useMutation({ mutationFn: () => submitPasswordLink(api, token, password), onSuccess: onSignedIn });

  const invalid = !token || info.isError;
  return (
    <main className="flex min-h-svh flex-col items-center justify-center px-5 pt-[calc(2.5rem+env(safe-area-inset-top))] pb-[calc(2.5rem+env(safe-area-inset-bottom))] sm:px-8">
      <div className="w-full max-w-sm space-y-8">
        <Brand subtitle={dict.tagline} />
        {invalid ? (
          <div className="space-y-4">
            <LinkBreakIcon className="size-10 text-muted-foreground" />
            <div className="space-y-1.5">
              <h1 className="text-2xl font-semibold tracking-tight">{dict.access.invalidTitle}</h1>
              <p className="text-sm text-muted-foreground">{dict.access.invalidBody}</p>
            </div>
            <Button asChild variant="outline" className="h-11 w-full">
              <Link to="/login">{dict.login.backToLogin}</Link>
            </Button>
          </div>
        ) : !info.data ? (
          <div className="space-y-3" aria-busy="true" aria-label={dict.access.checking}>
            <Skeleton className="h-8 w-3/4" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-11 w-full" />
          </div>
        ) : (
          <form
            className="space-y-5"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              if (password) save.mutate();
            }}
          >
            <div className="space-y-1.5">
              <h1 className="text-2xl font-semibold tracking-tight">{info.data.purpose === "setup" ? dict.access.setupTitle : dict.access.resetTitle}</h1>
              <p className="text-sm text-muted-foreground">
                {fmt(dict.access.forAccount, { name: info.data.name || dict.common.you, phone: info.data.phone ?? "" })}
              </p>
            </div>
            {/* Lets the browser's password manager save the new password under the right account. */}
            <input type="text" name="username" autoComplete="username" value={info.data.phone ?? ""} readOnly hidden />
            <Field>
              <FieldLabel htmlFor="new-password">{dict.access.newPassword}</FieldLabel>
              <PasswordInput id="new-password" autoComplete="new-password" value={password} onChange={(e) => {
                  setPassword(e.target.value);
                  if (save.error) save.reset();
                }}
                required
                autoFocus
              />
              <FieldDescription>{dict.access.rules}</FieldDescription>
            </Field>
            {save.error && (
              <Alert variant="destructive">
                <AlertDescription>{say(save.error)}</AlertDescription>
              </Alert>
            )}
            <Button type="submit" className="h-12 w-full text-base" disabled={save.isPending || !password}>
              {save.isPending && <Spinner />} {dict.access.saveAndSignIn}
            </Button>
          </form>
        )}
      </div>
    </main>
  );
}
