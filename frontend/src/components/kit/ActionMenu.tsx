/**
 * The ⋯ menu (spec 061 kit): the things you do less often, out of the way
 * but always in the same place. 44px to tap on a phone.
 */
import { MoreHorizontal } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export interface ActionMenuItem {
  label: string;
  onSelect: () => void;
  destructive?: boolean;
  disabled?: boolean;
}

export function ActionMenu({
  label,
  items,
  className,
  onCloseAutoFocus,
}: {
  /** What the menu is for, read out by screen readers ("Folder options"). */
  label: string;
  items: ActionMenuItem[];
  className?: string;
  /** Called as the menu closes; preventDefault() keeps focus where an item
   * put it (a rename box) instead of going back to ⋯. */
  onCloseAutoFocus?: (e: Event) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={label}
        className={cn(
          "inline-flex h-11 w-11 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:h-8 md:w-8",
          className,
        )}
      >
        <MoreHorizontal className="h-5 w-5" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onCloseAutoFocus={onCloseAutoFocus}>
        {items.map((item) => (
          <DropdownMenuItem
            key={item.label}
            disabled={item.disabled}
            onSelect={item.onSelect}
            className={cn(item.destructive && "text-problem focus:text-problem")}
          >
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
