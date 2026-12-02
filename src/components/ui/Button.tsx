import { forwardRef, type ButtonHTMLAttributes, type AnchorHTMLAttributes } from "react";
import { buttonClasses, type ButtonSize, type ButtonVariant } from "./button-styles";

export type { ButtonSize, ButtonVariant } from "./button-styles";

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

  const classes = buttonClasses({ variant, size, className });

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
