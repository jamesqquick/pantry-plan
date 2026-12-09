import type { ReactNode } from "react";

export function FormLabel({ htmlFor, required, children }: { htmlFor: string; required?: boolean; children: ReactNode }) {
  return (
    <label htmlFor={htmlFor} className="mb-1 block text-sm font-medium text-foreground">
      {children}{required && <span aria-hidden="true" className="text-destructive"> *</span>}
    </label>
  );
}
