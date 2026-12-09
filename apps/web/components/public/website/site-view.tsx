import Link from "next/link";
import { AnalyticsLoader } from "@/components/consent/analytics-loader";
import { CookieConsent } from "@/components/consent/cookie-consent";
import {
  MAX_GALLERY_IMAGES,
  pagePath,
  parseLines,
  type SectionContent,
  type SectionKind,
} from "@/lib/website/sections";
import type { PublicSite } from "@/lib/website/data";
import type { Translate } from "@/lib/i18n/server";
import { ContactForm } from "@/components/public/website/contact-form";
import { DeliveryCheckBox } from "@/components/public/website/delivery-check";
import { ReviewForm } from "@/components/public/website/review-form";
import { formatMoney } from "@/lib/inventory/format";
import { menuPhotoUrl, pickSource, requireAlt } from "@/lib/website/images";
import { AddToCartButton, SiteCartBar } from "@/components/public/website/site-cart";
import {
  ALLERGEN_FILTERS,
  DIET_FILTERS,
  toggleFilterHref,
  type MenuFilter,
  type SiteLiveData,
} from "@/lib/website/marketing";
import { contactAction, checkDeliveryAction, reviewAction } from "@/app/(public)/site/[slug]/actions";

export type SiteLive = SiteLiveData;

