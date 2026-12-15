import type { ClubDetail, ClubMember, Role, UserSummary } from "@bb/contracts";
import { useMutation } from "@tanstack/react-query";
import { DotsThreeIcon, LinkIcon, ShieldCheckIcon, SignOutIcon, UserMinusIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { toast } from "sonner";
import { useAppContext } from "@/app/context";
import { canManageAccount, EndSessionsDialog, type LinkTarget, PasswordLinkSheet } from "@/features/account";
import { addMember, invalidateClubs, removeMember, setMemberRoles } from "@/features/clubs";
import { ResponsiveSheet } from "@/shared/components/responsive-sheet";
import { RolesInput } from "@/shared/components/roles-input";
import { hasRole, useSessionUser } from "@/features/auth";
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
import { Button } from "@/shared/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/shared/ui/dropdown-menu";
import { Field, FieldDescription, FieldLabel } from "@/shared/ui/field";
import { Input } from "@/shared/ui/input";
import { Spinner } from "@/shared/ui/spinner";

/**
 * Add someone by email or phone. An unknown address becomes an invite; `onAdded` hears about it, so the page can offer
 * the new account's set-password link straight away.
 */
export function AddMemberSheet({
  club,
  open,
  onOpenChange,
  onAdded,
}: {
  club: ClubDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdded?: (user: UserSummary) => void;
}) {
  const dict = useDictionary().ui;
  const say = useErrorMessage();
  const viewer = useSessionUser();
  const { api, queryClient } = useAppContext();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [roles, setRoles] = useState<Role[]>(["PLAYER"]);
  const add = useMutation({
    mutationFn: () =>
      addMember(api, club.id, {
        name: name.trim() || undefined,
        email: email.trim() || undefined,
        phone: phone.trim() || undefined,
        roles,
      }),
    onSuccess: (user) => {
      toast.success(fmt(dict.members.added, { name: user.name || user.email || user.phone || "" }));
      void invalidateClubs(queryClient);
      onOpenChange(false);
      onAdded?.(user);
    },
  });
  const missingContact = !email.trim() && !phone.trim();
  return (
    <ResponsiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title={fmt(dict.members.addTitle, { club: club.name })}
      description={dict.members.addHint}
      footer={
        <Button type="submit" form="add-member-form" className="h-12 w-full text-base" disabled={add.isPending || missingContact}>
          {add.isPending && <Spinner />} {dict.members.add}
        </Button>
      }
    >
      <form
        id="add-member-form"
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (!missingContact) add.mutate();
        }}
      >
        <Field>
          <FieldLabel htmlFor="member-email">{dict.members.email}</FieldLabel>
          <Input id="member-email" type="email" inputMode="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} className="h-11" />
        </Field>
        <Field>
          <FieldLabel htmlFor="member-phone">{dict.members.phone}</FieldLabel>
          <Input id="member-phone" type="tel" inputMode="tel" autoComplete="off" value={phone} onChange={(e) => setPhone(e.target.value)} className="h-11" />
          {missingContact && <FieldDescription>{dict.members.contactNeeded}</FieldDescription>}
        </Field>
        <Field>
          <FieldLabel htmlFor="member-name">
            {dict.members.name} <span className="font-normal text-muted-foreground">({dict.common.optional})</span>
          </FieldLabel>
          <Input id="member-name" autoComplete="off" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} className="h-11" />
        </Field>
        <Field>
          <FieldLabel>{dict.members.roles}</FieldLabel>
          <RolesInput value={roles} onChange={setRoles} canGrantSystemAdmin={hasRole(viewer, "SYSTEM_ADMIN")} />
        </Field>
        {add.error && <p className="text-sm text-destructive">{say(add.error)}</p>}
      </form>
    </ResponsiveSheet>
  );
}

function RolesSheet({ club, member, onClose }: { club: ClubDetail; member: ClubMember; onClose: () => void }) {
  const dict = useDictionary().ui;
  const say = useErrorMessage();
  const viewer = useSessionUser();
  const { api, queryClient } = useAppContext();
  const [roles, setRoles] = useState<Role[]>([...member.roles]);
  const save = useMutation({
    mutationFn: () => setMemberRoles(api, club.id, member.id, roles),
    onSuccess: () => {
      toast.success(dict.members.rolesSaved);
      void invalidateClubs(queryClient);
      onClose();
    },
  });
  return (
    <ResponsiveSheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={fmt(dict.members.rolesTitle, { name: member.name || member.email || "" })}
      description={dict.members.rolesHint}
      footer={
        <Button className="h-12 w-full text-base" disabled={save.isPending} onClick={() => save.mutate()}>
          {save.isPending && <Spinner />} {dict.common.save}
        </Button>
      }
    >
      <div className="space-y-3">
        <RolesInput value={roles} onChange={setRoles} canGrantSystemAdmin={hasRole(viewer, "SYSTEM_ADMIN")} />
        {save.error && <p className="text-sm text-destructive">{say(save.error)}</p>}
      </div>
    </ResponsiveSheet>
  );
}

/** The ⋯ menu on a roster row: change roles, a sign-in link, sign out everywhere, remove from the club. */
export function MemberActions({ club, member }: { club: ClubDetail; member: ClubMember }) {
  const dict = useDictionary().ui;
  const say = useErrorMessage();
  const viewer = useSessionUser();
  const { api, queryClient } = useAppContext();
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [linkFor, setLinkFor] = useState<LinkTarget | null>(null);
  const [endFor, setEndFor] = useState<LinkTarget | null>(null);
  const name = member.name || member.email || dict.common.unknownPlayer;
  const access = canManageAccount(viewer, { id: member.id, roles: member.roles, clubId: club.id });
  const remove = useMutation({
    mutationFn: () => removeMember(api, club.id, member.id),
    onSuccess: () => {
      toast.success(fmt(dict.members.removed, { name }));
      void invalidateClubs(queryClient);
    },
    onError: (e) => toast.error(say(e)),
  });
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="size-10" aria-label={dict.members.actions}>
            <DotsThreeIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem className="py-3" onSelect={() => setEditing(true)}>
            <ShieldCheckIcon /> {dict.members.editRoles}
          </DropdownMenuItem>
          {access && (
            <>
              <DropdownMenuItem className="py-3" onSelect={() => setLinkFor({ id: member.id, name })}>
                <LinkIcon /> {dict.access.createLink}
              </DropdownMenuItem>
              <DropdownMenuItem className="py-3" onSelect={() => setEndFor({ id: member.id, name })}>
                <SignOutIcon /> {dict.access.endSessions}
              </DropdownMenuItem>
            </>
          )}
          <DropdownMenuItem className="py-3 text-destructive focus:text-destructive" onSelect={() => setRemoving(true)}>
            <UserMinusIcon /> {dict.members.remove}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {editing && <RolesSheet club={club} member={member} onClose={() => setEditing(false)} />}
      <PasswordLinkSheet target={linkFor} onClose={() => setLinkFor(null)} />
      <EndSessionsDialog target={endFor} onClose={() => setEndFor(null)} />
      <AlertDialog open={removing} onOpenChange={setRemoving}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{fmt(dict.members.removeTitle, { name, club: club.name })}</AlertDialogTitle>
            <AlertDialogDescription>{dict.members.removeBody}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{dict.common.cancel}</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-white hover:bg-destructive/90" onClick={() => remove.mutate()}>
              {dict.members.remove}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
