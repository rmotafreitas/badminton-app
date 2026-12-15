import { EyeIcon, EyeSlashIcon } from "@phosphor-icons/react";
import { type ComponentProps, useState } from "react";
import { useDictionary } from "@/shared/i18n";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";

/** A password field with a show/hide button, so one field is enough (no "repeat it" on a phone keyboard). */
export function PasswordInput(props: Omit<ComponentProps<typeof Input>, "type">) {
  const dict = useDictionary().ui.access;
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <Input {...props} type={visible ? "text" : "password"} className="h-11 pr-12" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="absolute top-0 right-0 size-11"
        aria-label={visible ? dict.hide : dict.show}
        aria-pressed={visible}
        onClick={() => setVisible((v) => !v)}
      >
        {visible ? <EyeSlashIcon /> : <EyeIcon />}
      </Button>
    </div>
  );
}
