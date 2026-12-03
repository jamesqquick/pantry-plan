import { useRef, useState } from "react";
import { actions } from "astro:actions";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { softNavigate } from "@/lib/navigate";
import { getSafeActionErrorMessage } from "@/lib/safe-action-error";

const fallback = "Couldn't confirm deletion. Check the expense list before retrying.";

export function DeleteExpenseButton({ id, revision }: { id: string; revision: string }) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const deleting = useRef(false);

  async function remove() {
    if (deleting.current) return;
    deleting.current = true;
    setPending(true);
    setError(null);
    try {
      const result = await actions.expenses.delete({ id, revision });
      if (result.data) {
        softNavigate("/expenses");
        return;
      }
      setError(getSafeActionErrorMessage(result.error, fallback));
    } catch {
      setError(fallback);
    }
    deleting.current = false;
    setPending(false);
  }

  return (
    <>
      <Button type="button" variant="ghost-danger" onClick={() => setOpen(true)}>
        <Trash2 className="size-4 shrink-0" aria-hidden="true" />
        Delete expense
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={(next) => { setOpen(next); if (!next) setError(null); }}
        title="Delete expense?"
        description="This permanently removes the expense from your records."
        confirmLabel="Delete expense"
        pendingLabel="Deleting…"
        pending={pending}
        error={error}
        onConfirm={remove}
      />
    </>
  );
}
