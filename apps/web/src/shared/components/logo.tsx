import logo from "@/assets/logo-144.webp";
import { cn } from "@/shared/lib/utils";

/**
 * The mark, at 144 px (8 kB): three times its largest size on screen. The artwork (`public/images/logo.png`, 1.9 MB)
 * is the master, never sent to a phone.
 */
export function Logo({ className }: { className?: string }) {
  return <img src={logo} alt="" width={144} height={144} decoding="async" className={cn("size-8 rounded-lg", className)} draggable={false} />;
}

/** The mark + wordmark used in the sidebar and on the sign-in page. */
export function Brand({ className, subtitle }: { className?: string; subtitle?: string }) {
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <Logo className="size-9 shadow-sm ring-1 ring-black/5" />
      <div className="grid leading-tight">
        <span className="font-semibold tracking-tight">Badminton Buddy</span>
        {subtitle && <span className="truncate text-xs text-muted-foreground">{subtitle}</span>}
      </div>
    </div>
  );
}
