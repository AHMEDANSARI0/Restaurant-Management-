import { describe, expect, it } from "vitest";
import {
  campaignDedupeKey,
  campaignPlaceholders,
  canCancelCampaign,
  canQueueCampaign,
  hasUnknownPlaceholders,
  isCampaignStatus,
  previewCampaignMessage,
  renderCampaignMessage,
} from "../../apps/web/lib/campaigns/message";
import {
  AUDIENCES,
  audienceHint,
  audienceLabel,
  isCampaignAudience,
  parseAudienceCounts,
} from "../../apps/web/lib/campaigns/segments";

const tr = (source: string, vars?: Record<string, string | number>) =>
  vars
    ? source.replace(/\{(\w+)\}/g, (_, key: string) => String(vars[key] ?? `{${key}}`))
    : source;

describe("campaign message rendering", () => {
  it("replaces {name}, {phone} and {restaurant}", () => {
    const text = renderCampaignMessage(
      "Assalam-o-Alaikum {name}! {restaurant} par aaj 20% chhoot. Maloomat: {phone}",
      { name: "Ali Raza", phone: "03001234567", restaurant: "Biryani House" },
    );

    expect(text).toBe(
      "Assalam-o-Alaikum Ali Raza! Biryani House par aaj 20% chhoot. Maloomat: 03001234567",
    );
  });

  it("uses a friendly fallback when the name is missing", () => {
    expect(renderCampaignMessage("Hi {name}!", {}, "en")).toBe("Hi Customer!");
    expect(renderCampaignMessage("Hi {name}!", {}, "ur")).toBe("Hi گاہک!");
  });

  it("keeps the message clean when placeholders have no value", () => {
    const text = renderCampaignMessage("Offer {restaurant} aaj {name}", { name: "Sana" }, "en");
    expect(text).toBe("Offer aaj Sana");
    expect(text).not.toContain("{");
  });

  it("collapses the double spaces left behind", () => {
    expect(renderCampaignMessage("Aaj {restaurant} 20% off", {})).toBe("Aaj 20% off");
  });

  it("lists placeholders and spots unknown ones", () => {
    expect(campaignPlaceholders("{name} {phone} {name} {restaurant}")).toEqual([
      "name",
      "phone",
      "restaurant",
    ]);
    expect(hasUnknownPlaceholders("Hi {name}, code {code}")).toBe(true);
    expect(hasUnknownPlaceholders("Hi {name}, {restaurant}")).toBe(false);
  });

  it("is case insensitive", () => {
    expect(renderCampaignMessage("Hi {NAME}", { name: "Bilal" })).toBe("Hi Bilal");
  });

  it("keeps Urdu text intact", () => {
    const text = renderCampaignMessage("السلام علیکم {name}! آج 20% رعایت۔", { name: "علی" }, "ur");
    expect(text).toContain("علی");
    expect(/[\u0600-\u06FF]/.test(text)).toBe(true);
  });

  it("builds a per-recipient dedupe key", () => {
    expect(campaignDedupeKey("c-1", "923001234567")).toBe("campaign:c-1:923001234567");
    expect(campaignDedupeKey("c-1", "923001234567")).not.toBe(campaignDedupeKey("c-1", "923007654321"));
  });

  it("previews with a sample name", () => {
    expect(previewCampaignMessage("Salam {name}", "en", "Ali")).toBe("Salam Ali");
  });
});

describe("campaign status helpers", () => {
  it("validates statuses", () => {
    expect(isCampaignStatus("draft")).toBe(true);
    expect(isCampaignStatus("sending")).toBe(true);
    expect(isCampaignStatus("archived")).toBe(false);
  });

  it("only drafts and queued campaigns can be sent", () => {
    expect(canQueueCampaign("draft")).toBe(true);
    expect(canQueueCampaign("queued")).toBe(true);
    expect(canQueueCampaign("sent")).toBe(false);
    expect(canQueueCampaign("cancelled")).toBe(false);
  });

  it("only unsent campaigns can be cancelled", () => {
    expect(canCancelCampaign("draft")).toBe(true);
    expect(canCancelCampaign("sending")).toBe(true);
    expect(canCancelCampaign("sent")).toBe(false);
    expect(canCancelCampaign("cancelled")).toBe(false);
  });
});

describe("audiences", () => {
  it("has the four segments plus all", () => {
    expect(AUDIENCES).toEqual(["all", "new", "repeat", "lapsed", "high_value"]);
    expect(isCampaignAudience("lapsed")).toBe(true);
    expect(isCampaignAudience("vip")).toBe(false);
  });

  it("labels every audience in both languages", () => {
    for (const audience of AUDIENCES) {
      expect(audienceLabel(audience, tr).length).toBeGreaterThan(2);
      expect(audienceHint(audience, tr).length).toBeGreaterThan(5);
    }
  });

  it("parses RPC counts with defaults", () => {
    const counts = parseAudienceCounts({
      all: { total: 10, opted_in: 7 },
      lapsed: { total: "3", opted_in: "2" },
      new: {},
    });

    expect(counts.all).toEqual({ total: 10, optedIn: 7 });
    expect(counts.lapsed).toEqual({ total: 3, optedIn: 2 });
    expect(counts.new).toEqual({ total: 0, optedIn: 0 });
    expect(counts.high_value).toEqual({ total: 0, optedIn: 0 });
  });

  it("never throws on garbage input", () => {
    expect(parseAudienceCounts(null).all.total).toBe(0);
    expect(parseAudienceCounts("nope").all.total).toBe(0);
  });
});
