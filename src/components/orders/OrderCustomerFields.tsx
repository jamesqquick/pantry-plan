import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { actions } from "astro:actions";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import type { CustomerProfile } from "@/features/customers/customers.schemas";
import { getSafeActionErrorMessage } from "@/lib/safe-action-error";
import { CustomerProfileDialog } from "./CustomerProfileDialog";
import { OrderEditorHeader } from "./OrderEditorHeader";
import { OrderSummaryCard, OrderSummaryRow, OrderSummaryRows } from "./OrderSummaryCard";

interface OrderCustomerFieldsProps {
  customer: CustomerProfile | null;
  initialCustomer: CustomerProfile | null;
  onChange: (customer: CustomerProfile | null) => void;
  disabled: boolean;
  legacy?: {
    name: string;
    contact: string;
    onNameChange: (name: string) => void;
    onContactChange: (contact: string) => void;
  };
}

type SearchResult = { query: string } & (
  | { customers: CustomerProfile[]; hasMore: boolean }
  | { error: string }
);

const SEARCH_ERROR = "Couldn't search customers. Try again.";
const labelClass = "mb-1 block text-sm font-medium text-foreground";

export function OrderCustomerFields({ customer, initialCustomer, onChange, disabled, legacy }: OrderCustomerFieldsProps) {
  const [search, setSearch] = useState("");
  const [result, setResult] = useState<SearchResult | null>(null);
  const [retry, setRetry] = useState(0);
  const [open, setOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const [editor, setEditor] = useState<"create" | "edit" | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const editorReturnFocus = useRef<HTMLElement | null>(null);
  const listboxId = useId();
  const query = search.trim();
  const currentResult = result?.query === query ? result : null;
  const matches = currentResult && "customers" in currentResult ? currentResult.customers : [];
  const hasMore = currentResult && "customers" in currentResult && currentResult.hasMore;
  const expanded = open && !disabled;
  const activeOption = expanded && matches[highlightedIndex] ? `${listboxId}-${highlightedIndex}` : undefined;
  const usesSnapshot = initialCustomer !== null && customer?.id === initialCustomer.id;
  const displayedCustomer = usesSnapshot ? initialCustomer : customer;

  useEffect(() => {
    if (!query) return;
    let active = true;
    const timeout = window.setTimeout(async () => {
      try {
        const { data, error } = await actions.customers.search({ query });
        if (!active) return;
        setResult(data ? { query, ...data } : { query, error: getSafeActionErrorMessage(error, SEARCH_ERROR) });
      } catch {
        if (active) setResult({ query, error: SEARCH_ERROR });
      }
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timeout);
    };
  }, [query, retry]);

  useEffect(() => {
    if (activeOption) document.getElementById(activeOption)?.scrollIntoView?.({ block: "nearest" });
  }, [activeOption]);

  function closeSearch() {
    setOpen(false);
    setHighlightedIndex(-1);
  }

  function selectCustomer(next: CustomerProfile | null) {
    onChange(next);
    setResult(null);
    setSearch("");
    searchRef.current?.focus();
    closeSearch();
  }

  function handleSearchKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      if (matches.length) {
        const down = event.key === "ArrowDown";
        setHighlightedIndex((index) => down ? Math.min(index + 1, matches.length - 1) :
          index < 0 ? matches.length - 1 : Math.max(index - 1, 0));
      }
    } else if (event.key === "Enter") {
      event.preventDefault();
      const match = matches[highlightedIndex];
      if (expanded && match) selectCustomer(match);
      else setOpen(true);
    } else if (event.key === "Escape" && expanded) {
      event.preventDefault();
      closeSearch();
    }
  }

  function openEditor(mode: "create" | "edit", trigger: HTMLElement) {
    closeSearch();
    editorReturnFocus.current = trigger;
    setEditor(mode);
  }

  return (
    <section className="space-y-4 pt-6" aria-labelledby="order-customer-heading">
      <div className="space-y-3">
        <OrderEditorHeader actionLabel="Add Customer" disabled={disabled} onAction={(event) => openEditor("create", event.currentTarget)}>
          <h2 id="order-customer-heading">
            <label htmlFor={`${listboxId}-input`}>Customer</label>
          </h2>
        </OrderEditorHeader>
        <div className="relative min-w-0" onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) closeSearch();
        }}>
          <div className="relative">
            <Input
              ref={searchRef}
              id={`${listboxId}-input`}
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={expanded}
              aria-controls={expanded ? listboxId : undefined}
              aria-activedescendant={activeOption}
              autoComplete="off"
              maxLength={254}
              placeholder="Name, email, or phone"
              value={search}
              disabled={disabled}
              onFocus={() => setOpen(true)}
              onClick={() => setOpen(true)}
              onChange={(event) => {
                if (event.target.value.trim() !== query) {
                  setResult(null);
                  setHighlightedIndex(-1);
                }
                setSearch(event.target.value);
                setOpen(true);
              }}
              onKeyDown={handleSearchKey}
              className="h-11 min-w-0 pr-10 hover:border-foreground/40"
            />
            <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center">
              <ChevronDown size={16} aria-hidden="true" className={`text-muted-foreground transition-transform ${expanded ? "rotate-180" : ""}`} />
            </span>
          </div>

          {expanded && (
            <div className="absolute left-0 right-0 top-full z-50 mt-1 overflow-hidden rounded-input border border-border bg-card p-1 shadow-lg">
              {currentResult && "error" in currentResult ? (
                <div className="flex flex-wrap items-center gap-2 px-3 py-2">
                  <p role="alert" className="text-meta text-destructive">{currentResult.error}</p>
                  <Button variant="secondary" onClick={() => { searchRef.current?.focus(); setResult(null); setRetry(retry + 1); }}>Retry search</Button>
                </div>
              ) : (
                 <p role="status" className={matches.length > 0 && !hasMore ? "sr-only" : "px-3 py-2 text-meta text-muted-foreground"}>
                   {!query ? "Search by name, email, or phone." : !currentResult ? "Searching customers…" :
                     matches.length === 0 ? "No matching customers." : hasMore ? "More customers match. Narrow your search to see them." :
                       `${matches.length} ${matches.length === 1 ? "customer" : "customers"} found.`}
                </p>
              )}
              <div id={listboxId} role="listbox" aria-label="Matching customers" className="max-h-60 overflow-y-auto">
                {matches.map((match, index) => (
                  <button
                    key={match.id}
                    id={`${listboxId}-${index}`}
                    type="button"
                    role="option"
                    tabIndex={-1}
                    aria-selected={match.id === customer?.id}
                    className={`flex min-h-11 w-full min-w-0 items-center justify-between gap-3 rounded-input px-3 py-2 text-left text-sm text-foreground ${index === highlightedIndex ? "bg-primary/10" : "hover:bg-accent"}`}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => selectCustomer(match)}
                  >
                    <span className="min-w-0 flex-1 wrap-anywhere">
                      <span className="block">{match.name}</span>
                      {(match.email || match.phone) && <span className="block text-meta text-muted-foreground">{[match.email, match.phone].filter(Boolean).join(" · ")}</span>}
                    </span>
                    {match.id === customer?.id && <span className="shrink-0 text-meta text-muted-foreground">Selected</span>}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {displayedCustomer && (
        <OrderSummaryCard
          title={displayedCustomer.name}
          heading="h3"
          actions={
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" disabled={disabled} onClick={(event) => openEditor("edit", event.currentTarget)}>Edit customer</Button>
              <Button variant="ghost" disabled={disabled} onClick={() => selectCustomer(null)}>Remove</Button>
            </div>
          }
        >
          <OrderSummaryRows>
            <OrderSummaryRow variant="contact" label="Phone">{displayedCustomer.phone}</OrderSummaryRow>
            <OrderSummaryRow variant="contact" label="Email">{displayedCustomer.email}</OrderSummaryRow>
          </OrderSummaryRows>
        </OrderSummaryCard>
      )}

      {legacy && !customer && (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">These details are saved only on this order. Selecting a saved customer replaces them when you save the order.</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="order-legacy-customer-name" className={labelClass}>Customer name</label>
              <Input id="order-legacy-customer-name" maxLength={200} value={legacy.name} onChange={(event) => legacy.onNameChange(event.target.value)} />
            </div>
            <div>
              <label htmlFor="order-legacy-customer-contact" className={labelClass}>Phone or email</label>
              <Input id="order-legacy-customer-contact" maxLength={254} value={legacy.contact} onChange={(event) => legacy.onContactChange(event.target.value)} />
            </div>
          </div>
        </div>
      )}

      {editor && (
        <CustomerProfileDialog
          customerId={editor === "edit" ? customer?.id : undefined}
          usesSnapshot={editor === "edit" && usesSnapshot}
          onClose={() => setEditor(null)}
          onCloseFocus={() => {
            (editorReturnFocus.current ?? searchRef.current)?.focus();
            closeSearch();
          }}
          onSaved={(profile) => {
            editorReturnFocus.current = null;
            selectCustomer(profile);
            setEditor(null);
          }}
        />
      )}
    </section>
  );
}
