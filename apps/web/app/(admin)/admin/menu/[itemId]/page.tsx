import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope } from "@/lib/reports/access";
import { priceLabel } from "@/lib/billing/plan";
import {
  detailGaps,
  detailScore,
  DISH_ALLERGENS,
  DISH_TAGS,
  loadDishDetail,
  MAX_PHOTOS,
  photoUrl,
  PRICE_CHANNELS,
} from "@/lib/menu/detail";
import { PhotoUploader } from "@/components/menu/photo-uploader";
import {
  removePhotoAction,
  removeVariantAction,
  saveChannelAction,
  savePhotoAction,
  saveTagsAction,
  saveVariantAction,
} from "@/lib/menu/detail-actions";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export const dynamic = "force-dynamic";

const ERRORS: Record<string, string> = {
  photo_upload: "Photo upload nahi hui — dobara koshish karein.",
  alt_required: "Photo ka alt text (English + Urdu) likhna zaroori hai.",
  position: "Photo ka number 0 se 9 ke darmiyan ho.",
  photo: "Photo save nahi hui.",
  photo_remove: "Photo nahi hati.",
  variant_name: "Variant ka naam 1 se 40 harf ka ho.",
  variant_price: "Variant ki price sahi likhein.",
  variant: "Variant save nahi hua.",
  variant_remove: "Variant nahi hata.",
  channel: "Channel sahi nahi.",
  channel_price: "Channel ki price sahi likhein.",
  channel_reset: "Channel price reset nahi hui.",
  tags: "Tags ya allergens save nahi hue.",
};

const SAVED: Record<string, string> = {
  photo: "Photo lag gayi.",
  photo_removed: "Photo hat gayi.",
  variant: "Variant save ho gaya.",
  variant_removed: "Variant hat gaya.",
  channel: "Channel price save ho gayi.",
  channel_reset: "Channel price hata di — base price chalegi.",
  tags: "Tags aur allergens save ho gaye.",
};

const GAP_LABEL: Record<string, string> = {
  photo: "Photo nahi lagi",
  alt_ur: "Urdu alt text baki hai",
  variant: "Half/full price nahi",
  online_price: "Online/delivery price alag nahi",
  tags: "Tag nahi (veg/spicy etc.)",
  allergens: "Allergen list khali hai",
};

