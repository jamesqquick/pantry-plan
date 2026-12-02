import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

export interface RecipeEditorSectionOptions {
  id: string;
  title: string;
  disclosure?: {
    expanded: boolean;
    onToggle: () => void;
    count?: string;
  };
}

export function RecipeEditorSection({
  id,
  title,
  disclosure,
  actions,
  dragging,
  children,
}: RecipeEditorSectionOptions & {
  actions?: ReactNode;
  dragging?: boolean;
  children: ReactNode;
}) {
  const headingId = `${id}-heading`;
  const contentId = `${id}-content`;

  if (!disclosure) {
    return (
      <section id={id} aria-labelledby={headingId} className="scroll-mt-24 space-y-3">
        <h2 id={headingId} className="font-display text-xl text-foreground">{title}</h2>
        {children}
        {actions}
      </section>
    );
  }

  const { expanded, onToggle, count } = disclosure;
  return (
    <section id={id} aria-labelledby={headingId} className="scroll-mt-[var(--recipe-editor-top,0px)]">
      <header className="sticky top-[var(--recipe-editor-top,0px)] z-10 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-border bg-card px-3 py-1.5 shadow-sm">
        <h2 id={headingId} className="min-w-0 flex-auto font-display text-lg text-foreground sm:text-xl">
          <button
            type="button"
            aria-label={count ? `${title}, ${count}` : undefined}
            aria-expanded={expanded}
            aria-controls={contentId}
            disabled={dragging}
            onClick={(event) => {
              const section = event.currentTarget.closest("section");
              const header = event.currentTarget.closest("header");
              if (expanded && section && header &&
                section.getBoundingClientRect().top < header.getBoundingClientRect().top) {
                section.scrollIntoView?.({ block: "start" });
              }
              onToggle();
            }}
            className="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-md text-left focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-default"
          >
            <ChevronDown className={cn("size-4 shrink-0", expanded && "rotate-180")} aria-hidden="true" />
            <span>{title}</span>
            {!expanded && count && <span className="ml-auto font-ui text-sm text-muted-foreground">{count}</span>}
          </button>
        </h2>
        {expanded && actions}
      </header>
      <div
        id={contentId}
        hidden={!expanded}
        className="mt-3 space-y-3 [&_:is(input,textarea,button,a)]:scroll-mt-[calc(7rem+var(--recipe-editor-top,0px))] [&_:is(input,textarea,button,a)]:scroll-mb-[calc(5rem+env(safe-area-inset-bottom))]"
      >
        {children}
      </div>
    </section>
  );
}
