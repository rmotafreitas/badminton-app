import { useMutation } from "@tanstack/react-query";
import { CheckIcon, CopyIcon, ShareNetworkIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useAppContext } from "@/app/context";
import { ResponsiveSheet } from "@/shared/components/responsive-sheet";
import { useDictionary, useLanguage } from "@/shared/i18n";
import { useErrorMessage } from "@/shared/i18n/errors";
import { fmt } from "@/shared/i18n/ui";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Skeleton } from "@/shared/ui/skeleton";
import { createPasswordLink } from "./api";

export interface LinkTarget {
  readonly id: string;
  readonly name: string;
}

/**
 * Creates a set-password link for `target` as soon as it opens and shows it once, with Copy and the phone's share
 * sheet (WhatsApp, SMS…). Nothing is sent by the app: the admin passes it on. Closing it forgets the link.
 */
export function PasswordLinkSheet({ target, onClose }: { target: LinkTarget | null; onClose: () => void }) {
  const dict = useDictionary().ui.access;
  const say = useErrorMessage();
  const { lang } = useLanguage();
  const { api } = useAppContext();
  const [copied, setCopied] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const create = useMutation({ mutationFn: (userId: string) => createPasswordLink(api, userId) });
  const { mutate, reset } = create;

  // One link per opening; a new opening (another person, or the same one again) asks for a fresh one.
  useEffect(() => {
    if (!target) return;
    setCopied(false);
    mutate(target.id);
    return () => reset();
  }, [target, mutate, reset]);

  const link = create.data;
  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(true);
      toast.success(dict.copied);
    } catch {
      input.current?.select();
      toast.error(dict.copyFailed);
    }
  };
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  const share = async () => {
    if (!link) return;
    try {
      await navigator.share({ text: dict.shareText, url: link.url });
    } catch {
      // Closed the share sheet: nothing to say.
    }
  };

  const name = target?.name ?? "";
  return (
    <ResponsiveSheet
      open={!!target}
      onOpenChange={(open) => !open && onClose()}
      title={fmt(dict.linkTitle, { name })}
      description={link ? fmt(link.purpose === "setup" ? dict.linkSetupHint : dict.linkResetHint, { name }) : undefined}
      footer={
        <div className="flex w-full flex-col gap-2">
          <div className="flex w-full gap-2">
            {canShare && (
              <Button type="button" variant="outline" className="h-12 flex-1 text-base" disabled={!link} onClick={() => void share()}>
                <ShareNetworkIcon /> {dict.share}
              </Button>
            )}
            <Button type="button" className="h-12 flex-1 text-base" disabled={!link} onClick={() => void copy()}>
              {copied ? <CheckIcon /> : <CopyIcon />} {dict.copy}
            </Button>
          </div>
          <Button type="button" variant="ghost" className="h-11 w-full" onClick={onClose}>
            {dict.done}
          </Button>
        </div>
      }
    >
      {create.error ? (
        <p className="text-sm text-destructive">{say(create.error)}</p>
      ) : link ? (
        <div className="space-y-3">
          <Input
            ref={input}
            readOnly
            value={link.url}
            aria-label={dict.copy}
            className="h-11 font-mono text-xs"
            onFocus={(e) => e.currentTarget.select()}
            data-testid="password-link-url"
          />
          <p className="text-sm text-muted-foreground">
            {fmt(dict.linkExpires, {
              time: new Date(link.expiresAt).toLocaleString(lang, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }),
            })}
          </p>
        </div>
      ) : (
        <Skeleton className="h-11 w-full" />
      )}
    </ResponsiveSheet>
  );
}
