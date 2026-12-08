import { useId, type ReactNode } from "react";
import { cn } from "@/lib/utils";

interface OrderSummaryCardProps {
  title: string;
  heading?: "h2" | "h3";
  accessibleLabel?: string;
  actions?: ReactNode;
  children: ReactNode;
}

export function OrderSummaryCard({ title, heading: Heading = "h2", accessibleLabel, actions, children }: OrderSummaryCardProps) {
  const headingId = useId();

  return (
    <section
      aria-label={accessibleLabel}
      aria-labelledby={accessibleLabel ? undefined : headingId}
      className="min-w-0 space-y-4 rounded-xl border border-border bg-panel p-5 sm:p-6"
    >
      <div className={actions ? "flex flex-wrap items-start justify-between gap-3" : undefined}>
        <div className="min-w-0 wrap-anywhere">
          <Heading id={headingId} className="font-display text-xl">{title}</Heading>
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function OrderSummaryRows({ children }: { children: ReactNode }) {
  return <dl className="space-y-3 text-sm">{children}</dl>;
}

export function OrderSummaryRow({ label, children, variant = "amount" }: {
  label: string;
  children: ReactNode;
  variant?: "amount" | "contact" | "total";
}) {
  return (
    <div className={cn(
      "flex gap-2",
      variant === "contact" ? "items-baseline" : "flex-wrap justify-between",
      variant === "total" && "border-t border-border pt-4 text-base font-semibold",
    )}>
      <dt className={variant === "contact" ? "shrink-0 text-xs text-muted-foreground" : undefined}>{label}</dt>
      <dd
        className={variant === "contact" ? "min-w-0 font-medium text-foreground wrap-anywhere" :
          cn("tabular-nums", variant === "total" && "break-all")}
        aria-live={variant === "total" ? "polite" : undefined}
      >
        {children}
      </dd>
    </div>
  );
}
