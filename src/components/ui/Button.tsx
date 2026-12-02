import { forwardRef, type ButtonHTMLAttributes, type AnchorHTMLAttributes } from "react";
import { cva } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-full font-ui text-sm font-semibold shadow-[0_3px_0_var(--button-shadow)] transition-[color,background-color,border-color,box-shadow,transform,translate] duration-150 ease-(--ease-brand) hover:-translate-y-px hover:shadow-[0_4px_0_var(--button-shadow)] active:translate-y-[3px] active:shadow-none motion-reduce:hover:translate-y-0 motion-reduce:active:translate-y-0 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-60",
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

const variants = ["primary", "secondary", "tertiary", "outline", "ghost", "danger", "ghost-danger"] as const;
const sizes = ["sm", "default", "lg"] as const;

export type ButtonVariant = (typeof variants)[number];
export type ButtonSize = (typeof sizes)[number];

type SharedProps = {
  variant?: ButtonVariant;
  size?: ButtonSize;
};

type ButtonAsButton = SharedProps &
  ButtonHTMLAttributes<HTMLButtonElement> & { href?: never };

type ButtonAsAnchor = SharedProps &
  AnchorHTMLAttributes<HTMLAnchorElement> & { href: string };

export type ButtonProps = ButtonAsButton | ButtonAsAnchor;

/**
 * Unified button component. Renders `<a>` when `href` is provided, `<button>` otherwise.
 *
 * Variants: primary | secondary | tertiary | outline | ghost | danger | ghost-danger
 * Sizes:    sm | default | lg
 *
 * All variants are defined with Tailwind utilities through CVA so callers can
 * extend them with className without depending on global component classes.
 */
export const Button = forwardRef<
  HTMLButtonElement | HTMLAnchorElement,
  ButtonProps
>(function Button(props, ref) {
  const {
    variant = "primary",
    size = "default",
    className,
    ...rest
  } = props;

  const classes = cn(buttonVariants({ variant, size }), className);

  if ("href" in rest && rest.href != null) {
    const { href, ...anchorRest } = rest as ButtonAsAnchor;
    return (
      <a
        ref={ref as React.Ref<HTMLAnchorElement>}
        href={href}
        className={classes}
        {...anchorRest}
      />
    );
  }

  const { type = "button", ...buttonRest } = rest as ButtonAsButton;
  return (
    <button
      ref={ref as React.Ref<HTMLButtonElement>}
      type={type}
      className={classes}
      {...buttonRest}
    />
  );
});
