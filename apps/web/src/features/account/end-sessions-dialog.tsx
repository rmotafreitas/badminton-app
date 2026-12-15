import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAppContext } from "@/app/context";
import { useDictionary } from "@/shared/i18n";
import { useErrorMessage } from "@/shared/i18n/errors";
import { fmt } from "@/shared/i18n/ui";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/shared/ui/alert-dialog";
import { Spinner } from "@/shared/ui/spinner";
import { endUserSessions } from "./api";
import type { LinkTarget } from "./password-link-sheet";

/** An admin signs someone out on every device (a lost or shared phone), after confirming. */
export function EndSessionsDialog({ target, onClose }: { target: LinkTarget | null; onClose: () => void }) {
  const dict = useDictionary().ui;
  const say = useErrorMessage();
  const { api } = useAppContext();
  const end = useMutation({
    mutationFn: (userId: string) => endUserSessions(api, userId),
    onSuccess: ({ ended }) => {
      const name = target?.name ?? "";
      toast.success(fmt(ended === 0 ? dict.access.endedNone : ended === 1 ? dict.access.endedOne : dict.access.endedMany, { name, n: ended }));
      onClose();
    },
    onError: (e) => toast.error(say(e)),
  });
  return (
    <AlertDialog open={!!target} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{fmt(dict.access.endSessionsTitle, { name: target?.name ?? "" })}</AlertDialogTitle>
          <AlertDialogDescription>{dict.access.endSessionsBody}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{dict.common.cancel}</AlertDialogCancel>
          <AlertDialogAction
            className="bg-destructive text-white hover:bg-destructive/90"
            onClick={(e) => {
              e.preventDefault();
              if (target) end.mutate(target.id);
            }}
          >
            {end.isPending && <Spinner />} {dict.access.endSessions}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
