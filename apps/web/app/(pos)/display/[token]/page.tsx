import { tenantByDisplayToken } from "@/lib/pos/display";
import { DisplayScreen } from "@/components/pos/display-screen";

export const dynamic = "force-dynamic";

/**
 * Phase 52 — customer-facing second display.
 * Tablet/counter screen par khula: sirf order number, lines aur total. Koi button nahi,
 * koi customer detail nahi — guest ko sirf jo usay dekhna chahiye wohi milta hai.
 */
export default async function DisplayPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const tenantId = await tenantByDisplayToken(token);

  if (!tenantId) {
    return (
      <main className="flex min-h-screen items-center justify-center p-6">
        <p className="text-center text-lg text-muted-foreground">Display link theek nahi hai.</p>
      </main>
    );
  }

  return <DisplayScreen token={token} />;
}
