import { redirect } from "next/navigation";
import Link from "next/link";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope } from "@/lib/reports/access";
import { loadReviews } from "@/lib/website/data";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { moderateReviewAction } from "./actions";

export const dynamic = "force-dynamic";

/** Phase 46.6 — reviews ki manzoori (approve / hide / reply). */
export default async function ReviewsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; saved?: string; error?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/reviews");

  const status = ["pending", "approved", "hidden"].includes(params.status ?? "")
    ? (params.status as "pending" | "approved" | "hidden")
    : null;

  const reviews = await loadReviews(scope.tenantId, status);

  return (
    <div className="space-y-4">
      <PageIntro icon="star" title={tr("Reviews")} hint={tr("Guest reviews — approve, hide ya jawab")} />

      {params.saved ? (
        <p className="rounded-md border border-emerald-600/40 bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100">
          {tr("Review update ho gaya.")}
        </p>
      ) : null}
      {params.error ? (
        <p className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{tr("Update nahi hua.")}</p>
      ) : null}

      <div className="flex flex-wrap gap-1.5 text-sm">
        {[
          { key: "", label: tr("Sab") },
          { key: "pending", label: tr("Pending") },
          { key: "approved", label: tr("Approved") },
          { key: "hidden", label: tr("Hidden") },
        ].map((tab) => (
          <Link
            key={tab.key || "all"}
            href={tab.key ? `/admin/reviews?status=${tab.key}` : "/admin/reviews"}
            className={
              (params.status ?? "") === tab.key
                ? "rounded-full border border-primary bg-primary px-3 py-1 text-primary-foreground"
                : "rounded-full border px-3 py-1 text-muted-foreground"
            }
          >
            {tab.label}
          </Link>
        ))}
      </div>

      {reviews.length === 0 ? (
        <p className="text-sm text-muted-foreground">{tr("Is list mein koi review nahi.")}</p>
      ) : (
        <div className="space-y-3">
          {reviews.map((review) => (
            <Card key={review.id}>
              <CardHeader>
                <CardTitle className="flex flex-wrap items-center gap-2 text-sm">
                  <span>{review.rating} / 5</span>
                  {review.itemName ? <span className="text-muted-foreground">· {review.itemName}</span> : null}
                  <span className="ms-auto text-xs font-normal text-muted-foreground">
                    {review.status} · {review.source} · {review.createdAt.slice(0, 10)}
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                {review.body ? <p>{review.body}</p> : null}
                {review.customerName ? (
                  <p className="text-xs text-muted-foreground">{review.customerName}</p>
                ) : null}

                <form action={moderateReviewAction} className="flex flex-wrap items-end gap-2">
                  <input type="hidden" name="id" value={review.id} />
                  <label className="flex-1 text-xs">
                    <span className="text-muted-foreground">{tr("Jawab (optional)")}</span>
                    <input
                      name="reply"
                      defaultValue={review.reply ?? ""}
                      maxLength={600}
                      className="mt-1 min-h-[40px] w-full rounded-md border bg-background px-2"
                    />
                  </label>
                  <Button type="submit" name="status" value="approved" className="min-h-[40px]">
                    {tr("Approve")}
                  </Button>
                  <Button type="submit" name="status" value="hidden" variant="outline" className="min-h-[40px]">
                    {tr("Hide")}
                  </Button>
                </form>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
