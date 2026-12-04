import Image from "next/image";
import { IMAGE_PRESETS, blurStyle, requireAlt, type ImagePreset } from "@/lib/website/images";

type Props = {
  src: string;
  altEn: string;
  altUr?: string;
  locale?: "en" | "ur";
  preset?: ImagePreset;
  priority?: boolean;
  className?: string;
};

export function SiteImage({ src, altEn, altUr, locale = "en", preset = "card", priority = false, className }: Props) {
  const spec = IMAGE_PRESETS[preset];
  const alt = requireAlt(locale === "ur" && altUr ? altUr : altEn);

  return (
    <span className="block overflow-hidden rounded-lg" style={blurStyle(src)}>
      <Image
        src={src}
        alt={alt}
        width={spec.width}
        height={spec.height}
        sizes={spec.sizes}
        priority={priority}
        loading={priority ? "eager" : "lazy"}
        className={className}
      />
    </span>
  );
}
