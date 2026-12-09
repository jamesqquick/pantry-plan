import { useEffect, useRef, useState, type SyntheticEvent } from "react";
import { actions } from "astro:actions";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/Dialog";
import { FormLabel } from "@/components/ui/FormLabel";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { MAX_DELIVERY_ADDRESS, type CustomerProfile } from "@/features/customers/customers.schemas";
import { getSafeActionErrorMessage } from "@/lib/safe-action-error";

interface CustomerProfileDialogProps {
  customerId?: string;
  onClose: () => void;
  onCloseFocus: () => void;
  onSaved: (profile: CustomerProfile) => void;
}

const blankDraft = { name: "", phone: "", email: "", deliveryAddress: "" };
const LOAD_ERROR = "Couldn't load this customer. Try again.";
const SAVE_ERROR = "Couldn't save this customer. Try again.";

export function CustomerProfileDialog({ customerId, onClose, onCloseFocus, onSaved }: CustomerProfileDialogProps) {
  const [draft, setDraft] = useState(customerId ? null : blankDraft);
  const [original, setOriginal] = useState<typeof blankDraft | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const changes = original && draft ? {
    ...(draft.name.trim() !== original.name ? { name: draft.name.trim() } : {}),
    ...(draft.phone.trim() !== original.phone ? { phone: draft.phone.trim() } : {}),
    ...(draft.email.trim() !== original.email ? { email: draft.email.trim() } : {}),
    ...(draft.deliveryAddress.trim() !== original.deliveryAddress ? { deliveryAddress: draft.deliveryAddress.trim() } : {}),
  } : null;
  const unchanged = changes !== null && Object.keys(changes).length === 0;

  useEffect(() => {
    if (!customerId) return;
    let active = true;
    async function load(id: string) {
      try {
        const { data, error } = await actions.customers.get({ id });
        if (!active) return;
        if (data) {
          const values = { name: data.name, phone: data.phone ?? "", email: data.email ?? "", deliveryAddress: data.deliveryAddress ?? "" };
          setDraft(values);
          setOriginal(values);
        } else {
          setLoadError(getSafeActionErrorMessage(error, LOAD_ERROR));
        }
      } catch {
        if (active) setLoadError(LOAD_ERROR);
      }
    }
    void load(customerId);
    return () => { active = false; };
  }, [customerId, attempt]);

  async function save(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    // The dialog is portaled, but React submit events still bubble to the order form.
    event.stopPropagation();
    if (!draft || saving || unchanged) return;
    const name = draft.name.trim();
    if (!name) {
      setSaveError("Enter a customer name.");
      return;
    }
    const phone = draft.phone.trim();
    const email = draft.email.trim();
    const deliveryAddress = draft.deliveryAddress.trim();
    setSaving(true);
    setSaveError(null);
    try {
      const { data, error } = customerId
        ? await actions.customers.update({ id: customerId, ...changes })
        : await actions.customers.create({ name, ...(phone ? { phone } : {}), ...(email ? { email } : {}), ...(deliveryAddress ? { deliveryAddress } : {}) });
      if (data) onSaved(data);
      else setSaveError(getSafeActionErrorMessage(error, SAVE_ERROR));
    } catch {
      setSaveError(SAVE_ERROR);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose(); }}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto"
        onOpenAutoFocus={(event) => {
          if (customerId) {
            event.preventDefault();
            titleRef.current?.focus();
          }
        }}
        onCloseAutoFocus={(event) => { event.preventDefault(); onCloseFocus(); }}
      >
        <DialogTitle ref={titleRef} tabIndex={-1} className="pr-12 font-display text-2xl text-foreground">
          {customerId ? "Edit customer" : "New customer"}
        </DialogTitle>
        <DialogDescription className="mt-2 text-sm text-muted-foreground">
          {customerId ? "Name, phone, and email updates appear on linked orders. The saved delivery address is only used to prefill new orders." :
              "The customer is saved immediately. Save the order to link them to it."}
        </DialogDescription>

        {!draft && (loadError ? (
          <div className="mt-4 space-y-3">
            <p role="alert" className="text-sm text-destructive">{loadError}</p>
            <Button variant="secondary" onClick={() => { setLoadError(null); setAttempt(attempt + 1); }}>Retry</Button>
          </div>
        ) : <p role="status" className="mt-4 text-sm text-muted-foreground">Loading customer…</p>)}

        {draft && (
          <form onSubmit={save} className="mt-4 space-y-4">
            {saveError && <p role="alert" className="text-sm text-destructive">{saveError}</p>}
            <div>
              <FormLabel htmlFor="customer-profile-name" required>Customer name</FormLabel>
              <Input id="customer-profile-name" autoComplete="name" required maxLength={200} disabled={saving} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
            </div>
            <div>
              <FormLabel htmlFor="customer-profile-phone">Phone</FormLabel>
              <Input id="customer-profile-phone" type="tel" autoComplete="tel" maxLength={50} disabled={saving} value={draft.phone} onChange={(event) => setDraft({ ...draft, phone: event.target.value })} />
            </div>
            <div>
              <FormLabel htmlFor="customer-profile-email">Email</FormLabel>
              <Input id="customer-profile-email" type="email" autoComplete="email" maxLength={254} disabled={saving} value={draft.email} onChange={(event) => setDraft({ ...draft, email: event.target.value })} />
            </div>
            <div>
              <FormLabel htmlFor="customer-profile-delivery-address">Default delivery address</FormLabel>
              <Textarea id="customer-profile-delivery-address" autoComplete="section-customer shipping street-address" maxLength={MAX_DELIVERY_ADDRESS} rows={2} disabled={saving} value={draft.deliveryAddress} onChange={(event) => setDraft({ ...draft, deliveryAddress: event.target.value })} />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={saving || unchanged}>{saving ? "Saving…" : "Save customer"}</Button>
              <Button variant="secondary" disabled={saving} onClick={onClose}>Cancel</Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
