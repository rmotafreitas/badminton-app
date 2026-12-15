import type { SessionUser } from "@bb/contracts";
import { useNavigate } from "@tanstack/react-router";
import { CaretUpDownIcon, DownloadSimpleIcon, KeyIcon, MonitorIcon, MoonIcon, SignOutIcon, SunIcon, TranslateIcon, UserIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { useInstallAction } from "@/features/install";
import { usePendingWrites } from "@/features/offline";
import { fmt } from "@/shared/i18n/ui";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/shared/ui/alert-dialog";
import { useAppContext } from "@/app/context";
import { signOut } from "@/features/auth";
import { PlayerAvatar } from "@/shared/components/player-avatar";
import { useDictionary, useLanguage } from "@/shared/i18n";
import { type Theme, useTheme } from "@/shared/theme";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { SidebarMenuButton, useSidebar } from "@/shared/ui/sidebar";

export function AccountMenu({ user }: { user: SessionUser }) {
  const dict = useDictionary().ui;
  const { theme, setTheme } = useTheme();
  const { lang, setLanguage } = useLanguage();
  const { isMobile } = useSidebar();
  const navigate = useNavigate();
  const context = useAppContext();
  const { install, run, guide } = useInstallAction();
  const pending = usePendingWrites(user.id);
  const [confirming, setConfirming] = useState(false);
  const leave = async () => {
    await signOut(context);
    await navigate({ to: "/login", replace: true });
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <SidebarMenuButton size="lg" className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground">
          <PlayerAvatar id={user.id} name={user.name ?? user.email} photoUrl={user.photoUrl} className="size-8 rounded-lg" />
          <div className="grid flex-1 text-left text-sm leading-tight">
            <span className="truncate font-medium">{user.name || user.email || user.phone}</span>
            <span className="truncate text-xs text-muted-foreground">{dict.roles[user.roles[0] ?? "PLAYER"]}</span>
          </div>
          <CaretUpDownIcon className="ml-auto size-4" />
        </SidebarMenuButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-60 rounded-xl" side={isMobile ? "bottom" : "right"} align="end" sideOffset={6}>
        <DropdownMenuLabel className="font-normal">
          <div className="grid text-sm leading-tight">
            <span className="truncate font-medium">{user.name || dict.common.you}</span>
            <span className="truncate text-xs text-muted-foreground">{user.email ?? user.phone}</span>
          </div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void navigate({ to: "/profile" })}>
          <UserIcon /> {dict.account.myProfile}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void navigate({ to: "/account" })}>
          <KeyIcon /> {dict.access.menu}
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <SunIcon className="dark:hidden" />
            <MoonIcon className="hidden dark:block" /> {dict.account.theme}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuRadioGroup value={theme} onValueChange={(v) => setTheme(v as Theme)}>
              <DropdownMenuRadioItem value="light">
                <SunIcon /> {dict.account.light}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="dark">
                <MoonIcon /> {dict.account.dark}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="system">
                <MonitorIcon /> {dict.account.system}
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <TranslateIcon /> {dict.account.language}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuRadioGroup value={lang} onValueChange={(v) => setLanguage(v as "pt-PT" | "en-US")}>
              <DropdownMenuRadioItem value="pt-PT">Português</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="en-US">English</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        {!install.installed && (
          <DropdownMenuItem onSelect={() => void run()}>
            <DownloadSimpleIcon /> {dict.install.menuItem}
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          // Signing out deletes what this phone hasn't sent yet: say so first.
          onSelect={() => (pending.length > 0 ? setConfirming(true) : void leave())}
        >
          <SignOutIcon /> {dict.account.signOut}
        </DropdownMenuItem>
      </DropdownMenuContent>
      {guide}
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{dict.account.signOutPendingTitle}</AlertDialogTitle>
            <AlertDialogDescription>
              {pending.length === 1 ? dict.account.signOutPendingOne : fmt(dict.account.signOutPendingMany, { n: pending.length })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{dict.common.cancel}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void leave()}>{dict.account.signOut}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </DropdownMenu>
  );
}
