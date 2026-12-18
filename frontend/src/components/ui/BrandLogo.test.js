import React from 'react';
import { render, screen } from '@testing-library/react';
import {
  BRAND_MAIN_LOGO_SRC,
  BRAND_COMPACT_LOGO_SRC,
  BRAND_MINI_LOGO_SRC,
  BRAND_APP_ICON_SRC,
  brandMiniLogoSrc,
  BrandMainLogo,
  BrandCompactLogo,
  BrandMiniLogo,
} from './BrandLogo';

describe('Keeper flying-pennant logo', () => {
  it('uses the full logo wherever the name is shown with the mark', () => {
    expect(BRAND_MAIN_LOGO_SRC).toBe('/brand/rqk-logo.svg');
    expect(BRAND_COMPACT_LOGO_SRC).toBe(BRAND_MAIN_LOGO_SRC);
    render(<><BrandMainLogo width={210} /><BrandCompactLogo width={140} /></>);
    const logos = screen.getAllByRole('img', { name: 'Rookie Quest Keeper' });
    expect(logos).toHaveLength(2);
    logos.forEach((logo) => expect(logo).toHaveAttribute('src', BRAND_MAIN_LOGO_SRC));
  });

  it('uses the mark on its own as the small logo, with the simpler twin under 24px', () => {
    expect(BRAND_MINI_LOGO_SRC).toBe('/brand/rqk-symbol.svg');
    expect(BRAND_APP_ICON_SRC).toBe('/brand/rqk-icon.svg');
    expect(brandMiniLogoSrc(64)).toBe('/brand/rqk-symbol.svg');
    expect(brandMiniLogoSrc(28)).toBe('/brand/rqk-symbol.svg');
    expect(brandMiniLogoSrc(24)).toBe('/brand/rqk-symbol.svg');
    expect(brandMiniLogoSrc(20)).toBe('/brand/rqk-symbol-small.svg');
    render(<BrandMiniLogo size={16} />);
    const mini = screen.getByRole('img', { name: 'Rookie Quest Keeper' });
    expect(mini).toHaveAttribute('src', '/brand/rqk-symbol-small.svg');
    expect(mini).toHaveAttribute('width', '16');
    expect(mini).toHaveAttribute('height', '16');
  });

  it('ships the approved vector files with no embedded images or scripts', () => {
    const fs = require('fs');
    const path = require('path');
    const brandDir = path.join(__dirname, '..', '..', '..', 'public', 'brand');
    for (const name of ['rqk-symbol.svg', 'rqk-symbol-small.svg', 'rqk-favicon.svg', 'rqk-logo.svg', 'rqk-logo-light.svg', 'rqk-icon.svg']) {
      const svg = fs.readFileSync(path.join(brandDir, name), 'utf8');
      expect(svg).toContain('<path ');
      expect(svg).toContain('Rookie Quest Keeper');
      expect(svg).not.toMatch(/<image\b|data:image\/|<script\b/i);
    }
  });
});

describe('Old Keeper logo file names', () => {
  it('serve the current flying-pennant K so old links show the new logo', () => {
    const fs = require('fs');
    const path = require('path');
    const publicDir = path.join(__dirname, '..', '..', '..', 'public');
    const read = (rel) => fs.readFileSync(path.join(publicDir, rel), 'utf8');
    const same = {
      'brand/rookie-quest-keeper-app-icon.svg': 'brand/rqk-icon.svg',
      'brand/rookie-quest-keeper-main-logo.svg': 'brand/rqk-logo.svg',
      'brand/rqk-logo-main.svg': 'brand/rqk-symbol.svg',
      'brand/rqk-logo-mini.svg': 'brand/rqk-symbol.svg',
      'favicon.svg': 'brand/rqk-favicon.svg',
      'rook-favicon.svg': 'brand/rqk-favicon.svg',
    };
    for (const [oldName, current] of Object.entries(same)) {
      expect(read(oldName)).toBe(read(current));
    }
  });
});

describe('Keeper installed-app asset references', () => {
  it('keeps real vector paths and declares correctly sized PNG fallbacks', () => {
    const fs = require('fs');
    const path = require('path');
    const publicDir = path.join(__dirname, '..', '..', '..', 'public');
    const svg = fs.readFileSync(path.join(publicDir, 'brand', 'rookie-quest-keeper-app-icon.svg'), 'utf8');
    expect(svg).toContain('<path ');
    expect(svg).not.toMatch(/<image\b|data:image\/|<script\b/i);
    const manifest = JSON.parse(fs.readFileSync(path.join(publicDir, 'site.webmanifest'), 'utf8'));
    expect(manifest.icons).toEqual(expect.arrayContaining([
      expect.objectContaining({ src: '/icons/keeper-192.png?v=20261217-1', sizes: '192x192', purpose: 'any' }),
      expect.objectContaining({ src: '/icons/keeper-512.png?v=20261217-1', sizes: '512x512', purpose: 'any' }),
      expect.objectContaining({ src: '/icons/keeper-maskable-512.png?v=20261217-1', sizes: '512x512', purpose: 'maskable' }),
    ]));
    for (const { src, sizes, type } of manifest.icons) {
      // Android may retain a previous icon until the manifest URL changes.
      // Only the query string is cache-busted; the underlying PNG must exist.
      expect(src).toMatch(/\?v=20261217-1$/);
      expect(type).toBe('image/png');
      const filePath = path.join(publicDir, src.slice(1).split('?')[0]);
      expect(fs.existsSync(filePath)).toBe(true);
      const png = fs.readFileSync(filePath);
      expect(png.length).toBeGreaterThan(4000);
      expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
      const [width, height] = sizes.split('x').map(Number);
      expect(png.readUInt32BE(16)).toBe(width);
      expect(png.readUInt32BE(20)).toBe(height);
    }
    const html = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
    expect(html).toContain('/site.webmanifest?v=20261217-1');
    // Shortcuts that use the favicon rather than the PWA manifest must use
    // the approved icon, not a stale legacy mark. Browsers that read SVG tab
    // icons get the simpler twin, declared last so it wins.
    expect(html).toContain('/brand/rqk-icon-360.png?v=20261217-1');
    const pngIcon = html.indexOf('/brand/rqk-icon-360.png');
    const svgIcon = html.indexOf('<link rel="icon" type="image/svg+xml" href="/brand/rqk-favicon.svg?v=20261217-1" />');
    expect(svgIcon).toBeGreaterThan(pngIcon);
    expect(html).not.toContain('rqk-hex-logo');
  });
});
