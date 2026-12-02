import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-full font-ui text-sm font-semibold shadow-[0_3px_0_var(--button-shadow)] transition-[color,background-color,border-color,box-shadow,transform,translate] duration-150 ease-(--ease-brand) hover:-translate-y-px hover:shadow-[0_4px_0_var(--button-shadow)] active:translate-y-[3px] active:shadow-none motion-reduce:hover:translate-y-0 motion-reduce:active:translate-y-0 motion-reduce:transition-none focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-60",
  {
    variants: {
      variant: {
        primary: "border-[1.5px] border-primary bg-primary text-primary-foreground [--button-shadow:var(--primary-shadow)]",
        secondary: "border-[1.5px] border-outline-strong bg-background text-foreground [--button-shadow:var(--outline-strong)] hover:bg-accent",
        tertiary: "border-[1.5px] border-outline-strong bg-header text-foreground [--button-shadow:var(--outline-strong)] hover:bg-accent",
        outline: "border-[1.5px] border-border bg-transparent text-foreground [--button-shadow:var(--border)] hover:border-outline-strong hover:bg-accent",
        ghost: "border-[1.5px] border-transparent bg-transparent text-muted-foreground [--button-shadow:color-mix(in_oklab,var(--muted-foreground)_25%,transparent)] hover:bg-accent hover:text-foreground",
        danger: "border-[1.5px] border-destructive bg-destructive text-destructive-foreground [--button-shadow:var(--primary-shadow)] hover:bg-destructive/90",
        "ghost-danger": "border-[1.5px] border-destructive/30 bg-transparent text-destructive [--button-shadow:color-mix(in_oklab,var(--destructive)_30%,transparent)] hover:bg-destructive/10",
      },
      size: {
        sm: "px-3 py-1.5 text-meta",
        default: "px-4 py-2",
        lg: "px-6 py-3 text-base",
      },
    },
    defaultVariants: { variant: "primary", size: "default" },
  },
);

type ButtonVariants = VariantProps<typeof buttonVariants>;
export type ButtonVariant = NonNullable<ButtonVariants["variant"]>;
export type ButtonSize = NonNullable<ButtonVariants["size"]>;

type ButtonStyleProps = {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
};

export function buttonClasses({ variant, size, className }: ButtonStyleProps = {}) {
  return cn(buttonVariants({ variant, size }), className);
}
