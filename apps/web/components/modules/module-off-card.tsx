import { Icon } from "@/components/icons";

/**
 * Phase 58 — jab module tenant ke plan mein na ho to screen ka jawab.
 *
 * 402 API par hota hai; screen par is text ke saath woh card aata hai jo batata
 * hai module kya karta, aur kahan se on hota hai. "Kuch nahi hua" se behtar hai
 * wajah batana.
 */
export function ModuleOffCard({
  name,
  reason,
  enableHint = "Turn it on in Settings → Modules.",
}: {
  name: string;
  reason?: string;
  enableHint?: string;
}) {
  return (
    <div className="rounded-xl border border-dashed p-6">
      <p className="flex items-center gap-2 font-medium">
        <Icon name="lock" className="size-4 text-muted-foreground" />
        {name} is off in your plan
      </p>
      <p className="mt-1 text-sm text-muted-foreground">
        {reason ?? "This screen stays hidden until the module is turned on — that way nobody bills against a feature you did not buy."}
      </p>
      <p className="mt-3 text-sm">{enableHint}</p>
    </div>
  );
}
