import type { MouseEventHandler, ReactNode } from "react";
import { Button } from "@/components/ui/Button";

export function OrderSectionHeading({ id, children }: { id: string; children: ReactNode }) {
  return <h2 id={id} className="font-display text-xl font-normal text-foreground">{children}</h2>;
}

interface OrderEditorHeaderProps {
  children: ReactNode;
  actionLabel: string;
  onAction: MouseEventHandler<HTMLButtonElement>;
  disabled?: boolean;
}

export function OrderEditorHeader({ children, actionLabel, onAction, disabled }: OrderEditorHeaderProps) {
  return (
    <div className="flex items-center justify-between gap-3 text-sm font-medium text-foreground">
      {children}
      <Button type="button" variant="secondary" size="sm" className="min-h-11 shrink-0" onClick={onAction} disabled={disabled}>
        {actionLabel}
      </Button>
    </div>
  );
}
