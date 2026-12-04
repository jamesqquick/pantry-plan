import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ChevronDown, Plus } from "lucide-react";
import { Input } from "./Input";

export type SearchPickerOption = { id: string; name: string; badge?: string };

type Props<Option extends SearchPickerOption> = {
  label: string;
  labelHelp?: ReactNode;
  placeholder: string;
  maxLength: number;
  disabled?: boolean;
  selectedId?: string | null;
  selectedName: string;
  newSelection?: boolean;
  search: (query: string) => Option[] | Promise<Option[]>;
  debounceMs?: number;
  browseOnOpen?: boolean;
  hint?: ReactNode;
  emptyMessage?: string;
  queryMessage?: (query: string) => string | undefined;
  onQueryChange?: (query: string) => void;
  searchingMessage?: string;
  createLabel: (query: string) => string;
  canCreate: (query: string, options: Option[]) => boolean;
  onSelect: (option: Option) => void;
  onCreate: (query: string) => void;
  clearLabel?: string;
  onClear?: () => void;
};

export function SearchPicker<Option extends SearchPickerOption>({
  label, labelHelp, placeholder, maxLength, disabled, selectedId, selectedName, newSelection,
  search, debounceMs = 0, browseOnOpen = false, hint, emptyMessage, queryMessage, onQueryChange,
  searchingMessage = "Searching…", createLabel, canCreate, onSelect, onCreate, clearLabel, onClear,
}: Props<Option>) {
  const id = useId();
  const container = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [opened, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [response, setResponse] = useState<{ query: string; options: Option[]; error?: string }>();
  const [index, setIndex] = useState(-1);
  const open = opened && !disabled;
  const trimmed = query.trim();
  const shouldSearch = open && (browseOnOpen || trimmed !== "");
  const current = shouldSearch && response?.query === trimmed ? response : undefined;
  const options = current?.options ?? [];
  const create = Boolean(trimmed && current && !current.error && canCreate(trimmed, options));
  const optionCount = options.length + Number(create);
  const activeId = index >= 0 && index < optionCount ? `${id}-option-${index}` : undefined;
  const showHint = open && !trimmed && Boolean(hint);
  const hasUncommittedQuery = Boolean(onQueryChange && trimmed);
  const showNew = !open && !hasUncommittedQuery && newSelection;
  const queryNotice = current && !current.error ? queryMessage?.(trimmed) : undefined;

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  useEffect(() => {
    if (!open) return;
    function dismiss(event: PointerEvent) {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);

  useEffect(() => {
    if (!open && input.current === document.activeElement) input.current?.select();
  }, [open, selectedName]);

  useEffect(() => {
    if (open && activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: "nearest" });
  }, [open, activeId]);

  useEffect(() => {
    setResponse(undefined);
    setIndex(-1);
    if (!shouldSearch) return;
    let cancelled = false;
    async function runSearch() {
      try {
        const results = await search(trimmed);
        if (!cancelled) setResponse({ query: trimmed, options: results });
      } catch (error) {
        if (!cancelled) setResponse({
          query: trimmed, options: [],
          error: error instanceof Error && error.message ? error.message : "Search failed. Try again.",
        });
      }
    }
    const timer = window.setTimeout(runSearch, debounceMs);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [shouldSearch, trimmed, search, debounceMs]);

  function resetQuery() {
    setQuery("");
    onQueryChange?.("");
  }

  function choose(callback: () => void) {
    callback();
    resetQuery();
    setOpen(false);
  }

  function handleKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      if (!optionCount) return;
      setIndex((previous) => event.key === "ArrowDown"
        ? Math.min(previous + 1, optionCount - 1)
        : Math.max(previous - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (!open) setOpen(true);
      else if (create && index === options.length) choose(() => onCreate(trimmed));
      else if (options[index]) choose(() => onSelect(options[index]!));
    }
  }

  const optionClass = (optionIndex: number) =>
    `flex min-h-11 w-full min-w-0 items-center gap-2 rounded-input px-3 py-2 text-left text-sm ${
      optionIndex === index ? "bg-primary/10" : "hover:bg-accent"
    }`;

  return (
    <div ref={container} className="relative w-full min-w-0 space-y-1.5"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open || event.nativeEvent.isComposing) return;
        event.preventDefault();
        input.current?.focus();
        if (onQueryChange) resetQuery();
        setOpen(false);
      }}>
      <div className="flex min-h-5 items-center gap-1.5">
        <label htmlFor={`${id}-input`} className="text-sm font-medium">{label}</label>
        {labelHelp}
      </div>
      <div className="relative">
        <Input ref={input} id={`${id}-input`} role="combobox" aria-autocomplete="list"
          aria-expanded={open} aria-controls={open ? id : undefined} aria-activedescendant={open ? activeId : undefined}
          aria-describedby={showHint ? `${id}-hint` : showNew ? `${id}-new` : undefined}
          autoComplete="off" disabled={disabled} maxLength={maxLength} placeholder={placeholder}
          value={open || hasUncommittedQuery ? query : selectedName}
          onFocus={() => setOpen(true)} onClick={() => setOpen(true)}
          onChange={(event) => {
            const value = event.target.value;
            setQuery(value);
            onQueryChange?.(value);
            setOpen(true);
          }}
          onKeyDown={handleKey}
          className={`h-11 min-w-0 hover:border-foreground/40 ${showNew ? "pr-24" : "pr-10"}`}
        />
        <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center gap-2">
          {showNew && (
            <span id={`${id}-new`} className="inline-flex shrink-0 items-center rounded-full border border-success/30 bg-success/10 px-2 py-0.5 text-xs font-medium text-success">New</span>
          )}
          <ChevronDown size={16} aria-hidden="true" className={`text-muted-foreground ${open ? "rotate-180" : ""}`} />
        </span>
      </div>
      {open && (
        <div className="absolute left-0 right-0 top-full z-50 mt-1 overflow-hidden rounded-input border border-border bg-card shadow-lg"
          onMouseDown={(event) => event.preventDefault()}>
          <div className="p-1">
            {shouldSearch && !current && <p role="status" className="px-3 py-2 text-meta text-muted-foreground">{searchingMessage}</p>}
            {current?.error && <p role="alert" className="px-3 py-2 text-meta text-destructive">{current.error}</p>}
            {showHint && <div id={`${id}-hint`} className="px-3 py-2 text-meta text-muted-foreground">{hint}</div>}
            {(queryNotice || (emptyMessage && current && !current.error && options.length === 0)) && (
              <p role="status" className="px-3 py-2 text-meta text-muted-foreground">{queryNotice ?? emptyMessage}</p>
            )}
            <div id={id} role="listbox" aria-label={`${label} results`}>
              <div role="presentation" className="max-h-60 overflow-y-auto">
                {options.map((option, optionIndex) => (
                  <button key={option.id} id={`${id}-option-${optionIndex}`} type="button" role="option" tabIndex={-1}
                    aria-selected={selectedId === option.id} className={optionClass(optionIndex)}
                    onClick={() => choose(() => onSelect(option))}>
                    <span className="min-w-0 flex-1 break-words">{option.name}</span>
                    {option.badge && <span className="shrink-0 text-meta text-muted-foreground">{option.badge}</span>}
                  </button>
                ))}
              </div>
              {create && (
                <div role="presentation" className="mt-1 border-t border-border pt-1">
                  <button id={`${id}-option-${options.length}`} type="button" role="option" tabIndex={-1}
                    aria-selected={false} className={`${optionClass(options.length)} font-medium text-primary-on-card`}
                    onClick={() => choose(() => onCreate(trimmed))}>
                    <Plus size={16} aria-hidden="true" className="shrink-0" />
                    <span className="min-w-0 break-words">{createLabel(trimmed)}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
          {onClear && (
            <div className="border-t border-border p-2">
              <button type="button" className="min-h-11 rounded-input px-3 py-2 text-meta font-medium text-primary-on-card hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => { input.current?.focus(); choose(onClear); }}>
                {clearLabel}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
