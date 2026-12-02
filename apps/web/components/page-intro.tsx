import { Icon, type IconName } from "@/components/icons";

/**
 * Phase 17 — har page ke upar ek line: "ye page kya karta hai".
 *
 * Owner ko guess nahi karna parta. Hint wahi hoti hai jo menu (sidebar) mein us
 * link ke neeche likhi hai — is liye menu aur page kabhi alag baat nahi kehte.
 * Icon bhi wahi hai jo us area ka hai (Stock = box, Refunds = rotate-ccw …).
 */
export function PageIntro({
  title,
  hint,
  icon,
  className = "",
}: {
  title: string;
  hint?: string;
  icon?: IconName;
  className?: string;
}) {
  return (
    <div className={className}>
      <h1 className="flex items-center gap-2 font-heading text-2xl font-bold tracking-tight">
        {icon && <Icon name={icon} className="size-5 text-muted-foreground" />}
        {title}
      </h1>
      {hint && <p className="mt-1 max-w-prose text-sm leading-snug text-muted-foreground">{hint}</p>}
    </div>
  );
}
