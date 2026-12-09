import { cn } from "@/shared/lib/utils"
import { useUi } from "@/shared/i18n"
import { SpinnerGapIcon } from "@phosphor-icons/react";

function Spinner({ className, ...props }: React.ComponentProps<"svg">) {
  return (
    <SpinnerGapIcon
      role="status"
      aria-label={useUi().common.busy}
      className={cn("size-4 animate-spin", className)}
      {...props}
    />
  )
}

export { Spinner }
