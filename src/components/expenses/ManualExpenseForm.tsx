import { useId, useRef, useState, type SyntheticEvent } from "react";
import { actions } from "astro:actions";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { MobileFormActions, mobileFormActionButtonClass } from "@/components/ui/MobileFormActions";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/Select";
import { Textarea } from "@/components/ui/Textarea";
import { calculateExpenseTotals, ExpenseCalculationError } from "@/features/expenses/expense-totals";
import { expenseCreateSchema } from "@/features/expenses/expenses.schemas";
import { centsToDollarsInput, dollarsInputToCents, formatDollars } from "@/lib/money";
import { getSafeActionErrorMessage } from "@/lib/safe-action-error";

type InitialExpense = {
  merchant?: string | null;
  purchaseDate?: string | null;
  itemName?: string | null;
  categoryId?: string | null;
  lineTotalMinor?: number | null;
  taxMinor?: number | null;
  discountMinor?: number | null;
  feesMinor?: number | null;
  notes?: string | null;
};

type ManualExpenseFormProps = {
  categories: { id: string; name: string }[];
  initialExpense?: InitialExpense;
};

const NO_CATEGORY = "uncategorized";
const RETRY_ERROR = "Couldn't confirm the save. Check your connection and retry to avoid a duplicate.";
const adjustmentFields = [
  { key: "taxMinor", label: "Tax ($)" },
  { key: "discountMinor", label: "Discount ($)" },
  { key: "feesMinor", label: "Fees ($)" },
] as const;

function initialMoneyForm(initialExpense: InitialExpense) {
  const text = (cents: number | null | undefined) => cents == null ? "" : centsToDollarsInput(cents);
  return {
    amount: text(initialExpense.lineTotalMinor),
    taxMinor: text(initialExpense.taxMinor),
    discountMinor: text(initialExpense.discountMinor),
    feesMinor: text(initialExpense.feesMinor),
  };
}

function purchaseAmounts(money: ReturnType<typeof initialMoneyForm>) {
  const amount = dollarsInputToCents(money.amount);
  if (amount === null) return { error: "Enter an amount with up to two decimal places." } as const;
  const adjustment = (text: string) => text.trim() ? dollarsInputToCents(text) : 0;
  const taxMinor = adjustment(money.taxMinor);
  const discountMinor = adjustment(money.discountMinor);
  const feesMinor = adjustment(money.feesMinor);
  if (taxMinor === null || discountMinor === null || feesMinor === null) {
    return { error: "Enter tax, discount, and fees with up to two decimal places, or leave them blank." } as const;
  }
  if (discountMinor > amount) return { error: "The discount can't be more than the amount before adjustments." } as const;

  // A single line owns all its adjustments, including any fee on a zero-priced item.
  const input = {
    currency: "USD" as const,
    sharedAdjustments: { taxMinor: 0, discountMinor: 0, feesMinor: 0 },
    lines: [{ lineTotalMinor: amount, isBusiness: true, adjustments: { taxMinor, discountMinor, feesMinor } }] as const,
  };
  try {
    return { input, total: calculateExpenseTotals(input).transactionTotalMinor } as const;
  } catch (error) {
    if (!(error instanceof ExpenseCalculationError)) throw error;
    return { error: error.message } as const;
  }
}

