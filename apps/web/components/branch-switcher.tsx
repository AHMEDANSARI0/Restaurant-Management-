"use client";

import { useRouter } from "next/navigation";
import { setBranchCookie } from "@/lib/branches/client";
import type { BranchOption } from "@/lib/branches/scope";

/**
 * Phase 13: header ka branch switcher.
 *
 * Sirf cookie set karta hai (`branch`), phir server components dobara render
 * hote hain — is liye har page apne aap chosen branch ka data dikhata hai.
 */
export function BranchSwitcher({
  branches,
  activeBranchId,
  label,
  inactiveLabel,
}: {
  branches: BranchOption[];
  activeBranchId: string;
  label: string;
  inactiveLabel: string;
}) {
  const router = useRouter();

  if (branches.length === 0) return null;

  return (
    <div className="flex items-center gap-1">
      <label className="sr-only" htmlFor="branch-switcher">
        {label}
      </label>
      <select
        id="branch-switcher"
        name="branch"
        defaultValue={activeBranchId}
        className="h-9 max-w-[13rem] rounded-md border border-input bg-card px-2 text-sm"
        onChange={async (event) => {
          await setBranchCookie(event.target.value);
          router.refresh();
        }}
      >
        {branches.map((branch) => (
          <option key={branch.id} value={branch.id} disabled={!branch.isActive}>
            {branch.code ? `${branch.name} · ${branch.code}` : branch.name}
            {branch.isActive ? "" : ` — ${inactiveLabel}`}
          </option>
        ))}
      </select>
    </div>
  );
}