/** 48.2 — aik dish ki poori tafseel: photo, half/full, channel price, tags, allergens. */
export default async function DishDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ itemId: string }>;
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const { itemId } = await params;
  const query = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=/admin/menu/${itemId}`);

  const detail = await loadDishDetail(scope.tenantId, itemId);
  if (!detail) notFound();

  const gaps = detailGaps(detail);
  const score = detailScore(detail);

  return (
    <div className="space-y-4">
      <PageIntro
        icon="utensils"
        title={tr("Dish ki tafseel")}
        hint={tr("Photo, half/full, channel price aur allergens")}
      />

      <Link href="/admin/menu" className="text-sm underline">
        {tr("Wapas menu")}
      </Link>

      {query.saved ? (
        <p className="rounded-md bg-emerald-500/10 p-3 text-sm text-emerald-700">
          {tr(SAVED[query.saved] ?? "Save ho gaya")}
        </p>
      ) : null}
      {query.error ? (
        <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
          {tr(ERRORS[query.error] ?? "Nahi hua — values check karein.")}
        </p>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            <span>{detail.item.name}</span>
            {detail.item.nameUr ? <span className="text-sm font-normal">({detail.item.nameUr})</span> : null}
            <Badge variant="outline">
              {tr("base")} {priceLabel(detail.item.basePriceMinor)}
            </Badge>
            <Badge variant={score === 100 ? "secondary" : "destructive"}>
              {score}% {tr("tayyar")}
            </Badge>
          </CardTitle>
        </CardHeader>
        <CardContent className="text-sm">
          {gaps.length === 0 ? (
            <p className="text-emerald-700">{tr("Sab kuch bhara hua hai — website par ye dish mukammal dikhegi.")}</p>
          ) : (
            <ul className="list-inside list-disc space-y-1 text-muted-foreground">
              {gaps.map((gap) => (
                <li key={gap}>{tr(GAP_LABEL[gap] ?? gap)}</li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* ---------- photos ---------- */}
      <Card>
        <CardHeader>
          <CardTitle>
            {tr("Photos")} <span className="text-sm font-normal">({detail.photos.length}/{MAX_PHOTOS})</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {detail.photos.length ? (
            <ul className="grid gap-3 sm:grid-cols-3">
              {detail.photos.map((photo) => (
                <li key={photo.id} className="space-y-2 rounded-md border p-2 text-sm">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={photoUrl(photo.path)}
                    alt={photo.altEn}
                    className="h-32 w-full rounded object-cover"
                  />
                  <p className="truncate text-xs text-muted-foreground">{photo.altEn}</p>
                  <p className="truncate text-xs text-muted-foreground" dir="rtl">
                    {photo.altUr}
                  </p>
                  <div className="flex items-center justify-between">
                    {photo.isPrimary ? <Badge variant="secondary">{tr("primary")}</Badge> : <span />}
                    <form action={removePhotoAction}>
                      <input type="hidden" name="itemId" value={itemId} />
                      <input type="hidden" name="photoId" value={photo.id} />
                      <Button type="submit" variant="ghost" size="sm">
                        {tr("Hatao")}
                      </Button>
                    </form>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{tr("Abhi koi photo nahi.")}</p>
          )}

          {detail.photos.length < MAX_PHOTOS ? (
            <form action={savePhotoAction} className="grid gap-2 rounded-md border p-3 sm:grid-cols-2">
              <input type="hidden" name="itemId" value={itemId} />
              <div className="sm:col-span-2">
                <PhotoUploader
                  itemId={itemId}
                  labels={{
                    choose: tr("JPG/PNG/WebP, 5MB tak."),
                    uploading: tr("Upload ho rahi hai…"),
                    done: tr("Ho gayi"),
                    failed: tr("Upload nahi hui."),
                    tooMany: tr("5 photo se zyada nahi."),
                    size: tr("File 5MB se bari hai."),
                    type: tr("Sirf JPG, PNG ya WebP."),
                  }}
                />
              </div>
              <label className="text-sm">
                {tr("Alt text (English)")}
                <input
                  name="altEn"
                  required
                  maxLength={160}
                  className="mt-1 block w-full rounded border px-2 py-1"
                  placeholder={tr("Chicken karahi kachi kadi mein")}
                />
              </label>
              <label className="text-sm">
                {tr("Alt text (Urdu)")}
                <input
                  name="altUr"
                  required
                  maxLength={160}
                  dir="rtl"
                  className="mt-1 block w-full rounded border px-2 py-1"
                />
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="isPrimary" />
                {tr("Isay primary photo banayein")}
              </label>
              <label className="text-sm">
                {tr("Tarteeb (0–9)")}
                <input
                  name="position"
                  type="number"
                  min={0}
                  max={9}
                  defaultValue={detail.photos.length}
                  className="mt-1 block w-24 rounded border px-2 py-1"
                />
              </label>
              <div className="sm:col-span-2">
                <Button type="submit" size="sm">
                  {tr("Photo save karein")}
                </Button>
              </div>
            </form>
          ) : (
            <p className="text-sm text-muted-foreground">{tr("5 photo lag chuki hain — pehle koi hatao.")}</p>
          )}
        </CardContent>
      </Card>

      {/* ---------- variants ---------- */}
      <Card>
        <CardHeader>
          <CardTitle>{tr("Half / full aur size")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {detail.variants.length ? (
            <ul className="space-y-2 text-sm">
              {detail.variants.map((variant) => (
                <li key={variant.id} className="flex flex-wrap items-center gap-2 rounded-md border p-2">
                  <span className="font-medium">{variant.nameEn}</span>
                  {variant.nameUr ? <span dir="rtl">{variant.nameUr}</span> : null}
                  <span>{priceLabel(variant.priceMinor)}</span>
                  {variant.isDefault ? <Badge variant="secondary">{tr("default")}</Badge> : null}
                  <form action={removeVariantAction} className="ml-auto">
                    <input type="hidden" name="itemId" value={itemId} />
                    <input type="hidden" name="variantId" value={variant.id} />
                    <Button type="submit" variant="ghost" size="sm">
                      {tr("Hatao")}
                    </Button>
                  </form>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">
              {tr("Koi variant nahi — sirf base price chal rahi hai.")}
            </p>
          )}

          <form action={saveVariantAction} className="grid gap-2 rounded-md border p-3 sm:grid-cols-5">
            <input type="hidden" name="itemId" value={itemId} />
            <label className="text-sm">
              {tr("Naam (English)")}
              <input name="nameEn" required maxLength={40} className="mt-1 block w-full rounded border px-2 py-1" />
            </label>
            <label className="text-sm">
              {tr("Naam (Urdu)")}
              <input name="nameUr" maxLength={40} dir="rtl" className="mt-1 block w-full rounded border px-2 py-1" />
            </label>
            <label className="text-sm">
              {tr("Price")}
              <input name="price" required inputMode="decimal" className="mt-1 block w-full rounded border px-2 py-1" />
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="isDefault" />
              {tr("default")}
            </label>
            <div className="flex items-end">
              <Button type="submit" size="sm">
                {tr("Variant jorein")}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* ---------- channel price ---------- */}
      <Card>
        <CardHeader>
          <CardTitle>{tr("Channel price")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p className="text-muted-foreground">
            {tr("Khaali chhor dein to base price chalegi. Delivery par zyada lena ho to yahan likhein.")}
          </p>
          <ul className="space-y-2">
            {PRICE_CHANNELS.map((channel) => {
              const override = detail.channels[channel.key];
              return (
                <li key={channel.key} className="flex flex-wrap items-end gap-3 rounded-md border p-2">
                  <div className="min-w-40">
                    <p className="font-medium">{tr(channel.label)}</p>
                    <p className="text-xs text-muted-foreground">{tr(channel.hint)}</p>
                  </div>
                  <Badge variant="outline">
                    {tr("chal rahi")}: {priceLabel(detail.effectivePrices[channel.key as "dine_in"])}
                  </Badge>
                  <form action={saveChannelAction} className="ml-auto flex items-end gap-2">
                    <input type="hidden" name="itemId" value={itemId} />
                    <input type="hidden" name="channel" value={channel.key} />
                    <label className="text-xs">
                      {tr("Price")}
                      <input
                        name="price"
                        inputMode="decimal"
                        defaultValue={override ? (override.priceMinor / 100).toString() : ""}
                        placeholder={(detail.item.basePriceMinor / 100).toString()}
                        className="mt-1 block w-28 rounded border px-2 py-1"
                      />
                    </label>
                    <Button type="submit" size="sm" variant="outline">
                      {tr("Save")}
                    </Button>
                  </form>
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>

      {/* ---------- tags + allergens ---------- */}
      <Card>
        <CardHeader>
          <CardTitle>{tr("Tags aur allergens")}</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={saveTagsAction} className="space-y-4 text-sm">
            <input type="hidden" name="itemId" value={itemId} />
            <fieldset>
              <legend className="mb-2 font-medium">{tr("Tags")}</legend>
              <div className="flex flex-wrap gap-3">
                {DISH_TAGS.map((tag) => (
                  <label key={tag} className="flex items-center gap-2">
                    <input type="checkbox" name="tags" value={tag} defaultChecked={detail.tags.includes(tag)} />
                    <span>{tr(tag)}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend className="mb-2 font-medium">{tr("Allergens")}</legend>
              <div className="flex flex-wrap gap-3">
                {DISH_ALLERGENS.map((allergen) => (
                  <label key={allergen} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      name="allergens"
                      value={allergen}
                      defaultChecked={detail.allergens.includes(allergen)}
                    />
                    <span>{tr(allergen)}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <Button type="submit" size="sm">
              {tr("Tags save karein")}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
