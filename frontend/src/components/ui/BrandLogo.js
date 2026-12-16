export const BRAND_MAIN_LOGO_PNG_SRC = '/brand/keeper-primary-logo.png'; // Legacy/social fallback.
export const BRAND_MAIN_LOGO_SVG_SRC = '/brand/rookie-quest-keeper-main-logo.svg'; // Previous wordmark, kept for old links.
// The campaign book (owner-approved 16 December 2026): an orange book with a
// d20 on the cover and a bookmark. It replaces the hexagon RQK badge.
// See docs/BRAND_PROFILE.md before changing anything here.
export const BRAND_SYMBOL_SRC = '/brand/rqk-symbol.svg';
// The same book with a simpler, bolder die, for marks under 48px.
export const BRAND_SYMBOL_SMALL_SRC = '/brand/rqk-symbol-small.svg';
// The book with ROOKIE / QUEST / KEEPER beside it, for dark backgrounds.
export const BRAND_FULL_LOGO_SRC = '/brand/rqk-logo.svg';
export const BRAND_FULL_LOGO_LIGHT_SRC = '/brand/rqk-logo-light.svg';
export const BRAND_BADGE_SRC = BRAND_SYMBOL_SRC;
export const BRAND_MINI_LOGO_PNG_SRC = '/brand/keeper-symbol.png'; // Legacy raster fallback.
export const BRAND_MINI_LOGO_SVG_SRC = '/brand/rookie-quest-keeper-app-icon.svg'; // Legacy icon, kept for old links.
export const BRAND_COMPACT_LOGO_SRC = BRAND_FULL_LOGO_SRC;
export const BRAND_APP_ICON_SRC = '/brand/rqk-icon.svg';
export const BRAND_MAIN_LOGO_SRC = BRAND_FULL_LOGO_SRC;
export const BRAND_MINI_LOGO_SRC = BRAND_SYMBOL_SRC;

/** The book on its own. Small sizes get the bolder drawing so the die stays readable. */
export const brandMiniLogoSrc = (size) => (Number(size) < 48 ? BRAND_SYMBOL_SMALL_SRC : BRAND_SYMBOL_SRC);

export function BrandMiniLogo({ className = '', alt = 'Rookie Quest Keeper', size = 44, style = {} }) {
  return (
    <img
      src={brandMiniLogoSrc(size)}
      alt={alt}
      className={className}
      width={size}
      height={size}
      decoding="async"
      style={{ display: 'block', objectFit: 'contain', ...style }}
    />
  );
}

export function BrandMainLogo({
  className = '',
  alt = 'Rookie Quest Keeper',
  width,
  height,
  style = {},
}) {
  return (
    <img
      src={BRAND_MAIN_LOGO_SRC}
      alt={alt}
      className={className}
      width={width}
      height={height}
      decoding="async"
      style={{
        display: 'block',
        maxWidth: '100%',
        width: width || 'auto',
        height: height || 'auto',
        objectFit: 'contain',
        ...style,
      }}
    />
  );
}

export function BrandCompactLogo({
  className = '',
  alt = 'Rookie Quest Keeper',
  width,
  height,
  style = {},
}) {
  return (
    <img
      src={BRAND_COMPACT_LOGO_SRC}
      alt={alt}
      className={className}
      width={width}
      height={height}
      decoding="async"
      style={{
        display: 'block',
        maxWidth: '100%',
        width: width || 'auto',
        height: height || 'auto',
        objectFit: 'contain',
        ...style,
      }}
    />
  );
}

export default BrandMainLogo;
