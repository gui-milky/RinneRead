import { useState } from "react";

export type BookCoverVariant = "card" | "thumbnail";

/**
 * Exact spiral emblem path from RinneRead's app icon (`src-tauri/icons/icon.svg`),
 * optically centered around (312, 256) in its native 512x512 coordinate space.
 */
const RINNE_SPIRAL_PATH =
  "M329.014 265.8 C336.157 269.461 343.426 251.775 343.32 245.53 C342.758 212.62 295.886 208.283 279.814 237.988 C268.982 258.01 276.135 282.693 293.705 296.282 C313.533 311.617 342.462 309.44 361.769 294.401 C392.687 270.317 391.847 223.95 365.263 197.027 C336.683 168.081 290.405 169.319 260.397 195.508 C218.143 232.384 225.814 300.427 270.262 331.938 C302.671 354.915 346.837 355.103 380.18 333.891 C444.374 293.052 441.848 200.931 382.934 156.105 C331.871 117.252 258.971 129.007 218.537 177.706 C170.867 235.118 184.562 326.025 248.374 365.087 C278.497 383.527 306.314 389.104 341.091 382.905 C346.147 382.003 368.121 374.011 371.011 370.206 C376.265 363.287 365.101 353.073 357.593 356.586 C336.649 366.388 315.342 368.626 292.754 363.204 C208.603 343.004 182.239 229.677 251.167 176.281 C303.39 135.826 385.05 155.043 402.816 221.991 C413.973 264.034 393.894 308.25 352.027 323.09 C315.284 336.114 272.959 319.529 258.686 282.348 C248.589 256.043 257.019 223.902 280.517 207.66 C301.015 193.491 329.959 193.716 348.319 211.453 C360.019 222.757 366.109 239.952 361.875 255.945 C357.335 273.097 340.342 287.11 322.102 284.772 C310.591 283.296 299.286 275.208 296.94 263.376 C294.026 248.68 308.392 232.967 322.204 241.503 C335.196 249.532 326.933 261.991 329.014 265.8 Z";

const ALLOWED_URL_SCHEME_RE = /^(?:data:image\/|blob:|https?:\/\/|\/)/i;
const SVG_DATA_URL_RE = /^data:image\/svg\+xml([^,]*),(.*)$/is;
const SVG_IMAGE_TAG_RE = /<image\b([^>]*)>/gi;
const SVG_HREF_ATTR_RE = /\b(?:xlink:)?href\s*=\s*(?:"([^"]*)"|'([^']*)')/i;

function decodeSvgDataUrlPayload(url: string): string | null {
  const match = SVG_DATA_URL_RE.exec(url);
  if (!match) return null;
  const [, meta, payload] = match;
  try {
    if (/;base64/i.test(meta)) {
      return atob(payload.replace(/\s+/g, ""));
    }
    return decodeURIComponent(payload);
  } catch {
    return null;
  }
}

/**
 * Checks whether a persisted `coverDataUrl` can be rendered safely inside an `<img>`.
 * Rejects empty/malformed strings and SVG wrappers that reference external `<image>`
 * resources, which browsers block inside `<img>` and render as broken-image icons.
 */
export function isRenderableCoverUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (!trimmed || !ALLOWED_URL_SCHEME_RE.test(trimmed)) return false;

  if (/^data:image\/svg\+xml/i.test(trimmed)) {
    const svgText = decodeSvgDataUrlPayload(trimmed);
    if (!svgText || !/<svg\b/i.test(svgText)) return false;
    SVG_IMAGE_TAG_RE.lastIndex = 0;
    let tagMatch: RegExpExecArray | null;
    while ((tagMatch = SVG_IMAGE_TAG_RE.exec(svgText)) !== null) {
      const attrs = tagMatch[1] ?? "";
      const hrefMatch = SVG_HREF_ATTR_RE.exec(attrs);
      const href = (hrefMatch?.[1] ?? hrefMatch?.[2] ?? "").trim();
      if (href && !/^data:/i.test(href)) {
        return false;
      }
    }
  }

  return true;
}

export function BookCoverPlaceholder({
  variant = "card",
  className = "w-full h-full block",
}: {
  variant?: BookCoverVariant;
  className?: string;
}) {
  const spiralScale = variant === "thumbnail" ? 0.42 : 0.38;
  return (
    <svg
      viewBox="0 0 200 300"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      data-book-cover-placeholder="true"
      className={className}
    >
      {/* Cover paper face */}
      <rect x="0" y="0" width="200" height="300" fill="var(--bg-surface)" />
      {/* Left spine band (inspired by RinneRead's spiral book icon) */}
      <rect
        x="0"
        y="0"
        width="30"
        height="300"
        fill="var(--accent-border)"
        fillOpacity={0.5}
      />
      {/* Subtle spine binding crease */}
      <rect
        x="30"
        y="0"
        width="2"
        height="300"
        fill="var(--border-strong)"
        fillOpacity={0.2}
      />
      {/* Centered Rinne spiral emblem */}
      <path
        d={RINNE_SPIRAL_PATH}
        fill="var(--accent-border)"
        fillOpacity={0.5}
        transform={`translate(114 150) scale(${spiralScale}) translate(-312 -256)`}
      />
    </svg>
  );
}

export function BookCover({
  coverDataUrl,
  title,
  variant = "card",
}: {
  coverDataUrl: string | null;
  title: string;
  variant?: BookCoverVariant;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const canRenderImg =
    Boolean(coverDataUrl) &&
    failedUrl !== coverDataUrl &&
    isRenderableCoverUrl(coverDataUrl);

  if (!canRenderImg || !coverDataUrl) {
    return <BookCoverPlaceholder variant={variant} />;
  }

  return (
    <img
      src={coverDataUrl}
      alt={title}
      className="w-full h-full object-cover"
      onError={() => setFailedUrl(coverDataUrl)}
      onLoad={(e) => {
        if (e.currentTarget.naturalWidth === 0) {
          setFailedUrl(coverDataUrl);
        }
      }}
    />
  );
}
