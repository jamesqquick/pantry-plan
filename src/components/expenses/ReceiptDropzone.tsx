import { useCallback, useState } from "react";
import { useDropzone, type FileRejection } from "react-dropzone";
import { Upload } from "lucide-react";
import { softNavigate } from "@/lib/navigate";

const MAX_RECEIPT_BYTES = 10 * 1024 * 1024;
const ACCEPTED_RECEIPT_TYPES = {
  "image/jpeg": [".jpg", ".jpeg"],
  "image/png": [".png"],
  "image/webp": [".webp"],
  "application/pdf": [".pdf"],
};

type ReceiptDropzoneProps = {
  uploadUrl: string;
  hasReceipt: boolean;
};

function getRejectionMessage(rejections: FileRejection[]) {
  const errors = rejections.flatMap(({ errors }) => errors);
  if (errors.some(({ code }) => code === "file-too-large")) return "Receipt must be 10 MiB or smaller.";
  if (errors.some(({ code }) => code === "too-many-files")) return "Upload one receipt file at a time.";
  return "Choose a valid JPEG, PNG, WebP, or PDF receipt.";
}

export function ReceiptDropzone({ uploadUrl, hasReceipt }: ReceiptDropzoneProps) {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const uploadFile = useCallback(async (file: File) => {
    setUploading(true);
    setError(null);

    const form = new FormData();
    form.set("intent", "upload");
    form.set("receipt", file, file.name);

    try {
      const response = await fetch(uploadUrl, { method: "POST", body: form });
      if (!response.ok || !response.url) {
        setError("The receipt could not be uploaded. Try again.");
        setUploading(false);
        return;
      }

      const destination = new URL(response.url, window.location.origin);
      if (destination.origin !== window.location.origin) {
        setError("The receipt could not be uploaded. Try again.");
        setUploading(false);
        return;
      }

      softNavigate(`${destination.pathname}${destination.search}${destination.hash}`);
    } catch {
      setError("The receipt could not be uploaded. Try again.");
      setUploading(false);
    }
  }, [uploadUrl]);

  const onDrop = useCallback((acceptedFiles: File[], rejectedFiles: FileRejection[]) => {
    setError(null);
    if (rejectedFiles.length > 0) {
      setError(getRejectionMessage(rejectedFiles));
      return;
    }
    const [file] = acceptedFiles;
    if (file) void uploadFile(file);
  }, [uploadFile]);

  const { getInputProps, getRootProps, isDragActive } = useDropzone({
    accept: ACCEPTED_RECEIPT_TYPES,
    disabled: uploading,
    maxFiles: 1,
    maxSize: MAX_RECEIPT_BYTES,
    multiple: false,
    onDrop,
  });

  return (
    <div className="space-y-3">
      <div
        {...getRootProps({
          role: "button",
          tabIndex: 0,
          "aria-label": hasReceipt ? "Replace receipt" : "Attach a receipt",
          "aria-busy": uploading,
          className: [
            "flex min-h-52 cursor-pointer flex-col items-center justify-center gap-3 rounded-lg border-2 border-dashed px-4 py-6 text-center transition-colors",
            "border-border bg-background hover:border-outline-strong hover:bg-accent/40",
            "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
            isDragActive && "border-primary bg-accent/50",
            uploading && "cursor-wait opacity-70",
          ].filter(Boolean).join(" "),
        })}
      >
        <input {...getInputProps({ "aria-label": "Receipt file" })} />
        <Upload className="size-6 text-muted-foreground" aria-hidden="true" />
        <div className="space-y-1">
          <p className="font-medium text-foreground">
            {uploading
              ? "Please wait…"
              : isDragActive
                ? "Drop the receipt to upload it"
                : "Drop a receipt here or browse files"}
          </p>
          <p className="text-sm text-muted-foreground">JPEG, PNG, WebP, or PDF · up to 10 MiB</p>
        </div>
      </div>
      {uploading && <p role="status" className="text-sm text-muted-foreground">Uploading receipt…</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
