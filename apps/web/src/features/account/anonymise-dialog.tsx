import { UserMinusIcon } from "@phosphor-icons/react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAppContext } from "@/app/context";
import { HoldButton } from "@/shared/components/hold-button";
import { useDictionary } from "@/shared/i18n";
import { useErrorMessage } from "@/shared/i18n/errors";
import { fmt } from "@/shared/i18n/ui";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/shared/ui/alert-dialog";
import { Spinner } from "@/shared/ui/spinner";
import { anonymiseAccount } from "./api";
import type { LinkTarget } from "./password-link-sheet";

/**
 * A system admin erases someone (GDPR): what goes and what stays, then press-and-hold. The account stays as
 * "Deleted player" so games and ratings stay whole.
 */
export function AnonymiseDialog({ target, onClose, onDone }: { target: LinkTarget | null; onClose: () => void; onDone: () => void }) {
  const dict = useDictionary().ui;
  const say = useErrorMessage();
  const { api } = useAppContext();
  const run = useMutation({
    mutationFn: (userId: string) => anonymiseAccount(api, userId),
    onSuccess: () => {
      toast.success(fmt(dict.access.anonymised, { name: target?.name ?? "" }));
      onClose();
      onDone();
    },
    onError: (e) => toast.error(say(e)),
  });
  return (
    <AlertDialog open={!!target} onOpenChange={(open) => !open && !run.isPending && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{fmt(dict.access.anonymiseTitle, { name: target?.name ?? "" })}</AlertDialogTitle>
          <AlertDialogDescription>{dict.access.anonymiseBody}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={run.isPending}>{dict.common.cancel}</AlertDialogCancel>
          <HoldButton disabled={run.isPending} onHold={() => target && run.mutate(target.id)}>
            {run.isPending ? <Spinner /> : <UserMinusIcon />} {dict.access.anonymiseHold}
          </HoldButton>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
