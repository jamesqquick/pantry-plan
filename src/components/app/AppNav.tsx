import { cn } from "@/lib/utils";

const NAV_ITEMS = [
  { href: "/recipes", label: "Recipes" },
  { href: "/orders", label: "Orders" },
  { href: "/ingredients", label: "Ingredients" },
  { href: "/materials", label: "Materials" },
  { href: "/expenses", label: "Expenses" },
] as const;

function isActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** Where the nav renders: desktop header or full-screen menu. */
export type AppNavVariant = "header" | "overlay";

const VARIANT_CLASS: Record<AppNavVariant, { base: string; active: string; idle: string }> = {
  header: {
    base: "rounded-full px-3.5 py-2.5 text-sm font-semibold",
    active: "bg-nav-active text-nav-active-foreground",
    idle: "text-foreground hover:bg-header-hover",
  },
  overlay: {
    base: "rounded-full px-5 font-semibold",
    active: "bg-nav-active text-nav-active-foreground",
    idle: "text-foreground hover:bg-header-hover",
  },
};

interface NavItemProps {
  href: string;
  label: string;
  active: boolean;
  variant: AppNavVariant;
  onNavigate?: () => void;
}

function NavItem({ href, label, active, variant, onNavigate }: NavItemProps) {
  const styles = VARIANT_CLASS[variant];
  return (
    <a
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "shrink-0 whitespace-nowrap font-ui transition-colors",
        styles.base,
        active ? styles.active : styles.idle,
      )}
      onClick={onNavigate}
    >
      {label}
    </a>
  );
}

interface AppNavProps {
  /** Server-provided current pathname (from Astro.url.pathname). */
  pathname: string;
  expensesEnabled: boolean;
  variant?: AppNavVariant;
  onNavigate?: () => void;
}

export function AppNav({ pathname, expensesEnabled, variant = "header", onNavigate }: AppNavProps) {
  return (
    <>
      {NAV_ITEMS.filter(({ href }) => href !== "/expenses" || expensesEnabled).map(({ href, label }) => (
        <NavItem
          key={href}
          href={href}
          label={label}
          active={isActive(pathname, href)}
          variant={variant}
          onNavigate={onNavigate}
        />
      ))}
    </>
  );
}