function toLines(raw: string | undefined): string[] {
  return (raw ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

function ctaHref(raw: string | undefined): string | null {
  const href = (raw ?? "").trim();
  if (!href) return null;
  if (href.startsWith("/") || href.startsWith("https://")) return href;
  return null;
}

function SectionBody({ content }: { content: SectionContent }) {
  const lines = toLines(content.body);

  return (
    <div className="mt-3 space-y-2 text-sm leading-relaxed text-muted-foreground">
      {lines.map((line, index) => (
        <p key={`${index}-${line.slice(0, 12)}`}>{line}</p>
      ))}
    </div>
  );
}

function SectionBlock({
  kind,
  content,
  tr,
  live,
  slug,
}: {
  kind: SectionKind;
  content: SectionContent;
  tr: Translate;
  live: SiteLive;
  slug: string;
}) {
  const heading = content.heading?.trim();
  const href = ctaHref(content.ctaHref);

  if (kind === "hero") {
    return (
      <section className="rounded-xl border bg-card p-5 sm:p-8">
        <h1 className="font-heading text-2xl font-bold tracking-tight sm:text-4xl">
          {heading || tr("Welcome")}
        </h1>
        {content.body ? (
          <p className="mt-3 max-w-prose text-sm text-muted-foreground sm:text-base">{content.body}</p>
        ) : null}
        {href && content.ctaLabel ? (
          <Link
            href={href}
            className="mt-5 inline-flex min-h-[48px] items-center justify-center rounded-md bg-primary px-6 text-sm font-medium text-primary-foreground"
          >
            {content.ctaLabel}
          </Link>
        ) : null}
        {content.imageUrl ? (
          <div className="mt-5 overflow-hidden rounded-lg border">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={content.imageUrl} alt={heading || tr("Welcome")} className="h-56 w-full object-cover sm:h-72" />
          </div>
        ) : null}
      </section>
    );
  }

  if (kind === "gallery") {
    const images = parseLines(content.images ?? "", MAX_GALLERY_IMAGES);
    if (images.length === 0) return null;

    return (
      <section>
        {heading ? <h2 className="font-heading text-lg font-semibold">{heading}</h2> : null}
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {images.map((src) => (
            <div key={src} className="overflow-hidden rounded-lg border">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={src} alt={heading || tr("Gallery")} className="h-32 w-full object-cover sm:h-40" />
            </div>
          ))}
        </div>
      </section>
    );
  }

  if (kind === "location") {
    return (
      <section className="rounded-xl border bg-card p-5">
        <h2 className="font-heading text-lg font-semibold">{heading || tr("Location")}</h2>
        <SectionBody content={content} />
        <div className="mt-3 flex flex-wrap gap-3 text-sm">
          {content.phone ? (
            <a className="underline" href={`tel:${content.phone.replace(/\s+/g, "")}`}>
              {content.phone}
            </a>
          ) : null}
          {content.mapUrl ? (
            <a className="underline" href={content.mapUrl} target="_blank" rel="noreferrer">
              {tr("Open map")}
            </a>
          ) : null}
        </div>
        {content.deliveryCheck === "off" ? null : (
          <div className="mt-4">
            <DeliveryCheckBox slug={slug} initial={live.delivery} check={checkDeliveryAction} />
          </div>
        )}
      </section>
    );
  }

  if (kind === "faq") {
    const lines = toLines(content.body);

    return (
      <section>
        {heading ? <h2 className="font-heading text-lg font-semibold">{heading}</h2> : null}
        <dl className="mt-3 space-y-3">
          {lines.map((line, index) =>
            index % 2 === 0 ? (
              <div key={`${index}-${line.slice(0, 12)}`} className="rounded-md border p-3">
                <dt className="text-sm font-medium">{line}</dt>
                {lines[index + 1] ? (
                  <dd className="mt-1 text-sm text-muted-foreground">{lines[index + 1]}</dd>
                ) : null}
              </div>
            ) : null,
          )}
        </dl>
      </section>
    );
  }

  if (kind === "opening-hours") {
    const lines = toLines(content.body);
    if (lines.length === 0) return null;

    return (
      <section className="rounded-xl border bg-card p-5">
        <h2 className="font-heading text-lg font-semibold">{heading || tr("Opening hours")}</h2>
        <ul className="mt-3 space-y-1 text-sm">
          {lines.map((line) => (
            <li key={line} className="flex items-center justify-between gap-3 border-b py-1 last:border-b-0">
              <span>{line}</span>
            </li>
          ))}
        </ul>
        {content.note ? <p className="mt-2 text-xs text-muted-foreground">{content.note}</p> : null}
      </section>
    );
  }

  if (kind === "how-it-works") {
    const steps = toLines(content.body);
    if (steps.length === 0) return null;

    return (
      <section>
        <h2 className="font-heading text-lg font-semibold">{heading}</h2>
        <ol className="mt-3 grid gap-2 sm:grid-cols-3">
          {steps.map((step, index) => (
            <li key={`${index}-${step.slice(0, 10)}`} className="rounded-lg border bg-card p-4">
              <span className="text-xs font-semibold text-muted-foreground">{index + 1}</span>
              <p className="mt-1 text-sm">{step}</p>
            </li>
          ))}
        </ol>
        {href && content.ctaLabel ? (
          <Link href={href} className="mt-4 inline-flex min-h-[44px] items-center text-sm font-medium underline">
            {content.ctaLabel}
          </Link>
        ) : null}
      </section>
    );
  }

  if (kind === "featured-dishes" || kind === "menu-grid" || kind === "deals-and-combos") {
    const lines = toLines(content.body);
    const wanted = parseLines(content.items ?? "", 12);
    const liveItems =
      kind === "featured-dishes"
        ? live.menu.items.filter((item) => item.tags.includes("chef_pick") || item.tags.includes("popular")).slice(0, 6)
        : wanted.length > 0
          ? live.menu.items.filter((item) => wanted.includes(item.name)).slice(0, 12)
          : live.menu.items.slice(0, 24);

    const filter: MenuFilter = live.menu.filter;

    return (
      <section>
        <h2 className="font-heading text-lg font-semibold">{heading}</h2>

        {kind === "menu-grid" && live.menu.items.length > 0 ? (
          <div className="mt-3 flex flex-wrap gap-1.5" aria-label={tr("Menu filters")}>
            {DIET_FILTERS.map((diet) => (
              <Link
                key={diet}
                href={toggleFilterHref(live.basePath, filter, { diet })}
                aria-current={filter.diet === diet ? "true" : undefined}
                className={
                  filter.diet === diet
                    ? "rounded-full border border-primary bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground"
                    : "rounded-full border px-2.5 py-1 text-xs text-muted-foreground hover:bg-muted"
                }
              >
                {tr(dietLabel(diet))}
              </Link>
            ))}
            {ALLERGEN_FILTERS.slice(0, 5).map((free) => (
              <Link
                key={free}
                href={toggleFilterHref(live.basePath, filter, { free })}
                aria-current={filter.free === free ? "true" : undefined}
                className={
                  filter.free === free
                    ? "rounded-full border border-primary bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground"
                    : "rounded-full border px-2.5 py-1 text-xs text-muted-foreground hover:bg-muted"
                }
              >
                {tr("No {allergen}", { allergen: tr(dietLabel(free)) })}
              </Link>
            ))}
          </div>
        ) : null}

        {liveItems.length > 0 ? (
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {liveItems.map((item) => (
              <li key={item.id} className="rounded-lg border bg-card p-4">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="text-sm font-medium">{item.name}</p>
                  {item.variants.length === 0 ? (
                    <p className="text-sm font-semibold tabular-nums">{formatMoney(item.priceMinor, 0)}</p>
                  ) : null}
                </div>
                {item.photo ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={pickSource(item.photo.sizes, 400) ?? menuPhotoUrl(item.photo.path)}
                    alt={requireAlt(item.photo.altEn)}
                    loading="lazy"
                    className="mt-2 h-40 w-full rounded object-cover"
                  />
                ) : null}
                {item.variants.length > 0 ? (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {item.variants
                      .map((variant) => `${variant.nameEn} ${formatMoney(variant.priceMinor, 0)}`)
                      .join(" · ")}
                  </p>
                ) : null}
                <p className="mt-1 text-xs text-muted-foreground">
                  {item.category}
                  {item.available ? "" : ` · ${tr("Sold out today")}`}
                </p>
                {item.allergens.length > 0 ? (
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    {tr("Contains")}: {item.allergens.join(", ")}
                  </p>
                ) : null}
                {live.order.canOrder ? (
                  <AddToCartButton
                    slug={slug}
                    itemId={item.id}
                    name={item.name}
                    currency={live.order.currency}
                    unitPriceMinor={item.priceMinor}
                    variants={item.variants.map((variant) => ({
                      id: variant.id,
                      name: variant.nameEn,
                      priceMinor: variant.priceMinor,
                    }))}
                    modifiers={item.modifiers}
                    labels={{
                      add: tr("Cart mein daalein"),
                      added: tr("Cart mein hai"),
                      cart: tr("Cart"),
                      empty: tr("Cart khali hai."),
                      checkout: tr("Checkout"),
                      remove: tr("Kam karein"),
                      variant: [tr("Size chunein")],
                      variantNames: item.variants.map((variant) => variant.nameEn),
                      quantities: tr("Zyada karein"),
                      choose: tr("Options chunein"),
                      chooseTitle: tr("Is dish ke saath kya chahiye"),
                      required: tr("Lazmi"),
                      optional: tr("Marzi"),
                      upTo: tr("zyada se zyada"),
                      save: tr("Cart mein daalein"),
                      edit: tr("Badlein"),
                      cancel: tr("Wapas"),
                      extra: tr("+"),
                    }}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}

        {lines.length > 0 ? (
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {lines.map((line) => {
              const [title, ...rest] = line.split(/\s+[—-]\s+|\s*\|\s*/);
              const detail = rest.join(" · ").trim();

              return (
                <li key={line} className="rounded-lg border bg-card p-4">
                  <p className="text-sm font-medium">{title.trim()}</p>
                  {detail ? <p className="mt-1 text-sm text-muted-foreground">{detail}</p> : null}
                </li>
              );
            })}
          </ul>
        ) : null}
        {href && content.ctaLabel ? (
          <Link href={href} className="mt-4 inline-flex min-h-[44px] items-center text-sm font-medium underline">
            {content.ctaLabel}
          </Link>
        ) : null}
      </section>
    );
  }

  if (kind === "testimonials") {
    const lines = toLines(content.body);
    const guests = live.reviews;
    if (lines.length === 0 && guests.reviews.length === 0 && !live.orderToken) return null;

    return (
      <section>
        <h2 className="font-heading text-lg font-semibold">{heading || tr("What guests say")}</h2>
        {guests.average !== null ? (
          <p className="mt-1 text-sm text-muted-foreground">
            {tr("{average} out of 5 from {count} guest reviews.", {
              average: guests.average.toFixed(1),
              count: String(guests.count),
            })}
          </p>
        ) : null}

        {guests.reviews.length > 0 ? (
          <ul className="mt-3 space-y-2">
            {guests.reviews.map((review) => (
              <li key={review.id} className="rounded-lg border bg-card p-4 text-sm">
                <p className="font-medium">
                  {review.rating} / 5{review.itemName ? ` · ${review.itemName}` : ""}
                </p>
                {review.body ? <p className="mt-1 text-muted-foreground">{review.body}</p> : null}
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {review.customerName ? `${review.customerName} · ` : ""}
                  {review.createdAt.slice(0, 10)}
                </p>
                {review.reply ? (
                  <p className="mt-2 rounded-md bg-muted/50 p-2 text-xs">{review.reply}</p>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}

        {lines.length > 0 ? (
          <ul className="mt-3 space-y-2">
            {lines.map((line) => (
              <li key={line} className="rounded-lg border bg-card p-4 text-sm">
                {line}
              </li>
            ))}
          </ul>
        ) : null}

        {live.orderToken && live.orderItems.length > 0 ? (
          <div className="mt-4 rounded-lg border bg-card p-4">
            <p className="text-sm font-medium">{tr("Rate what you ordered")}</p>
            <ReviewForm
              slug={slug}
              orderToken={live.orderToken}
              items={live.orderItems}
              send={reviewAction}
            />
          </div>
        ) : null}
      </section>
    );
  }

  if (kind === "location-map") {
    return (
      <section className="rounded-xl border bg-card p-5">
        <h2 className="font-heading text-lg font-semibold">{heading || tr("Find us")}</h2>
        {content.body ? <p className="mt-2 text-sm text-muted-foreground">{content.body}</p> : null}
        <div className="mt-3 flex flex-wrap gap-3 text-sm">
          {content.phone ? (
            <a className="underline" href={`tel:${content.phone.replace(/\s+/g, "")}`}>
              {content.phone}
            </a>
          ) : null}
          {content.mapUrl ? (
            <a className="underline" href={content.mapUrl} target="_blank" rel="noreferrer">
              {tr("Open map")}
            </a>
          ) : null}
        </div>
        {content.deliveryCheck === "off" ? null : (
          <div className="mt-4">
            <DeliveryCheckBox slug={slug} initial={live.delivery} check={checkDeliveryAction} />
          </div>
        )}
      </section>
    );
  }

  if (kind === "contact") {
    return (
      <section className="rounded-xl border bg-card p-5">
        <h2 className="font-heading text-lg font-semibold">{heading}</h2>
        {content.body ? <p className="mt-2 text-sm text-muted-foreground">{content.body}</p> : null}
        <div className="mt-3 flex flex-wrap gap-3 text-sm">
          {content.phone ? (
            <a className="underline" href={`tel:${content.phone.replace(/\s+/g, "")}`}>
              {content.phone}
            </a>
          ) : null}
          {content.email ? (
            <a className="underline" href={`mailto:${content.email}`}>
              {content.email}
            </a>
          ) : null}
        </div>
        {content.form === "off" ? null : <ContactForm slug={slug} send={contactAction} />}
      </section>
    );
  }

  if (kind === "footer") {
    const phones = parseLines(content.phones ?? "", 4);
    const socials = parseLines(content.socials ?? "", 6);

    return (
      <section className="rounded-xl border bg-muted/40 p-5 text-sm">
        <p className="font-heading font-semibold">{heading}</p>
        {content.body ? <p className="mt-1 text-muted-foreground">{content.body}</p> : null}
        {phones.length > 0 ? (
          <p className="mt-2 text-muted-foreground">{phones.join(" · ")}</p>
        ) : null}
        {socials.length > 0 ? (
          <ul className="mt-3 flex flex-wrap gap-3">
            {socials.map((url) => (
              <li key={url}>
                <a className="underline" href={url} target="_blank" rel="noreferrer">
                  {url.replace(/^https:\/\//, "").split("/")[0]}
                </a>
              </li>
            ))}
          </ul>
        ) : null}
      </section>
    );
  }

  if (kind === "cta") {
    return (
      <section className="rounded-xl border bg-muted/40 p-5 text-center">
        <h2 className="font-heading text-lg font-semibold">{heading}</h2>
        {content.body ? <p className="mt-2 text-sm text-muted-foreground">{content.body}</p> : null}
        {href && content.ctaLabel ? (
          <Link
            href={href}
            className="mt-4 inline-flex min-h-[48px] items-center justify-center rounded-md bg-primary px-6 text-sm font-medium text-primary-foreground"
          >
            {content.ctaLabel}
          </Link>
        ) : null}
      </section>
    );
  }

  return (
    <section>
      {heading ? <h2 className="font-heading text-lg font-semibold">{heading}</h2> : null}
      <SectionBody content={content} />
      {content.imageUrl ? (
        <div className="mt-3 overflow-hidden rounded-lg border">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={content.imageUrl} alt={heading || tr("Photo")} className="h-56 w-full object-cover" />
        </div>
      ) : null}
      {href && content.ctaLabel ? (
        <Link href={href} className="mt-3 inline-flex min-h-[44px] items-center text-sm font-medium underline">
          {content.ctaLabel}
        </Link>
      ) : null}
    </section>
  );
}

function dietLabel(key: string): string {
  const labels: Record<string, string> = {
    veg: "Vegetarian",
    vegan: "Vegan",
    gluten_free: "Gluten free",
    jain: "Jain",
    gluten: "gluten",
    dairy: "dairy",
    nuts: "nuts",
    peanuts: "peanuts",
    egg: "egg",
    soy: "soy",
    shellfish: "shellfish",
    fish: "fish",
    sesame: "sesame",
    mustard: "mustard",
  };

  return labels[key] ?? key;
}

export function SiteView({
  site,
  tr,
  live,
}: {
  site: PublicSite;
  tr: Translate;
  live: SiteLive;
}) {
  const tenantSlug = site.tenant.slug;

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col gap-6 px-4 py-6">
      <header className="flex flex-wrap items-center gap-3 border-b pb-3">
        <span className="font-heading text-base font-semibold">{site.tenant.name}</span>
        {live.order.canOrder ? (
          <Link
            href={`${live.basePath}/order`}
            className="rounded-md border border-primary px-3 py-1 text-xs font-medium text-primary"
          >
            {tr("Order online")}
          </Link>
        ) : null}
        <nav className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
          {site.pages.map((page) => (
            <Link
              key={page.slug}
              href={pagePath(tenantSlug, { slug: page.slug, is_home: page.isHome })}
              className={page.slug === site.page.slug ? "text-foreground underline" : "hover:underline"}
            >
              {page.isHome ? tr("Home") : page.title}
            </Link>
          ))}
        </nav>
      </header>

      {site.sections.map((section) => (
        <SectionBlock
          key={section.id}
          kind={section.kind}
          content={section.content}
          tr={tr}
          live={live}
          slug={tenantSlug}
        />
      ))}

      <AnalyticsLoader analyticsId={site.page.analyticsId} marketingId={site.page.pixelId} />
      <CookieConsent
        labels={{
          title: tr("Cookies"),
          body: tr("We use cookies for language, cart and — with your permission — analytics."),
          accept: tr("Accept all"),
          necessary: tr("Necessary only"),
        }}
      />

      <SiteCartBar
        slug={site.tenant.slug}
        basePath={live.basePath}
        currency={live.order.currency}
        labels={{
          add: tr("Cart mein daalein"),
          added: tr("Cart mein hai"),
          cart: tr("Cart"),
          empty: tr("Cart khali hai."),
          checkout: tr("Checkout"),
          remove: tr("Kam karein"),
          variant: [tr("Size chunein")],
          variantNames: [],
          quantities: tr("Zyada karein"),
          choose: tr("Options chunein"),
          chooseTitle: tr("Is dish ke saath kya chahiye"),
          required: tr("Lazmi"),
          optional: tr("Marzi"),
          upTo: tr("zyada se zyada"),
          save: tr("Cart mein daalein"),
          edit: tr("Badlein"),
          cancel: tr("Wapas"),
          extra: tr("+"),
        }}
        modifierGroups={Object.fromEntries(live.menu.items.map((item) => [item.id, item.modifiers]))}
      />
      <footer className="mt-auto border-t pt-4 text-xs text-muted-foreground">
        {site.tenant.name} · {tr("Menu, hours and booking")}
      </footer>
    </main>
  );
}
