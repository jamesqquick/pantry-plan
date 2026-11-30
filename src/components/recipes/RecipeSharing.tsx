import { useCallback, useEffect, useId, useRef, useState } from "react";
import { actions } from "astro:actions";
import { Copy } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ErrorToast } from "@/components/ui/ErrorToast";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/Tooltip";
import { cn } from "@/lib/utils";

export interface RecipeSharingSettings {
  canPublish: boolean;
  initialState: { isPublic: boolean; publicUrl: string | null };
}

interface RecipeSharingProps {
  recipeId: string;
  canPublish: boolean;
  isPublic: boolean;
  publicUrl: string | null;
  savedIsPublic: boolean;
  pending: boolean;
  onToggle: () => void;
}

export function RecipeSharing({ recipeId, canPublish, isPublic, publicUrl, savedIsPublic, pending, onToggle }: RecipeSharingProps) {
  const [error, setError] = useState<string | null>(null);
  const [copyHint, setCopyHint] = useState("");
  const [copied, setCopied] = useState(false);
  const [nativeShare, setNativeShare] = useState(false);
  const [reservedUrl, setReservedUrl] = useState<string | null>(null);
  const [linkPending, setLinkPending] = useState(false);
  const [linkError, setLinkError] = useState("");
  const preparingLink = useRef(false);
  const urlInput = useRef<HTMLInputElement>(null);
  const urlId = useId();
  const disclosureId = useId();
  const dismissError = useCallback(() => setError(null), []);

  useEffect(() => setNativeShare(typeof navigator.share === "function"), []);
  useEffect(() => {
    if (!copied) return;
    const timeout = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timeout);
  }, [copied]);
  const switchDisabled = pending || (!canPublish && !savedIsPublic);
  const link = publicUrl ?? reservedUrl;
  const notice = !isPublic && savedIsPublic
    ? "Save changes to make this recipe private."
    : !canPublish
      ? isPublic ? "Public sharing is paused. You can still make this recipe private." : "Publishing is currently paused."
      : null;

  async function prepareLink() {
    if (preparingLink.current) return;
    preparingLink.current = true;
    setLinkPending(true);
    setLinkError("");
    try {
      const { data, error } = await actions.recipes.prepareSharingLink({ id: recipeId });
      if (error || !data) {
        setLinkError(error?.message || "Could not prepare the public link.");
        return;
      }
      setReservedUrl(data.publicUrl);
    } catch {
      setLinkError("Could not prepare the public link.");
    } finally {
      preparingLink.current = false;
      setLinkPending(false);
    }
  }

  async function copyLink(url: string) {
    setCopyHint("");
    setCopied(false);
    try {
      if (typeof navigator.clipboard?.writeText === "function") {
        await navigator.clipboard.writeText(url);
        setCopied(true);
        return;
      }
    } catch {
      // Fall back to selecting the link when the browser denies clipboard access.
    }
    urlInput.current?.focus();
    urlInput.current?.select();
    setCopyHint("Automatic copy is unavailable. Copy the selected link manually.");
  }

  async function shareLink(url: string) {
    if (typeof navigator.share !== "function" || navigator.canShare?.({ url }) === false) {
      return copyLink(url);
    }
    try {
      await navigator.share({ url });
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) {
        setError("Could not open device sharing. Try Copy link instead.");
      }
    }
  }

  return (
    <section aria-label="Recipe sharing" className="min-w-0 space-y-2">
      <TooltipProvider>
        <div className="flex items-center gap-3 text-sm font-semibold">
          <Tooltip>
            <TooltipTrigger asChild>
              <span tabIndex={0} className="cursor-help rounded-sm focus-visible:outline-2 focus-visible:outline-ring">Private</span>
            </TooltipTrigger>
            <TooltipContent>This recipe is only visible to you</TooltipContent>
          </Tooltip>
          <button
            type="button"
            role="switch"
            aria-label="Public recipe"
            aria-checked={isPublic}
            aria-describedby={notice ? disclosureId : undefined}
            aria-disabled={switchDisabled || undefined}
            aria-busy={pending || undefined}
            onClick={() => {
              if (switchDisabled) return;
              setCopyHint("");
              setCopied(false);
              onToggle();
              if (!isPublic && canPublish && !link) void prepareLink();
            }}
            className="flex min-h-11 min-w-11 cursor-pointer items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
          >
            <span aria-hidden="true" className={cn(
              "flex h-6 w-11 items-center rounded-full border border-outline-strong p-0.5",
              isPublic ? "justify-end bg-primary" : "bg-muted",
            )}>
              <span className={cn("size-4 rounded-full", isPublic ? "bg-primary-foreground" : "bg-foreground")} />
            </span>
          </button>
          <Tooltip>
            <TooltipTrigger asChild>
              <span tabIndex={0} className="cursor-help rounded-sm focus-visible:outline-2 focus-visible:outline-ring">Public</span>
            </TooltipTrigger>
            <TooltipContent>This recipe is public for anyone to see</TooltipContent>
          </Tooltip>
        </div>
      </TooltipProvider>
      {notice && (
        <p id={disclosureId} className="text-sm text-muted-foreground">{notice}</p>
      )}
      {isPublic && canPublish && (link ? (
        <div className="max-w-lg space-y-2 pt-2">
          <label htmlFor={urlId} className="text-sm font-semibold">Public link</label>
          <div className="relative">
            <input
              id={urlId}
              ref={urlInput}
              className="block min-h-12 w-full rounded-input border border-border bg-background pl-3 pr-12 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              readOnly
              value={link}
            />
            <TooltipProvider>
              <Tooltip open={copied} onOpenChange={(open) => {
                if (!open) setCopied(false);
              }}>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    className="absolute inset-y-0.5 right-0.5 w-11 rounded-md p-0 focus-visible:ring-inset focus-visible:ring-offset-0"
                    aria-label="Copy link"
                    disabled={pending}
                    onClick={() => void copyLink(link)}
                  >
                    <Copy className="size-4" aria-hidden="true" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="top" sideOffset={6}>Link copied</TooltipContent>
              </Tooltip>
            </TooltipProvider>
            <span role="status" className="sr-only">{copied ? "Link copied" : ""}</span>
          </div>
          {nativeShare && savedIsPublic && (
            <Button variant="secondary" size="sm" className="min-h-11" disabled={pending} onClick={() => void shareLink(link)}>Share</Button>
          )}
          <p className="text-sm text-muted-foreground">
            Messaging apps and social sites may keep a preview of this recipe after you make it private.
          </p>
          {copyHint && <p role="status" className="text-sm">{copyHint}</p>}
        </div>
      ) : (
        <div className="space-y-2 text-sm">
          {linkPending ? <p role="status">Preparing public link…</p> : (
            <>
              <p role="status">{linkError || "Could not load the public link."}</p>
              <Button variant="secondary" size="sm" disabled={pending} onClick={() => void prepareLink()}>Retry link</Button>
            </>
          )}
        </div>
      ))}
      <ErrorToast message={error} onDismiss={dismissError} />
    </section>
  );
}
