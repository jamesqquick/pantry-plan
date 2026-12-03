import { useEffect, useId, useLayoutEffect, useRef, useState, type ChangeEvent, type SyntheticEvent } from "react";
import { actions } from "astro:actions";
import { Button } from "@/components/ui/Button";
import { buttonClasses } from "@/components/ui/button-styles";
import { Input } from "@/components/ui/Input";
import { MobileFormActions, mobileFormActionButtonClass } from "@/components/ui/MobileFormActions";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/Select";
import { Textarea } from "@/components/ui/Textarea";
import { expenseCreateSchema } from "@/features/expenses/expenses.schemas";
import { formatDollars } from "@/lib/money";
import { getSafeActionErrorMessage } from "@/lib/safe-action-error";

type InitialExpense = {
  merchant?: string | null;
  purchaseDate?: string | null;
  itemName?: string | null;
  categoryId?: string | null;
  totalMinor?: number | null;
  notes?: string | null;
};

type ManualExpenseFormProps = {
  categories: { id: string; name: string }[];
  initialExpense?: InitialExpense;
};

const NO_CATEGORY = "uncategorized";
const RETRY_ERROR = "Couldn't confirm the save. Check your connection and retry to avoid a duplicate.";

function today() {
  const date = new Date();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export function ManualExpenseForm({ categories, initialExpense = {} }: ManualExpenseFormProps) {
  const formId = useId();
  const [merchant, setMerchant] = useState(initialExpense.merchant ?? "");
  const [purchaseDate, setPurchaseDate] = useState(initialExpense.purchaseDate);
  const [itemName, setItemName] = useState(initialExpense.itemName ?? "");
  const [categoryId, setCategoryId] = useState(initialExpense.categoryId ?? NO_CATEGORY);
  const [notes, setNotes] = useState(initialExpense.notes ?? "");
  const [totalMinor, setTotalMinor] = useState(initialExpense.totalMinor ?? null);
  const totalDigits = String(totalMinor ?? 0).padStart(4, "0");
  const total = `${totalDigits.slice(0, -2)}.${totalDigits.slice(-2)}`;
  const [submitting, setSubmitting] = useState(false);
  const [needsRetry, setNeedsRetry] = useState(false);
  const [savedTotal, setSavedTotal] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(false);
  const requestId = useRef<string | null>(null);
  const feedbackRef = useRef<HTMLDivElement>(null);
  const itemNameRef = useRef<HTMLInputElement>(null);
  const totalRef = useRef<HTMLInputElement>(null);
  const totalCaret = useRef<number | null>(null);

  useEffect(() => {
    // Use the browser's local date after hydration.
    const localDate = today();
    setPurchaseDate((date) => date === undefined ? localDate : date);
  }, []);

  useLayoutEffect(() => {
    if (totalCaret.current === null) return;
    totalRef.current?.setSelectionRange(totalCaret.current, totalCaret.current);
    totalCaret.current = null;
  }, [totalMinor]);

  function changeTotal(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const { value } = input;
    const caret = input.selectionStart ?? value.length;
    const { data } = event.nativeEvent as InputEvent;
    const digits = value.replace(".", "");
    const cents = Number(digits);
    if ((data && /\D/.test(data)) || !/^\d*\.?\d*$/.test(value) || !Number.isSafeInteger(cents)) {
      input.value = total;
      const previousCaret = Math.max(0, caret - (data?.length ?? 0));
      input.setSelectionRange(previousCaret, previousCaret);
      return;
    }

    const nextTotal = digits ? cents : null;
    const nextLength = Math.max(4, String(cents).length) + 1;
    // Formatting can add or remove leading zeroes. Anchor the caret to the digits on its right.
    const digitsAfter = value.slice(caret).replace(".", "").length;
    const dotAfter = digitsAfter > 2 || (digitsAfter === 2 && value.slice(caret).includes("."));
    const nextCaret = Math.max(0, nextLength - digitsAfter - Number(dotAfter));
    if (nextTotal === totalMinor) {
      input.value = total;
      input.setSelectionRange(nextCaret, nextCaret);
      return;
    }

    totalCaret.current = nextCaret;
    setTotalMinor(nextTotal);
  }

  function showError(message: string) {
    setError(message);
    requestAnimationFrame(() => feedbackRef.current?.focus());
  }

  async function handleSubmit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || savedTotal !== null) return;
    if (!itemName.trim()) return showError("Enter a name.");
    if (!merchant.trim()) return showError("Enter the merchant name.");
    if (!purchaseDate || !expenseCreateSchema.shape.purchaseDate.safeParse(purchaseDate).success) {
      return showError("Enter a valid purchase date.");
    }
    if (totalMinor === null) return showError("Enter a total.");

    requestId.current ??= crypto.randomUUID();
    const validation = expenseCreateSchema.safeParse({
      currency: "USD",
      sharedAdjustments: { taxMinor: 0, discountMinor: 0, feesMinor: 0 },
      requestId: requestId.current,
      source: "manual",
      status: "confirmed",
      merchant,
      purchaseDate,
      notes: notes.trim() || null,
      lines: [{
        lineTotalMinor: totalMinor,
        isBusiness: true,
        name: itemName,
        categoryId: categoryId === NO_CATEGORY ? null : categoryId,
      }],
    });
    if (!validation.success) return showError("Check the expense details and try again.");

    pending.current = true;
    setSubmitting(true);
    setError(null);
    try {
      const result = await actions.expenses.create(validation.data);
      if (result.error || !result.data) {
        const code = result.error?.code;
        const canEdit = code === "BAD_REQUEST" || code === "UNPROCESSABLE_CONTENT";
        setNeedsRetry((wasUncertain) => !canEdit && (wasUncertain || !code
          || code === "INTERNAL_SERVER_ERROR" || code === "SERVICE_UNAVAILABLE"
          || code === "GATEWAY_TIMEOUT"));
        showError(getSafeActionErrorMessage(result.error, RETRY_ERROR));
        return;
      }
      setNeedsRetry(false);
      setSavedTotal(totalMinor);
      requestAnimationFrame(() => feedbackRef.current?.focus());
    } catch {
      setNeedsRetry(true);
      showError(RETRY_ERROR);
    } finally {
      pending.current = false;
      setSubmitting(false);
    }
  }

  function addAnother() {
    requestId.current = null;
    setSavedTotal(null);
    setMerchant("");
    setPurchaseDate(today());
    setItemName("");
    setCategoryId(NO_CATEGORY);
    setNotes("");
    setTotalMinor(null);
    requestAnimationFrame(() => itemNameRef.current?.focus());
  }

  if (savedTotal !== null) {
    return (
      <div ref={feedbackRef} tabIndex={-1} className="max-w-xl space-y-4 rounded-xl border border-border bg-panel p-6">
        <div role="status">
          <h2 className="font-display text-2xl">Expense saved</h2>
          <p className="mt-1 text-muted-foreground">{formatDollars(savedTotal)} recorded for {merchant.trim()}.</p>
        </div>
        <div className="flex flex-wrap gap-3">
          <Button type="button" onClick={addAnother}>Add another expense</Button>
          <a href="/expenses" className={buttonClasses({ variant: "secondary" })}>View expenses</a>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="max-w-2xl space-y-6">
      {error && (
        <div ref={feedbackRef} tabIndex={-1} role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-destructive">
          {error}
        </div>
      )}
      <fieldset disabled={submitting || needsRetry} className="min-w-0 space-y-5">
        <legend className="mb-4 font-display text-xl">Purchase details</legend>
        <div className="space-y-1.5">
          <label htmlFor={`${formId}-item`} className="text-sm font-medium">Name</label>
          <Input id={`${formId}-item`} ref={itemNameRef} required maxLength={160} value={itemName} onChange={(e) => setItemName(e.target.value)} className="min-h-11" />
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor={`${formId}-merchant`} className="text-sm font-medium">Merchant</label>
            <Input id={`${formId}-merchant`} required maxLength={160} value={merchant} onChange={(e) => setMerchant(e.target.value)} className="min-h-11" />
          </div>
          <div className="min-w-0 space-y-1.5">
            <label htmlFor={`${formId}-date`} className="text-sm font-medium">Purchase date</label>
            <Input id={`${formId}-date`} type="date" required value={purchaseDate ?? ""} onChange={(e) => setPurchaseDate(e.target.value)} className="min-h-11" />
          </div>
          <div className="space-y-1.5">
            <label htmlFor={`${formId}-total`} className="text-sm font-medium">Total ($)</label>
            <div className="relative">
              <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-muted-foreground">$</span>
              <Input
                id={`${formId}-total`}
                ref={totalRef}
                inputMode="numeric"
                required
                value={total}
                onChange={changeTotal}
                onFocus={(event) => {
                  const input = event.currentTarget;
                  input.setSelectionRange(input.value.length, input.value.length);
                }}
                onPaste={(event) => {
                  if (!/^\d+$/.test(event.clipboardData.getData("text"))) event.preventDefault();
                }}
                className="min-h-11 pl-7 tabular-nums"
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <label htmlFor={`${formId}-category`} className="text-sm font-medium">Category</label>
            <Select value={categoryId} onValueChange={setCategoryId} disabled={submitting || needsRetry}>
              <SelectTrigger id={`${formId}-category`} className="min-h-11"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_CATEGORY}>Uncategorized</SelectItem>
                {categories.map((category) => <SelectItem key={category.id} value={category.id}>{category.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </div>
        <div className="space-y-1.5">
          <label htmlFor={`${formId}-notes`} className="text-sm font-medium">Notes <span className="font-normal text-muted-foreground">(optional)</span></label>
          <Textarea id={`${formId}-notes`} maxLength={4000} rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
      </fieldset>

      <MobileFormActions>
        <Button type="submit" disabled={submitting} className={mobileFormActionButtonClass}>
          {submitting ? "Saving…" : needsRetry ? "Retry save" : "Save expense"}
        </Button>
      </MobileFormActions>
    </form>
  );
}