export function ManualExpenseForm({ categories, initialExpense = {} }: ManualExpenseFormProps) {
  const formId = useId();
  const [merchant, setMerchant] = useState(initialExpense.merchant ?? "");
  const [purchaseDate, setPurchaseDate] = useState(initialExpense.purchaseDate ?? "");
  const [itemName, setItemName] = useState(initialExpense.itemName ?? "");
  const [categoryId, setCategoryId] = useState(initialExpense.categoryId ?? NO_CATEGORY);
  const [notes, setNotes] = useState(initialExpense.notes ?? "");
  const [money, setMoney] = useState(() => initialMoneyForm(initialExpense));
  const [submitting, setSubmitting] = useState(false);
  const [needsRetry, setNeedsRetry] = useState(false);
  const [savedTotal, setSavedTotal] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(false);
  const requestId = useRef<string | null>(null);
  const feedbackRef = useRef<HTMLDivElement>(null);
  const merchantRef = useRef<HTMLInputElement>(null);
  const preview = purchaseAmounts(money);
  const fallbackName = categories.find((category) => category.id === categoryId)?.name
    ?? (merchant.trim() ? `Purchase from ${merchant.trim()}`.slice(0, 160) : "Business purchase");

  function showError(message: string) {
    setError(message);
    requestAnimationFrame(() => feedbackRef.current?.focus());
  }

  async function handleSubmit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || savedTotal !== null) return;
    if (!merchant.trim()) return showError("Enter the merchant name.");
    if (!purchaseDate || !expenseCreateSchema.shape.purchaseDate.safeParse(purchaseDate).success) {
      return showError("Enter a valid purchase date.");
    }
    if (!preview.input) return showError(preview.error);

    requestId.current ??= crypto.randomUUID();
    const validation = expenseCreateSchema.safeParse({
      ...preview.input,
      requestId: requestId.current,
      source: "manual",
      status: "confirmed",
      merchant,
      purchaseDate,
      notes: notes.trim() || null,
      lines: [{
        ...preview.input.lines[0],
        name: itemName.trim() || fallbackName,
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
      setSavedTotal(preview.total);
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
    setPurchaseDate("");
    setItemName("");
    setCategoryId(NO_CATEGORY);
    setNotes("");
    setMoney(initialMoneyForm({}));
    requestAnimationFrame(() => merchantRef.current?.focus());
  }

  if (savedTotal !== null) {
    return (
      <div ref={feedbackRef} tabIndex={-1} className="max-w-xl space-y-4 rounded-xl border border-border bg-panel p-6">
        <div role="status">
          <h2 className="font-display text-2xl">Expense saved</h2>
          <p className="mt-1 text-muted-foreground">{formatDollars(savedTotal)} recorded for {merchant.trim()}.</p>
        </div>
        <Button type="button" onClick={addAnother}>Add another expense</Button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-x-12">
      {error && (
        <div ref={feedbackRef} tabIndex={-1} role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-destructive lg:col-span-2">
          {error}
        </div>
      )}
      <fieldset disabled={submitting || needsRetry} className="min-w-0 space-y-5">
        <legend className="mb-4 font-display text-xl">Purchase details</legend>
        <div className="grid gap-5 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor={`${formId}-merchant`} className="text-sm font-medium">Merchant</label>
            <Input id={`${formId}-merchant`} ref={merchantRef} required maxLength={160} value={merchant} onChange={(e) => setMerchant(e.target.value)} className="min-h-11" />
          </div>
          <div className="min-w-0 space-y-1.5">
            <label htmlFor={`${formId}-date`} className="text-sm font-medium">Purchase date</label>
            <Input id={`${formId}-date`} type="date" required value={purchaseDate} onChange={(e) => setPurchaseDate(e.target.value)} className="min-h-11" />
          </div>
          <div className="space-y-1.5">
            <label htmlFor={`${formId}-amount`} className="text-sm font-medium">Amount before adjustments ($)</label>
            <Input id={`${formId}-amount`} inputMode="decimal" required maxLength={20} value={money.amount} onChange={(e) => setMoney({ ...money, amount: e.target.value })} className="min-h-11" />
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
          <label htmlFor={`${formId}-item`} className="text-sm font-medium">Item name <span className="font-normal text-muted-foreground">(optional)</span></label>
          <Input id={`${formId}-item`} aria-describedby={`${formId}-item-help`} maxLength={160} value={itemName} onChange={(e) => setItemName(e.target.value)} className="min-h-11" />
          <p id={`${formId}-item-help`} className="break-words text-sm text-muted-foreground">If left blank, the item will be named “{fallbackName}”.</p>
        </div>
        <div className="space-y-2 border-t border-border pt-5">
          <p className="text-sm text-muted-foreground">Add tax, a discount, or fees if they aren’t already included.</p>
          <div className="grid gap-4 sm:grid-cols-3">
            {adjustmentFields.map(({ key, label }) => (
              <div key={key} className="space-y-1.5">
                <label htmlFor={`${formId}-${key}`} className="text-sm font-medium">{label}</label>
                <Input id={`${formId}-${key}`} inputMode="decimal" maxLength={20} value={money[key]} onChange={(e) => setMoney({ ...money, [key]: e.target.value })} className="min-h-11" />
              </div>
            ))}
          </div>
        </div>
        <div className="space-y-1.5">
          <label htmlFor={`${formId}-notes`} className="text-sm font-medium">Notes <span className="font-normal text-muted-foreground">(optional)</span></label>
          <Textarea id={`${formId}-notes`} maxLength={4000} rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
      </fieldset>

      <aside aria-label="Expense total" className="lg:sticky lg:top-24 lg:self-start">
        <div className="space-y-3 rounded-xl border border-border bg-panel p-5 sm:p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2" aria-live="polite">
            <span className="text-sm font-medium">Total paid</span>
            {preview.total !== undefined
              ? <strong className="break-all text-xl tabular-nums">{formatDollars(preview.total)}</strong>
              : <span className="text-sm text-muted-foreground">{money.amount.trim() ? "Check amounts" : "Enter an amount"}</span>}
          </div>
          <p className="text-sm text-muted-foreground">The full amount will be recorded as business spending.</p>
        </div>
      </aside>

      <MobileFormActions className="sm:justify-start lg:col-span-2">
        <Button type="submit" disabled={submitting} className={mobileFormActionButtonClass}>
          {submitting ? "Saving…" : needsRetry ? "Retry save" : "Save expense"}
        </Button>
      </MobileFormActions>
    </form>
  );
}
