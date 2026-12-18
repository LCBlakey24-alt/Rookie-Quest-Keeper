// Old file names. They now hold the flying-pennant K so old links show the
// current logo; new code should use the constants below.
export const BRAND_MAIN_LOGO_PNG_SRC = '/brand/keeper-primary-logo.png';
export const BRAND_MAIN_LOGO_SVG_SRC = '/brand/rookie-quest-keeper-main-logo.svg';
// The flying-pennant K (owner-chosen 17 December 2026): a K whose upper arm is
// an ember flag flying from the pole. It replaces the campaign book.
// See docs/BRAND_PROFILE.md before changing anything here.
export const BRAND_SYMBOL_SRC = '/brand/rqk-symbol.svg';
// A simpler twin drawn on a 16px pixel grid, for marks under 24px.
export const BRAND_SYMBOL_SMALL_SRC = '/brand/rqk-symbol-small.svg';
// The mark with "Rookie Quest Keeper" beside it, for dark backgrounds.
export const BRAND_FULL_LOGO_SRC = '/brand/rqk-logo.svg';
export const BRAND_FULL_LOGO_LIGHT_SRC = '/brand/rqk-logo-light.svg';
export const BRAND_BADGE_SRC = BRAND_SYMBOL_SRC;
export const BRAND_MINI_LOGO_PNG_SRC = '/brand/keeper-symbol.png'; // Old file name, now the K.
export const BRAND_MINI_LOGO_SVG_SRC = '/brand/rookie-quest-keeper-app-icon.svg'; // Old file name, now the app icon.
export const BRAND_COMPACT_LOGO_SRC = BRAND_FULL_LOGO_SRC;
export const BRAND_APP_ICON_SRC = '/brand/rqk-icon.svg';
export const BRAND_MAIN_LOGO_SRC = BRAND_FULL_LOGO_SRC;
export const BRAND_MINI_LOGO_SRC = BRAND_SYMBOL_SRC;

/** The mark on its own. Tab-sized marks get the simpler twin so the flag stays readable. */
export const brandMiniLogoSrc = (size) => (Number(size) < 24 ? BRAND_SYMBOL_SMALL_SRC : BRAND_SYMBOL_SRC);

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
