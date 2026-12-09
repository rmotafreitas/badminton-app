import { useDictionary } from "@/shared/i18n";
import type { Discipline } from "@/shared/lib/ranking";
import { cn } from "@/shared/lib/utils";
import { ToggleGroup, ToggleGroupItem } from "@/shared/ui/toggle-group";

/** Singles or doubles: which rating a list is ranked by. */
export function DisciplineToggle({ value, onChange, className }: { value: Discipline; onChange: (by: Discipline) => void; className?: string }) {
  const dict = useDictionary().ui;
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      size="sm"
      aria-label={dict.members.rankBy}
      value={value}
      onValueChange={(v) => v && onChange(v as Discipline)}
      className={cn("shrink-0", className)}
    >
      <ToggleGroupItem value="singles" className="px-3">
        {dict.common.singles}
      </ToggleGroupItem>
      <ToggleGroupItem value="doubles" className="px-3">
        {dict.common.doubles}
      </ToggleGroupItem>
    </ToggleGroup>
  );
}
