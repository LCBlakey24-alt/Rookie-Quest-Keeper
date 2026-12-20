import { test, expect, type Page } from '@playwright/test';

// This suite exercises a fresh built web app, not an existing PWA installation.
// Prevent a previously installed service worker from replaying stale assets
// while asserting route changes and final CSS.
test.use({ serviceWorkers: 'block' });

type Size = { label: string; width: number; height: number };

const appSizes: Size[] = [
  { label: 'phone', width: 390, height: 844 },
  { label: 'tablet', width: 768, height: 1024 },
  { label: 'tablet-landscape', width: 1024, height: 768 },
  { label: 'desktop', width: 1440, height: 900 },
];

async function assertFitsViewport(page: Page, width: number) {
  const metrics = await page.evaluate(() => ({
    viewportWidth: window.innerWidth,
    pageWidth: document.documentElement.scrollWidth,
  }));
  expect(metrics.pageWidth, 'Unexpected horizontal page overflow').toBeLessThanOrEqual(width + 2);
  expect(metrics.viewportWidth).toBe(width);
}

async function avoidThirdPartyRequests(page: Page) {
  // Visual/layout smoke tests work entirely from a built frontend. No
  // production credentials, external analytics or test campaign API required.
  await page.route('**/*', route => route.request().url().startsWith('http://127.0.0.1:4173/')
    ? route.continue() : route.abort());
}

test('GM Dice opens the full chooser without a floating badge over the tablet tool rail', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await avoidThirdPartyRequests(page);
  await page.goto('/gm-screen/preview-campaign?demo=1');
  await expect(page.getByTestId('live-session-grid')).toBeVisible();
  await expect(page.getByTestId('dice-roller-toggle')).toHaveCount(0);
  await page.getByRole('button', { name: 'Dice', exact: true }).click();
  await page.getByRole('button', { name: 'Dice styles and custom rolls' }).click();
  await expect(page.getByRole('dialog', { name: 'Dice wheel', exact: true })).toBeVisible();
  await page.getByTestId('dice-roller-close').click();
  await expect(page.getByRole('dialog', { name: 'Dice wheel', exact: true })).toHaveCount(0);
});

const syntheticDisplayToken = (() => {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'HS256' })}.${encode({ sub: 'responsive-display-user', exp: 4102444800 })}.sig`;
})();

for (const size of [
  { width: 390, height: 844 }, { width: 640, height: 320 }, { width: 1024, height: 768 },
]) {
  test(`character PDF dialog stays reachable at ${size.width}x${size.height}`, async ({ page }, testInfo) => {
    await page.setViewportSize(size);
    await avoidThirdPartyRequests(page);
    await page.addInitScript(token => localStorage.setItem('dm_token', token), syntheticDisplayToken);
    await page.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname;
      const data = path.endsWith('/characters/pdf-review') ? {
        id: 'pdf-review', name: 'Mira Test', character_class: 'Fighter', level: 3,
        strength: 16, dexterity: 14, constitution: 14, intelligence: 10, wisdom: 12, charisma: 8,
        max_hp: 28, current_hit_points: 17, rules_edition: '2014',
      } : path.endsWith('/auth/me') ? { username: 'responsive-display-user' } : {};
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
    });
    await page.goto('/characters/pdf-review');
    await page.getByTestId('hex-settings').click();
    await page.getByTestId('hex-settings-export').click();
    const dialog = page.getByRole('dialog', { name: 'Export PDF', exact: true });
    await expect(dialog).toBeVisible();
    const box = await dialog.boundingBox();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(size.height);
    await dialog.getByRole('button', { name: 'Close', exact: true }).focus();
    await page.keyboard.press('Tab');
    await expect(page.getByTestId('hex-pdf-export-filled')).toBeFocused();
    await page.screenshot({ path: testInfo.outputPath('pdf-dialog.png') });
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId('hex-settings')).toBeFocused();
  });
}

function rectanglesOverlap(left: { x: number; y: number; width: number; height: number } | null, right: { x: number; y: number; width: number; height: number } | null) {
  if (!left || !right) return false;
  return left.x < right.x + right.width
    && left.x + left.width > right.x
    && left.y < right.y + right.height
    && left.y + left.height > right.y;
}

test('narrow character sheet keeps a long name and dice controls clear of neighbouring controls', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await avoidThirdPartyRequests(page);
  await page.addInitScript(token => localStorage.setItem('dm_token', token), syntheticDisplayToken);
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    const data = path.endsWith('/characters/layout-test') ? {
      id: 'layout-test', name: 'Alexandria Longcharactername Example', character_class: 'Fighter',
      subclass: 'Champion of the Really Long Name', level: 3, strength: 16, dexterity: 14,
      constitution: 14, intelligence: 10, wisdom: 12, charisma: 8, max_hp: 28,
      current_hit_points: 17, rules_edition: '2014',
    } : path.endsWith('/auth/me') ? { username: 'responsive-display-user' } : {};
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
  });
  await page.goto('/characters/layout-test');
  const name = page.getByRole('heading', { name: 'Alexandria Longcharactername Example' });
  const portrait = page.locator('.hex-sheet__header .hex-portrait');
  await expect(name).toBeVisible();
  const [nameBox, portraitBox] = await Promise.all([name.boundingBox(), portrait.boundingBox()]);
  expect(rectanglesOverlap(nameBox, portraitBox)).toBe(false);
  const anchor = page.getByTestId('hex-wheel-anchor');
  const before = await anchor.boundingBox();
  await page.getByTestId('hex-centre').click();
  const after = await anchor.boundingBox();
  expect(Math.abs(before!.y - after!.y)).toBeLessThan(1);
  const back = page.getByTestId('hex-back');
  expect(rectanglesOverlap(await back.boundingBox(), after)).toBe(false);
  const controls = page.getByTestId('hex-dice-more');
  const footer = page.locator('.hex-sheet__footer');
  expect(rectanglesOverlap(await controls.boundingBox(), await footer.boundingBox())).toBe(false);
  await controls.click();
  await expect(page.getByTestId('hex-dice-count')).toContainText('2 × D20');
  await back.click();
  await expect(page.getByTestId('hex-sheet')).toHaveAttribute('data-view', 'main');
  await assertFitsViewport(page, 320);
});

test('Player Display shows no app buttons, and Fullscreen never covers its security and sync status', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.addInitScript(token => {
    localStorage.setItem('dm_token', token);
    localStorage.setItem('dm_username', 'responsive-display-user');
    class QuietWebSocket {
      readyState = 0;
      send() {}
      close() { this.readyState = 3; }
    }
    window.WebSocket = QuietWebSocket as unknown as typeof WebSocket;
  }, syntheticDisplayToken);
  let denied = false;
  await page.route('**/api/**', route => {
    const url = route.request().url();
    if (url.endsWith('/auth/me')) return route.fulfill({ status: 200, contentType: 'application/json', body: '{"username":"responsive-display-user"}' });
    if (url.endsWith('/display-state') && denied) return route.fulfill({ status: 403, json: { detail: 'Forbidden' } });
    if (url.endsWith('/display-state')) return route.fulfill({ json: {
      campaign_id: 'responsive-campaign', mode: 'title', payload: { title: 'Synthetic scene' },
      updated_at: '2026-12-01T00:00:00Z', sync_id: 'synthetic-scene',
    } });
    if (url.endsWith('/player/campaign/responsive-campaign')) return route.fulfill({ status: 503, contentType: 'application/json', body: '{"detail":"Synthetic party outage"}' });
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });

  await page.goto('/player-display/responsive-campaign');
  const display = page.getByTestId('player-display-page');
  const fullscreen = display.locator('.rqk-player-display__fullscreen');
  const warning = display.getByText(/Party sync unavailable/i);
  const footerContext = display.locator('.rqk-player-display__footer > span').first();
  const syncStatus = page.getByTestId('player-display-sync-status');
  const feedback = page.getByTestId('global-feedback-btn');
  const dice = page.locator('.rq-floating-dice');
  await expect(syncStatus).toContainText('Synced');
  await expect(warning).toBeVisible();
  await expect(footerContext).toBeVisible();
  // The TV is for the whole table: Rook, dice and Feedback stay off it.
  await expect(feedback).toHaveCount(0);
  await expect(dice).toHaveCount(0);

  const [fullscreenBox, warningBox] = await Promise.all([fullscreen.boundingBox(), warning.boundingBox()]);
  expect(await fullscreen.evaluate(element => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
  expect(rectanglesOverlap(fullscreenBox, warningBox), 'Fullscreen covered the party-sync warning').toBe(false);
  await assertFitsViewport(page, 1024);

  denied = true;
  await page.reload();
  await expect(syncStatus).toContainText('No access');
  await expect(display.getByText('Synthetic scene')).toHaveCount(0);
  await expect(warning).toHaveCount(0);
  await assertFitsViewport(page, 1024);
});


// Live Play now has a grouped vertical rail on desktop and tablet, and a
// Tools button + accessible drawer on phones. Assert the actual navigation
// contract, rather than the retired horizontal six-tool strip.
for (const viewport of [
  { label: 'phone', width: 390, height: 844 },
  { label: 'small phone', width: 320, height: 780 },
  { label: 'desktop', width: 1440, height: 900 },
]) {
  test(`Live Play navigation geometry uses the correct ${viewport.label} layout`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await avoidThirdPartyRequests(page);
    await page.goto('/gm-screen/preview-campaign?demo=1');

    const grid = page.getByTestId('live-session-grid');
    await expect(grid).toBeVisible();
    if (viewport.width < 720) {
      await expect(grid).toHaveAttribute('data-rq-live-variant', 'phone');
      const menu = page.getByTestId('live-tool-menu');
      await expect(menu).toBeVisible();
      await expect(page.getByTestId('live-tool-rail')).toHaveCount(0);
      await menu.focus();
      await page.keyboard.press('Enter');

      const drawer = page.getByTestId('live-tool-rail');
      await expect(drawer).toBeVisible();
      await expect(drawer).toHaveAttribute('role', 'dialog');
      await expect(drawer.getByTestId('live-tool-combat')).toBeVisible();
      const bounds = await drawer.boundingBox();
      expect(bounds?.width).toBeLessThanOrEqual(viewport.width);
      expect(bounds?.x).toBeGreaterThanOrEqual(0);
      await page.keyboard.press('Escape');
      await expect(drawer).toHaveCount(0);
      await expect(menu).toBeFocused();
    } else {
      await expect(grid).toHaveAttribute('data-rq-live-variant', 'desktop');
      const rail = page.getByTestId('live-tool-rail');
      await expect(rail).toBeVisible();
      const bounds = await rail.boundingBox();
      expect(bounds?.width).toBeGreaterThanOrEqual(220);
      expect(bounds?.width).toBeLessThanOrEqual(260);
      await expect(rail.getByTestId('live-tool-combat')).toBeVisible();
    }
    await assertFitsViewport(page, viewport.width);
  });
}

for (const size of appSizes) {
  test(`GM Live Play keeps display controls usable at ${size.label} (${size.width}x${size.height})`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    await avoidThirdPartyRequests(page);
    await page.goto('/gm-screen/preview-campaign?demo=1');
    await expect(page.getByTestId('live-session-grid')).toBeVisible();
    const navAnchor = size.width < 720 ? page.getByTestId('live-tool-menu') : page.getByTestId('live-tool-rail');
    await expect(navAnchor).toBeVisible();
    const navBounds = await navAnchor.boundingBox();
    expect(navBounds?.y, 'GM tools should be reachable within the first screen').toBeLessThan(size.height);
    const dock = page.getByTestId('live-second-screen-dock');
    await expect(dock).toHaveCount(1);

    const toggle = page.getByRole('button', { name: 'Display controls' });
    if (size.width <= 1180) {
      await expect(toggle).toBeVisible();
      const toggleBounds = await toggle.boundingBox();
      expect(toggleBounds, 'Display controls need a visible, reachable place before GM tools').not.toBeNull();
      expect((toggleBounds?.y || 0) + (toggleBounds?.height || 0)).toBeLessThanOrEqual(navBounds?.y || 0);
      await expect(dock).toBeHidden();
      await toggle.click();
      await expect(page.getByRole('dialog', { name: 'Live display controls' })).toBeVisible();
      await expect(dock).toBeVisible();
      const buttonHeights = await dock.locator('button').evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().height));
      expect(Math.min(...buttonHeights), 'Tablet and phone display controls need 44px targets').toBeGreaterThanOrEqual(44);
      await page.getByRole('button', { name: 'Close display controls' }).click();
      await expect(dock).toBeHidden();
    } else {
      await expect(toggle).toBeHidden();
      await expect(dock).toBeVisible();
      const buttonHeights = await dock.locator('button').evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().height));
      expect(Math.min(...buttonHeights), 'Desktop display controls need 40px targets').toBeGreaterThanOrEqual(40);
    }
    await assertFitsViewport(page, size.width);
  });
}

for (const size of appSizes) {
  test(`Encounter Review is keyboard-usable and fits ${size.label} (${size.width}x${size.height})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    await avoidThirdPartyRequests(page);
    await page.goto('/gm-screen/preview-campaign?demo=1');

    // On phones the encounter control lives in the closed Tools drawer.
    // Keyboard users open the drawer first, then activate Encounters.
    let encounters;
    if (size.width < 720) {
      const menu = page.getByTestId('live-tool-menu');
      await menu.focus();
      await page.keyboard.press('Enter');
      const drawer = page.getByTestId('live-tool-rail');
      await expect(drawer).toBeVisible();
      encounters = drawer.getByTestId('live-tool-combat');
    } else {
      encounters = page.getByTestId('live-tool-combat');
    }
    await encounters.focus();
    await expect(encounters).toBeFocused();
    await page.keyboard.press('Enter');
    if (size.width < 720) await expect(page.getByTestId('live-tool-rail')).toHaveCount(0);

    const launcher = page.getByTestId('live-encounter-launcher');
    await expect(launcher).toBeVisible();
    const choice = launcher.getByRole('combobox', { name: 'Choose battle type' });
    await expect(choice).toHaveValue('');
    await expect(choice.getByRole('option', { name: /Impromptu Battle/i })).toBeAttached();
    const launch = launcher.getByRole('button', { name: 'Start Impromptu Battle' });
    await expect(launch).toBeVisible();
    await expect(page.getByText(/No preparation needed/i)).toBeVisible();
    await expect(page.getByTestId('live-data-warning')).toHaveCount(0);

    // Review's replacement battlefield picker has three keyboard-focusable
    // mode buttons. The saved-map combobox is intentionally conditional.
    // Exercise the actual UI rather than the removed top-level map selector.
    const battlefield = launcher.getByTestId('battlefield-picker');
    const source = battlefield.getByRole('group', { name: 'Battlefield source' });
    const savedMode = source.getByRole('button', { name: 'Saved battle map' });
    const genericMode = source.getByRole('button', { name: 'Generic textured floor' });
    const noneMode = source.getByRole('button', { name: 'Plain stone floor' });
    const reset = launcher.getByRole('button', { name: 'Reset review' });
    await expect(noneMode).toHaveAttribute('aria-pressed', 'true');
    const targets = [choice, savedMode, genericMode, noneMode, reset, launch];
    const bounds = await Promise.all(targets.map(target => target.boundingBox()));
    for (const [index, bound] of bounds.entries()) {
      expect(bound?.height, `Encounter target ${index + 1} needs a 44px hit area`).toBeGreaterThanOrEqual(44);
    }

    await choice.focus();
    await expect(choice).toBeFocused();
    for (const control of [savedMode, genericMode, noneMode, reset, launch]) {
      await page.keyboard.press('Tab');
      await expect(control).toBeFocused();
    }

    // Saved maps remain keyboard-usable, without requiring an uploaded map
    // to exist in this demo campaign.
    await savedMode.focus();
    await page.keyboard.press('Enter');
    await expect(savedMode).toHaveAttribute('aria-pressed', 'true');
    const savedMap = battlefield.getByRole('combobox', { name: 'Saved battlefield map' });
    await expect(savedMap).toBeVisible();
    expect((await savedMap.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await genericMode.focus();
    await page.keyboard.press('Enter');
    await expect(genericMode).toHaveAttribute('aria-pressed', 'true');
    const grass = battlefield.getByTestId('terrain-choice-grass');
    await expect(grass).toBeVisible();
    await grass.focus();
    await page.keyboard.press('Enter');
    await expect(grass).toHaveAttribute('aria-pressed', 'true');
    await noneMode.focus();
    await page.keyboard.press('Enter');
    await expect(noneMode).toHaveAttribute('aria-pressed', 'true');
    await assertFitsViewport(page, size.width);

    await testInfo.attach(`encounter-review-${size.label}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
}

// No fixed Offline pill may cover the global nav, GM rail or encounter controls.
// The campaign pack manager remains accessible only after a deliberate action.
for (const size of [
  { label: 'phone', width: 390, height: 844 },
  { label: 'tablet', width: 768, height: 1024 },
  { label: 'desktop', width: 1440, height: 900 },
]) {
  test('GM Live has no floating Offline tab at ' + size.label, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    await avoidThirdPartyRequests(page);
    await page.goto('/gm-screen/preview-campaign?demo=1');
    await expect(page.getByTestId('live-session-grid')).toBeVisible();
    await expect(page.locator('.rqk-offline-launcher')).toHaveCount(0);
    await expect(page.locator('.rqk-offline-card')).toHaveCount(0);
    await assertFitsViewport(page, size.width);
  });
}

test('GM More opens offline-copy manager and can close it without a floating launcher', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await avoidThirdPartyRequests(page);
  await page.goto('/campaign/preview-campaign?demo=1&mode=creation');
  await expect(page.getByTestId('gm-active-workspace')).toBeVisible();
  await expect(page.locator('.rqk-offline-launcher')).toHaveCount(0);
  // The PWA manager discovers the route using a light 600ms observer.
  await page.waitForTimeout(700);
  await page.locator('.campaign-dashboard-group-row').getByRole('button', { name: 'More', exact: true }).click();
  await page.getByTestId('gm-offline-copy-action').click();
  await expect(page.getByRole('region', { name: 'Offline campaign' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Download Campaign|Refresh Copy/ })).toBeVisible();
  await page.getByRole('button', { name: 'Close offline campaign panel' }).click();
  await expect(page.locator('.rqk-offline-card')).toHaveCount(0);
  await expect(page.locator('.rqk-offline-launcher')).toHaveCount(0);
});

test('players can still access their offline copy from their campaign details', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await avoidThirdPartyRequests(page);
  await page.goto('/player/campaign/preview-campaign?demo=1');
  const saveOffline = page.getByRole('button', { name: /Save for offline play/ });
  await expect(saveOffline).toBeVisible();
  await page.waitForTimeout(700);
  await saveOffline.click();
  await expect(page.getByRole('region', { name: 'Offline campaign' })).toBeVisible();
  await expect(page.getByText('Offline Player Pack')).toBeVisible();
  await page.getByRole('button', { name: 'Close offline campaign panel' }).click();
});

for (const size of [
  { label: 'phone', width: 390, height: 844 },
  { label: 'desktop', width: 1440, height: 900 },
]) {
  test('dice opens from integrated navigation without a floating launcher on ' + size.label, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    await avoidThirdPartyRequests(page);
    await page.goto('/campaign/preview-campaign?demo=1&mode=creation');
    await expect(page.getByTestId('gm-active-workspace')).toBeVisible();
    const floating = page.getByTestId('dice-roller-toggle');
    await expect(floating).toBeHidden();
    if (size.width >= 720) {
      const rail = page.getByRole('complementary', { name: 'App navigation' });
      const trigger = rail.getByRole('button', { name: 'Open dice roller' });
      await expect(trigger).toBeVisible();
      const [triggerBox, railBox] = await Promise.all([trigger.boundingBox(), rail.boundingBox()]);
      expect(triggerBox && railBox).toBeTruthy();
      expect((triggerBox?.x || 0) + (triggerBox?.width || 0), 'Dice action must fit inside the real app rail')
        .toBeLessThanOrEqual((railBox?.x || 0) + (railBox?.width || 0) + 2);
      await trigger.click();
    } else {
      await page.getByRole('button', { name: 'Open more tools' }).click();
      await page.getByRole('dialog', { name: 'More app tools' }).getByRole('button', { name: 'Dice roller' }).click();
    }
    await expect(page.getByTestId('dice-roller-panel')).toBeVisible();
    const panel = await page.getByTestId('dice-roller-panel').boundingBox();
    expect(panel).not.toBeNull();
    expect((panel?.x || 0) + (panel?.width || 0)).toBeLessThanOrEqual(size.width + 1);
    // The desktop tray leaves a protected right-hand lane for Rook and
    // feedback buttons, rather than covering those fixed launchers.
    if (size.width >= 720) {
      expect(size.width - ((panel?.x || 0) + (panel?.width || 0))).toBeGreaterThanOrEqual(100);
    }
    await page.getByTestId('dice-roller-close').click();
    await expect(page.getByTestId('dice-roller-panel')).toHaveCount(0);
    await expect(floating).toBeHidden();
    await assertFitsViewport(page, size.width);
  });
}

// The installed PWA can be fine in unit tests but unusable by touch from
// the Home hub. Exercise the actual Home centre → material → die-type flow
// in Chromium, including the landscape Android viewport.
for (const size of [
  { label: 'phone', width: 390, height: 844 },
  { label: 'landscape phone', width: 844, height: 390 },
]) {
  test(`Home 3D dice wheel opens and stays operable on ${size.label}`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    await avoidThirdPartyRequests(page);
    await page.goto('/home?demo=1');
    const hub = page.getByTestId('home-hub-wheel');
    await expect(hub).toBeVisible();
    await hub.getByRole('button', { name: 'Open the dice roller' }).click();
    const overlay = page.getByTestId('dice-wheel-overlay');
    await expect(overlay).toBeVisible();
    const picker = overlay.getByTestId('dice-dye-gallery-3d');
    await expect(picker).toBeVisible();
    // One wedge per dye in DICE_DYES (nine classic dyes plus Storm and Molten).
    await expect(picker.locator('[data-wheel-index]')).toHaveCount(11);
    const firstRing = picker.locator('.guild-wheel__ring');
    const initial = await firstRing.getAttribute('style');
    const material = picker.getByTestId('dice-dye-moss');
    await material.click();
    await expect(material).toHaveAttribute('aria-checked', 'true');
    expect(await firstRing.getAttribute('style')).not.toEqual(initial);
    await picker.getByTestId('dice-dye-confirm').click();
    const types = overlay.getByTestId('global-dice-wheel');
    await expect(types).toBeVisible();
    await expect(types.locator('.guild-wheel__inner-mode')).toHaveCount(3);
    await types.getByTestId('select-d6-btn').click();
    await expect(types.getByTestId('select-d6-btn')).toHaveAttribute('aria-checked', 'true');
    await expect(types.getByTestId('roll-advantage-btn')).toHaveAttribute('aria-disabled', 'true');
    const wheelBox = await types.locator('.guild-wheel__svg').boundingBox();
    expect(wheelBox).not.toBeNull();
    expect(wheelBox!.x).toBeGreaterThanOrEqual(-1);
    expect(wheelBox!.x + wheelBox!.width).toBeLessThanOrEqual(size.width + 2);
    expect(wheelBox!.y).toBeGreaterThanOrEqual(-1);
    expect(wheelBox!.y + wheelBox!.height).toBeLessThanOrEqual(size.height + 2);
    await overlay.getByTestId('dice-roller-close').click();
    await expect(overlay).toHaveCount(0);
    await expect(hub).toBeVisible();
    await assertFitsViewport(page, size.width);
  });
}

for (const size of appSizes) {
  test(`public landing and sign-in fit ${size.label} (${size.width}x${size.height})`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    await avoidThirdPartyRequests(page);
    await page.goto('/');
    await expect(page.getByTestId('landing-page')).toBeVisible();
    await expect(page.getByRole('heading', { name: /Your campaign/i })).toBeVisible();
    await assertFitsViewport(page, size.width);

    const signIn = page.getByTestId('landing-signin-btn');
    await expect(signIn).toBeVisible();
    await signIn.click();
    await expect(page).toHaveURL(/\/auth(?:\?|$)/);
    await expect(page.getByTestId('auth-page')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    await expect(page.locator('#login-identifier')).toBeVisible();
    await expect(page.locator('#login-password')).toBeVisible();
    await assertFitsViewport(page, size.width);
  });
}

// Touch targets. docs/DESIGN_SYSTEM.md sets ~44px as the floor on phones.
//
// This is a browser check rather than a stylesheet scan because the
// stylesheets set heights for the same control in several places across
// several breakpoints, and public/rq-polish.css then overrides some of them
// with !important. Reading the CSS found three undersized controls; measuring
// the rendered page found nine, including footer links at 30px and the
// landing card links at 24px.
for (const size of [
  { label: 'small phone', width: 320 },
  { label: 'phone', width: 390 },
]) {
  for (const route of ['/', '/auth', '/auth?mode=register']) {
    test(`every control on ${route} clears 44px at ${size.label} (${size.width}px)`, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: 780 });
      await avoidThirdPartyRequests(page);
      await page.goto(route);
      await expect(page.locator('#root')).toBeVisible();
      // Let entrance motion and any responsive JS settle before measuring.
      await page.waitForTimeout(1200);

      const undersized = await page.evaluate(() => {
        const visible = (el: Element) => {
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0 && getComputedStyle(el).visibility !== 'hidden';
        };
        return [...document.querySelectorAll('button, [role="button"], [role="tab"]')]
          .filter(visible)
          .map(el => ({ height: Math.round(el.getBoundingClientRect().height), label: (el.textContent || '').trim().slice(0, 24) }))
          .filter(item => item.height < 44)
          .map(item => `${item.label || '(unlabelled)'} -> ${item.height}px`);
      });

      expect(undersized, 'controls below the 44px touch-target floor').toEqual([]);
      await assertFitsViewport(page, size.width);
    });
  }
}

// The landing hero puts a mock app screenshot beside the copy. It is the
// first thing a visitor sees, and it has a lot of internal structure -- a
// sidebar, a tab row, a four-up stat grid -- so it needs real width.
//
// It used to stay two-column down to 761px, because public/rq-polish.css is
// linked outside the build and its !important rules beat the bundled
// stylesheet's 1040px collapse. At 768px, iPad portrait, the preview was
// squeezed to roughly 330px and its labels broke mid-word: "Overvie/w",
// "SES/SIO/NS", "CHA/RAC/TER/S".
//
// 1181px is where desktop starts per docs/DESIGN_SYSTEM.md.
for (const size of [
  { label: 'tablet portrait', width: 768, height: 1024 },
  { label: 'tablet landscape', width: 1024, height: 768 },
  { label: 'tablet ceiling', width: 1180, height: 900 },
]) {
  test(`landing hero is one column at ${size.label} (${size.width}px)`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    await avoidThirdPartyRequests(page);
    await page.goto('/');
    await expect(page.getByTestId('landing-page')).toBeVisible();

    const columns = await page.evaluate(() => {
      const hero = document.querySelector('.landing-final-hero');
      return hero ? getComputedStyle(hero).gridTemplateColumns.trim().split(/\s+/).length : 0;
    });
    expect(columns, 'hero should be a single column below the desktop breakpoint').toBe(1);

    // The Explore Keeper wheel must get room to read (it caps at 440px).
    const wheelWidth = await page.evaluate(() => {
      const wheel = document.querySelector('.landing-explore .guild-wheel__svg');
      return wheel ? Math.round(wheel.getBoundingClientRect().width) : 0;
    });
    expect(wheelWidth).toBeGreaterThan(300);

    await assertFitsViewport(page, size.width);
  });
}

test('landing hero is two columns on desktop', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await avoidThirdPartyRequests(page);
  await page.goto('/');
  await expect(page.getByTestId('landing-page')).toBeVisible();

  const columns = await page.evaluate(() => {
    const hero = document.querySelector('.landing-final-hero');
    return hero ? getComputedStyle(hero).gridTemplateColumns.trim().split(/\s+/).length : 0;
  });
  expect(columns, 'the two-column hero should still apply on desktop').toBe(2);
});

for (const size of [
  { label: '720p TV', width: 1280, height: 720 },
  { label: '1080p TV', width: 1920, height: 1080 },
]) {
  test(`four revealed NPCs fit a ${size.label} screen without scrolling`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    await avoidThirdPartyRequests(page);

    // The demo workspace's own campaign: a campaign that does not exist is
    // refused (404) and its display is blanked, by design (#773).
    const campaignId = 'preview-campaign';
    // Display records are owned (#773): the read-only demo's scope is
    // 'local-preview', and an unowned v1 record is refused by design.
    await page.addInitScript(id => {
      sessionStorage.setItem('rqk.readOnlyDemo.v1', '1');
      localStorage.setItem(`rqk.liveDisplay.v2.local-preview.${encodeURIComponent(id)}`, JSON.stringify({ owner: 'local-preview', campaign_id: id, state: {
        sync_id: 'browser-smoke-npcs',
        mode: 'npc-grid',
        updated_at: '2099-12-31T23:59:59.000Z',
        sequence: 4102444799000,
        payload: {
          display_target: 'standing-tv',
          title: 'The Forest Council',
          eyebrow: 'NPCs revealed',
          npcs: [
            { id: 'one', name: 'Elder Rowan' },
            { id: 'two', name: 'Scout Brin' },
            { id: 'three', name: 'Mara Ember' },
            { id: 'four', name: 'Captain Thorn' },
          ],
        },
      } }));
    }, campaignId);
    await page.goto(`/player-display/${campaignId}?target=standing-tv`);
    const display = page.getByTestId('player-display-page');
    await expect(display).toHaveAttribute('data-display-mode', 'npc-grid');
    await expect(display).toHaveAttribute('data-display-target', 'standing-tv');
    await expect(page.locator('.rqk-player-display__npc-card')).toHaveCount(4);
    await assertFitsViewport(page, size.width);

    const bounds = await page.locator('.rqk-player-display__npc-card').evaluateAll(nodes =>
      nodes.map(node => {
        const rect = node.getBoundingClientRect();
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
      }));
    for (const rect of bounds) {
      expect(rect.left).toBeGreaterThanOrEqual(-1);
      expect(rect.top).toBeGreaterThanOrEqual(-1);
      expect(rect.right).toBeLessThanOrEqual(size.width + 1);
      expect(rect.bottom).toBeLessThanOrEqual(size.height + 1);
      expect(rect.bottom - rect.top, 'An NPC must have nonzero card height').toBeGreaterThan(50);
    }
    const vertical = await display.evaluate(node => ({
      content: node.scrollHeight,
      viewport: node.clientHeight,
    }));
    expect(vertical.content, 'TV display must fit into one screen').toBeLessThanOrEqual(vertical.viewport + 2);
  });
}


test('large 720p NPC scenes paginate instead of squeezing 17 portraits into one screen', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await avoidThirdPartyRequests(page);
  await page.addInitScript(() => {
    sessionStorage.setItem('rqk.readOnlyDemo.v1', '1');
    localStorage.setItem('rqk.liveDisplay.v2.local-preview.preview-campaign', JSON.stringify({ owner: 'local-preview', campaign_id: 'preview-campaign', state: {
      mode: 'npc-grid', sync_id: 'paging-test', sequence: 4102444799000,
      updated_at: '2099-12-31T23:59:59.000Z',
      payload: {
        display_target: 'standing-tv', title: 'The Full Council',
        npcs: Array.from({ length: 17 }, (_, index) => ({
          id: String(index + 1), name: `NPC ${index + 1}`,
        })),
      },
    } }));
  });
  await page.goto('/player-display/preview-campaign?target=standing-tv');
  await expect(page.getByTestId('player-display-page')).toHaveAttribute('data-display-mode', 'npc-grid');
  await expect(page.locator('.rqk-player-display__npc-card')).toHaveCount(8);
  await expect(page.getByText('Page 1 of 3 · 17 NPCs')).toBeVisible();
  await page.getByRole('button', { name: 'Next NPC page' }).click();
  await expect(page.getByText('Page 2 of 3 · 17 NPCs')).toBeVisible();
  await expect(page.locator('.rqk-player-display__npc-card')).toHaveCount(8);
  await page.getByRole('button', { name: 'Next NPC page' }).click();
  await expect(page.getByText('Page 3 of 3 · 17 NPCs')).toBeVisible();
  await expect(page.locator('.rqk-player-display__npc-card')).toHaveCount(1);
  await expect(page.getByText('NPC 17')).toBeVisible();
  await assertFitsViewport(page, 1280);
});

test('a physical TV keeps its layout even when the last GM broadcast targeted a table', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await avoidThirdPartyRequests(page);
  await page.addInitScript(() => {
    sessionStorage.setItem('rqk.readOnlyDemo.v1', '1');
    localStorage.setItem('rqk.liveDisplay.v2.local-preview.preview-campaign', JSON.stringify({ owner: 'local-preview', campaign_id: 'preview-campaign', state: {
      mode: 'title', sync_id: 'layout-test', sequence: 4102444799000,
      updated_at: '2099-12-31T23:59:59.000Z',
      payload: {
        display_target: 'virtual-table', title: 'A New Scene',
      },
    } }));
  });
  await page.goto('/player-display/preview-campaign?target=standing-tv');
  await expect(page.getByTestId('player-display-page')).toHaveAttribute('data-display-target', 'standing-tv');
  await expect(page.getByRole('heading', { name: 'A New Scene' })).toBeVisible();
  await page.goto('/player-display/preview-campaign?target=virtual-table');
  await expect(page.getByTestId('player-display-page')).toHaveAttribute('data-display-target', 'virtual-table');
});


test('desktop blue control reveals only the citrus gradient underline on hover', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await avoidThirdPartyRequests(page);
  await page.goto('/');
  const button = page.getByTestId('landing-signin-btn');
  await expect(button).toBeVisible();
  const readStyle = () => button.evaluate(node => {
    const style = getComputedStyle(node);
    return {
      backgroundColor: style.backgroundColor,
      backgroundImage: style.backgroundImage,
      backgroundSize: style.backgroundSize,
      transitionDuration: style.transitionDuration,
    };
  });
  const resting = await readStyle();
  expect(resting.backgroundColor).toBe('rgb(26, 27, 31)');
  expect(resting.backgroundImage).toContain('224, 126, 46');
  expect(resting.backgroundSize).toMatch(/^0(?:px|%) 3px$/);
  expect(resting.transitionDuration).toContain('0.34s');

  await button.hover();
  await expect(button).toHaveCSS('background-size', '100% 3px');
  await page.mouse.move(4, 600);
  await expect.poll(async () => (await readStyle()).backgroundSize).toMatch(/^0(?:px|%) 3px$/);
});

test('auth selected tabs keep blue fill with a persistent citrus underline', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await avoidThirdPartyRequests(page);
  await page.goto('/');
  await page.getByTestId('landing-signin-btn').click();
  const login = page.getByRole('tab', { name: 'Sign in' });
  const register = page.getByRole('tab', { name: 'Create account' });
  await expect(login).toHaveAttribute('aria-selected', 'true');
  await expect(login).toHaveCSS('background-size', '100% 3px');
  await register.click();
  await expect(register).toHaveAttribute('aria-selected', 'true');
  await expect(register).toHaveCSS('background-size', '100% 3px');
  await expect(login).toHaveAttribute('aria-selected', 'false');
  await page.mouse.move(4, 600);
  await expect(login).toHaveCSS('background-size', /^0(?:px|%) 3px$/);
  await assertFitsViewport(page, 390);
});

test('reduced-motion preference keeps instant citrus underline without animation', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await avoidThirdPartyRequests(page);
  await page.goto('/');
  const button = page.getByTestId('landing-signin-btn');
  await expect(button).toBeVisible();
  await expect(button).toHaveCSS('transition-duration', '0s');
  await button.hover();
  await expect(button).toHaveCSS('background-size', '100% 3px');
});

// The page sky (now the Slate and Ember sky, DESIGN_SYSTEM "Slate and Ember") is
// a plain colour gradient painted once on <html>; page surfaces above it are
// see-through so the turning backdrop hexagons show between panels. No
// image texture is allowed anywhere.
test('page surfaces are midnight or the stage sky, never the retired craft-paper texture', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await avoidThirdPartyRequests(page);
  await page.goto('/');
  const landing = page.getByTestId('landing-page');
  await expect(landing).toBeVisible();
  const landingImage = await landing.evaluate((node) => getComputedStyle(node).backgroundImage);
  expect(landingImage).not.toContain('url(');
  expect(landingImage === 'none' || landingImage.startsWith('linear-gradient(')).toBe(true);
  const sky = await page.evaluate(() => {
    const style = getComputedStyle(document.documentElement);
    return { color: style.backgroundColor, image: style.backgroundImage };
  });
  expect(sky.color).toBe('rgb(26, 27, 31)');
  // The Slate and Ember sky: a flat graphite gradient.
  expect(/^(?:linear|radial)-gradient\(/.test(sky.image)).toBe(true);
  expect(sky.image).not.toContain('url(');
  await page.getByTestId('landing-signin-btn').click();
  const login = page.getByTestId('auth-page');
  await expect(login).toBeVisible();
  await expect(login).toHaveCSS('background-image', 'none');
  await expect(login).toHaveCSS('background-color', 'rgb(26, 27, 31)');
});

test('1080p player display shows the turning hexagons behind a clear frame, no wallpaper image', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await avoidThirdPartyRequests(page);
  await page.addInitScript(() => {
    sessionStorage.setItem('rqk.readOnlyDemo.v1', '1');
  });
  await page.goto('/player-display/browser-smoke-flat-navy?target=standing-tv');
  const screen = page.getByTestId('player-display-page');
  await expect(screen).toBeVisible();
  await expect(screen).toHaveAttribute('data-display-target', 'standing-tv');
  const frame = page.locator('.rqk-player-display__frame');
  await expect(frame).toBeVisible();
  // The owner asked for the site's slow-turning hexagons behind the TV
  // display, so the frame is see-through and draws no image of its own.
  await expect(frame).toHaveCSS('background-image', 'none');
  await expect(frame).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(screen.locator('> .rq-hex-backdrop')).toHaveCount(1);
  const screenImage = await screen.evaluate(el => getComputedStyle(el).backgroundImage);
  expect(screenImage).not.toContain('url(');
});


// Browser regression for #779. These are real interactions against the built
// frontend, but every /api request is answered by an in-memory fixture. The
// test never sends writes to the hosted API or uses a real account.
for (const size of [
  { label: 'phone', width: 390, height: 844 },
  { label: 'desktop', width: 1440, height: 900 },
]) {
  test('rapid HP and temporary HP taps persist through a slow server on ' + size.label, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    await page.addInitScript(token => {
      localStorage.setItem('dm_token', token);
      localStorage.setItem('dm_username', 'responsive-display-user');
    }, syntheticDisplayToken);
    await avoidThirdPartyRequests(page);

    const characterId = 'browser-fixture-hp';
    let stored = {
      id: characterId, user_id: 'responsive-display-user',
      name: 'Synthetic Hero', level: 3, character_class: 'Rogue',
      race: 'Human', edition: '2014',
      strength: 10, dexterity: 16, constitution: 12,
      intelligence: 10, wisdom: 12, charisma: 10,
      max_hit_points: 20, current_hit_points: 20,
      temporary_hit_points: 0, armor_class: 14, hit_dice: '3d8',
    };
    const patches: Record<string, unknown>[] = [];
    let completed = 0;
    await page.route('**/api/**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname;
      if (path === '/api/auth/me') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ username: 'responsive-display-user' }) });
      }
      if (path === '/api/characters/' + characterId && request.method() === 'GET') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(stored) });
      }
      if (path === '/api/characters/' + characterId && request.method() === 'PATCH') {
        const changes = request.postDataJSON() as Record<string, unknown>;
        // A deliberately slow API demonstrates that clicks remain usable
        // while the character save queue serialises its server requests.
        await new Promise(resolve => setTimeout(resolve, 750));
        patches.push(changes);
        stored = { ...stored, ...changes };
        completed += 1;
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(stored) });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: request.method() === 'GET' ? '[]' : '{}' });
    });

    // The classic sheet: the hexagon sheet now answers /characters/:id.
    await page.goto('/characters/' + characterId + '/classic');
    const hp = page.getByRole('meter', { name: 'Hit points remaining' });
    const damage = page.getByRole('button', { name: 'Take 1 hit point of damage' });
    const addTemp = page.getByRole('button', { name: 'Add 1 temporary hit point' });
    const saveStatus = page.getByTestId('hp-save-status');
    await expect(hp).toHaveAttribute('aria-valuenow', '20');
    await expect(damage).toBeEnabled();

    await damage.click();
    await damage.click();
    await damage.click();
    // Every click counts now, before the 750ms server responses arrive.
    await expect(hp).toHaveAttribute('aria-valuenow', '17');
    await expect(saveStatus).toContainText('Saving');
    await expect(damage).toBeEnabled();

    await addTemp.click();
    await addTemp.click();
    await damage.click(); // consumes one pending temporary HP, not real HP
    await expect(hp).toHaveAttribute('aria-valuenow', '17');
    await expect(page.locator('.clean-sheet-combat-temp-pill')).toHaveText('Temp 1');

    await expect.poll(() => completed, { timeout: 25_000 }).toBe(6);
    await expect(saveStatus).toHaveText('');
    expect(patches.filter(p => 'current_hit_points' in p).map(p => p.current_hit_points)).toEqual([19, 18, 17, 17]);
    // Damage PATCHes also carry the current temp HP (zero for the first
    // three damage taps); temp changes then produce 1, 2, and finally 1.
    expect(patches.filter(p => 'temporary_hit_points' in p).map(p => p.temporary_hit_points)).toEqual([0, 0, 0, 1, 2, 1]);
    expect(stored.current_hit_points).toBe(17);
    expect(stored.temporary_hit_points).toBe(1);

    await page.reload();
    await expect(hp).toHaveAttribute('aria-valuenow', '17');
    await expect(page.locator('.clean-sheet-combat-temp-pill')).toHaveText('Temp 1');
    await assertFitsViewport(page, size.width);
  });
}


// Reproduces the screenshot where the desktop campaign workspace is obscured
// by the global icon-only rail. Uses the isolated read-only preview campaign.
for (const size of [
  { label: 'laptop', width: 1366, height: 768 },
  { label: 'desktop', width: 1640, height: 900 },
  { label: 'tablet', width: 1024, height: 768 },
]) {
  test('campaign workspace sidebar stays beside the app rail on ' + size.label, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    await avoidThirdPartyRequests(page);
    await page.goto('/campaign/preview-campaign?demo=1&mode=creation');
    const heading = page.getByRole('heading', { name: 'Preview campaign', exact: true });
    await expect(heading).toBeVisible();
    await expect(page.getByTestId('gm-active-workspace')).toBeVisible();
    const [rail, header, nav, main, title] = await Promise.all([
      page.locator('.rqk-app-rail').boundingBox(),
      page.locator('.campaign-dashboard-header').boundingBox(),
      page.getByRole('navigation', { name: 'Campaign workspace' }).boundingBox(),
      page.locator('.guild-command-main').boundingBox(),
      heading.boundingBox(),
    ]);
    const railRight = (rail?.x || 0) + (rail?.width || 0);
    const positions = JSON.stringify({ railRight, header, nav, main, title });
    expect(rail && header && nav && main && title, 'All navigation layout surfaces must be visible').toBeTruthy();
    expect((header?.x || 0) + 2, 'Campaign heading hidden behind global nav: ' + positions).toBeGreaterThanOrEqual(railRight);
    expect((nav?.x || 0) + 2, 'Campaign tool menu hidden behind global nav: ' + positions).toBeGreaterThanOrEqual(railRight);
    expect((main?.x || 0) + 2, 'Campaign contents hidden behind global nav: ' + positions).toBeGreaterThanOrEqual(railRight);
    expect((title?.x || 0) + 2, 'Campaign title hidden behind global nav: ' + positions).toBeGreaterThanOrEqual(railRight);
    await assertFitsViewport(page, size.width);
  });
}

// Regression: main navigation must not collapse when entering the Homebrew
// library. Previously /homebrew was incorrectly classified as a compact
// working-surface route, shrinking the desktop global rail from 236px to 76px.
for (const size of [
  { label: 'laptop', width: 1366, height: 768 },
  { label: 'desktop', width: 1440, height: 900 },
  { label: 'tablet', width: 1024, height: 768 },
]) {
  test('Homebrew preserves the Home navigation rail width on ' + size.label, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    await page.addInitScript(token => {
      localStorage.setItem('dm_token', token);
      localStorage.setItem('dm_username', 'responsive-display-user');
    }, syntheticDisplayToken);
    await avoidThirdPartyRequests(page);
    await page.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname;
      let data: unknown = [];
      if (path === '/api/auth/me') data = { username: 'responsive-display-user' };
      else if (path === '/api/admin/check') data = { is_admin: false };
      else if (path === '/api/dashboard/bootstrap') {
        data = { characters: [], campaigns: [], homebrew_items: [], site_settings: {}, is_admin: false };
      }
      else if (path === '/api/homebrew') data = { homebrew: {} };
      else if (path === '/api/site-settings') data = {};
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
    });

    await page.goto('/home');
    const shell = page.locator('.rqk-app-shell');
    const rail = page.getByRole('complementary', { name: 'App navigation' });
    const primaryNav = page.getByRole('navigation', { name: 'Main app sections' });
    await expect(rail).toBeVisible();
    await expect(shell).not.toHaveAttribute('data-rq-focus', 'detail');
    const before = await rail.boundingBox();
    expect(before, 'The Home rail must have a measurable desktop/tablet width').toBeTruthy();

    await primaryNav.getByRole('link', { name: 'Homebrew' }).click();
    await expect(page).toHaveURL(/\/homebrew\/?$/);
    await expect(shell).not.toHaveAttribute('data-rq-focus', 'detail');
    await expect(primaryNav.getByRole('link', { name: 'Homebrew' })).toHaveAttribute('aria-current', 'page');
    const after = await rail.boundingBox();
    expect(after, 'The Homebrew rail must remain visible').toBeTruthy();
    expect(Math.abs((after?.width || 0) - (before?.width || 0)), 'Global navigation should not shrink when Homebrew opens').toBeLessThanOrEqual(2);
    if (size.width >= 1181) {
      expect((after?.width || 0), 'Desktop main navigation should retain its labelled width').toBeGreaterThanOrEqual(200);
      await expect(primaryNav.getByRole('link', { name: 'Homebrew' }).locator('span')).toBeVisible();
    }
  });
}



/* The phone dock is persistent: visiting a primary section must not switch it
 * off or cover the section's working content. Standalone immersive screens
 * deliberately use their own controls and are not part of this shell check. */
for (const width of [320, 390]) {
  test(`five-tab phone dock remains visible across Home, Characters and Campaigns at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 780 });
    await page.addInitScript(token => {
      localStorage.setItem('dm_token', token);
      localStorage.setItem('dm_username', 'responsive-display-user');
    }, syntheticDisplayToken);
    await avoidThirdPartyRequests(page);
    await page.route('**/api/**', route => {
      const url = new URL(route.request().url()).pathname;
      let data: unknown = {};
      if (url === '/api/auth/me') data = { username: 'responsive-display-user' };
      else if (url === '/api/admin/check') data = { is_admin: false };
      else if (url === '/api/dashboard/bootstrap') data = { characters: [], campaigns: [], homebrew_items: [], site_settings: {}, is_admin: false };
      else if (url === '/api/characters' || url === '/api/campaigns') data = [];
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
    });

    await page.goto('/home');
    const rail = page.getByRole('complementary', { name: 'App navigation' });
    const nav = page.getByRole('navigation', { name: 'Main app sections' });
    await expect(rail).toBeVisible();
    await expect(nav.getByRole('link')).toHaveCount(5);

    for (const section of [
      { name: 'Characters', target: '/characters' },
      { name: 'Campaigns', target: '/campaigns' },
      { name: 'Home', target: '/home' },
    ]) {
      await nav.getByRole('link', { name: section.name, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(section.target + '$'));
      await expect(rail).toBeVisible();
      await expect(nav.getByRole('link')).toHaveCount(5);
      const bounds = await rail.boundingBox();
      expect(bounds, 'The phone dock should occupy visible space').not.toBeNull();
      expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(781);
      expect(bounds!.height).toBeGreaterThanOrEqual(44);
      await assertFitsViewport(page, width);
    }
  });
}


// Real landscape phones exceed the 719px portrait breakpoint but still use
// the compact dock. Desktop browsers resized to the same width must keep their
// ordinary tablet rail; these tests explicitly create a coarse touch context.
for (const size of [
  { label: 'compact landscape phone', width: 844, height: 390 },
  { label: 'wide landscape phone', width: 932, height: 430 },
]) {
  test(`landscape touch phone keeps the bottom dock and accessible public entry at ${size.width}x${size.height}`, async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: size.width, height: size.height },
      hasTouch: true,
      isMobile: true,
      serviceWorkers: 'block',
      baseURL: 'http://127.0.0.1:4173',
    });
    const page = await context.newPage();
    try {
      await avoidThirdPartyRequests(page);
      await page.goto('/');
      await expect(page.getByTestId('landing-page')).toBeVisible();
      await expect(page.getByTestId('landing-signin-btn')).toBeVisible();
      await assertFitsViewport(page, size.width);
      await page.getByTestId('landing-signin-btn').click();
      await expect(page.getByTestId('auth-page')).toBeVisible();
      await expect(page.locator('#login-identifier')).toBeVisible();
      await assertFitsViewport(page, size.width);

      await page.addInitScript(token => {
        localStorage.setItem('dm_token', token);
        localStorage.setItem('dm_username', 'responsive-display-user');
      }, syntheticDisplayToken);
      await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        let data: unknown = {};
        if (path === '/api/auth/me') data = { username: 'responsive-display-user' };
        else if (path === '/api/admin/check') data = { is_admin: false };
        else if (path === '/api/dashboard/bootstrap') data = { characters: [], campaigns: [], homebrew_items: [], site_settings: {}, is_admin: false };
        else if (path === '/api/characters' || path === '/api/campaigns') data = [];
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
      });
      await page.goto('/home');
      const shell = page.locator('.rqk-app-shell');
      await expect(shell).toHaveAttribute('data-rq-device', 'mobile');
      const dock = page.getByRole('complementary', { name: 'App navigation' });
      await expect(dock).toBeVisible();
      const nav = page.getByRole('navigation', { name: 'Main app sections' });
      await expect(nav.getByRole('link')).toHaveCount(5);
      const bounds = await dock.boundingBox();
      expect(bounds).not.toBeNull();
      expect(bounds!.height).toBeGreaterThanOrEqual(44);
      expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(size.height + 2);

      await nav.getByRole('link', { name: 'Characters', exact: true }).click();
      await expect(page).toHaveURL(new RegExp('/characters$'));
      await expect(dock).toBeVisible();
      await assertFitsViewport(page, size.width);

      await nav.getByRole('link', { name: 'Campaigns', exact: true }).click();
      await expect(page).toHaveURL(new RegExp('/campaigns$'));
      await expect(dock).toBeVisible();
      await assertFitsViewport(page, size.width);
    } finally {
      await context.close();
    }
  });
}

// Landscape tablet GMs need actual tool names, not icons requiring a mouse
// hover. Verify the wider rail does not overlap the session workspace and
// that controls remain hittable after the portrait/desktop CSS cascade.
for (const width of [1024, 1180]) {
  test(`Landscape tablet Live Play keeps its labelled rail clickable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 768 });
    await avoidThirdPartyRequests(page);
    await page.goto('/gm-screen/preview-campaign?demo=1');

    const grid = page.getByTestId('live-session-grid');
    await expect(grid).toHaveAttribute('data-rq-live-variant', 'tablet');
    const rail = page.getByTestId('live-tool-rail');
    const combat = rail.getByTestId('live-tool-combat');
    const category = rail.getByTestId('live-category-npcs');
    const main = grid.locator('.rqk-live-grid__main');

    await expect(rail).toBeVisible();
    await expect(combat).toBeVisible();
    await expect(rail.getByTestId('live-tool-filter')).toBeVisible();
    // Shared visual styles may position labels relatively for the underline;
    // assert actual readable width rather than an unrelated CSS position value.
    const labelWidth = await combat.locator('span').evaluate(el => el.getBoundingClientRect().width);
    expect(labelWidth).toBeGreaterThan(55);

    const railBox = await rail.boundingBox();
    const mainBox = await main.boundingBox();
    expect(railBox?.width).toBeGreaterThanOrEqual(170);
    expect(railBox?.width).toBeLessThanOrEqual(200);
    expect((railBox?.x || 0) + (railBox?.width || 0)).toBeLessThanOrEqual((mainBox?.x || 0) + 2);
    expect(railBox?.height).toBeLessThanOrEqual(768 - 24 + 2);

    // A click must land on the rail button, not on the adjoining workspace.
    for (const button of [combat, category]) {
      await button.scrollIntoViewIfNeeded();
      const hit = await button.evaluate(el => {
        const bounds = el.getBoundingClientRect();
        const top = document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
        return el === top || el.contains(top);
      });
      expect(hit, 'The GM tool rail must remain above the adjacent panel').toBe(true);
    }

    await combat.click();
    await expect(page.getByTestId('live-encounter-launcher')).toBeVisible();
    await assertFitsViewport(page, width);
  });
}


// Campaign entry is two-stage: choose a specific campaign, then select the
// workspace. Keep the chooser usable on phone, landscape tablet and desktop.
for (const size of [
  { label: 'phone', width: 390, height: 844 },
  { label: 'tablet landscape', width: 1024, height: 768 },
  { label: 'desktop', width: 1440, height: 900 },
]) {
  test(`Campaign mode chooser navigates into both GM workspaces on ${size.label}`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    await avoidThirdPartyRequests(page);
    await page.goto('/campaign/preview-campaign?demo=1');

    const chooser = page.getByTestId('campaign-mode-selector');
    await expect(chooser).toBeVisible();
    await expect(chooser.getByRole('heading', { name: 'Preview campaign' })).toBeVisible();
    await expect(page.getByTestId('campaign-mode-creation')).toBeVisible();
    await expect(page.getByTestId('campaign-mode-live')).toBeVisible();
    // The pilot must actually paint its opt-in scheme despite global CSS
    // resets. Check real computed styles on all three device sizes.
    for (const [id, topBorder] of [
      ['campaign-mode-creation', 'rgb(224, 126, 46)'],
      ['campaign-mode-live', 'rgb(138, 139, 148)'],
    ] as const) {
      const look = await page.getByTestId(id).evaluate(element => {
        const style = getComputedStyle(element);
        return {
          background: style.backgroundColor,
          topBorder: style.borderTopColor,
          shadow: style.boxShadow,
          readableLabel: style.color,
        };
      });
      expect(look.background).toBe('rgb(24, 25, 28)');
      expect(look.topBorder).toBe(topBorder);
      expect(look.shadow).toContain('inset');
      expect(look.readableLabel).toBe('rgb(237, 237, 239)');
    }
    await assertFitsViewport(page, size.width);

    await page.getByTestId('campaign-mode-creation').click();
    await expect(page).toHaveURL(/\\?mode=creation/);
    await expect(page.getByTestId('gm-active-workspace')).toBeVisible();
    await page.getByRole('button', { name: 'Back to campaign modes' }).click();
    await expect(chooser).toBeVisible();

    await page.getByTestId('campaign-mode-live').click();
    await expect(page).toHaveURL(new RegExp('/gm-screen/preview-campaign'));
    await expect(page.getByTestId('live-session-grid')).toBeVisible();
    await page.getByRole('button', { name: 'Modes', exact: true }).click();
    await expect(chooser).toBeVisible();
    await assertFitsViewport(page, size.width);
  });
}


// The campaign library uses the same opt-in palette, without changing the
// existing three device-specific grid layouts or the primary click targets.
for (const size of [
  { label: 'phone', width: 390, height: 844 },
  { label: 'landscape tablet', width: 1024, height: 768 },
  { label: 'desktop', width: 1440, height: 900 },
]) {
  test(`My Campaigns Midnight Magenta pilot keeps cards readable on ${size.label}`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    await avoidThirdPartyRequests(page);
    await page.goto('/campaigns?demo=1');

    await expect(page.getByRole('heading', { name: 'My Campaigns' })).toBeVisible();
    const hero = page.locator('.campaigns-library-hero');
    const card = page.locator('.campaign-library-card--simple').first();
    await expect(hero).toBeVisible();
    await expect(card).toBeVisible();

    const look = await card.evaluate(element => {
      const style = getComputedStyle(element);
      return { background: style.backgroundColor, shadow: style.boxShadow };
    });
    const heroColour = await hero.evaluate(element => getComputedStyle(element).backgroundColor);
    expect(heroColour).toBe('rgb(24, 25, 28)');
    expect(look.background).toBe('rgb(31, 32, 36)');
    expect(look.shadow).toContain('inset');

    const open = card.getByRole('button', { name: /Open Campaign|Open Player Campaign/ });
    await expect(open).toBeVisible();
    await open.focus();
    const focus = await open.evaluate(element => getComputedStyle(element).outlineStyle);
    expect(focus).not.toBe('none');
    await assertFitsViewport(page, size.width);
  });
}

test('mobile Homebrew artwork picker opens from the keyboard and preserves the preview on a bad replacement', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await avoidThirdPartyRequests(page);
  await page.addInitScript(token => localStorage.setItem('dm_token', token), syntheticDisplayToken);
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    const data = path === '/api/auth/me' ? { username: 'responsive-display-user' }
      : path === '/api/homebrew' ? { homebrew: {} } : {};
    return route.fulfill({ json: data });
  });
  await page.goto('/homebrew');
  const upload = page.getByRole('button', { name: 'Upload artwork' });
  await upload.focus();
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser', { timeout: 5000 }), upload.press('Enter'),
  ]);
  const png = await page.evaluate(() => document.createElement('canvas').toDataURL('image/png').split(',')[1]);
  await chooser.setFiles({ name: 'fixture.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  const preview = page.getByRole('img', { name: 'Selected upload' });
  await expect(preview).toBeVisible();
  await expect(preview).toHaveJSProperty('naturalWidth', 300);
  const original = await preview.getAttribute('src');
  const [replacement] = await Promise.all([page.waitForEvent('filechooser'), upload.click()]);
  await replacement.setFiles({ name: 'invalid.png', mimeType: 'image/png', buffer: Buffer.from('invalid') });
  await expect(page.getByRole('alert').filter({ hasText: /image/i })).toBeVisible();
  await expect(preview).toHaveAttribute('src', original!);
  await page.getByRole('button', { name: 'Clear selected image' }).click();
  await expect(preview).toHaveCount(0);
  await assertFitsViewport(page, 320);
});

for (const size of [{ width: 320, height: 720 }, { width: 1024, height: 768 }]) {
  test(`GM environment keeps conditions and backdrop usable at ${size.width}px`, async ({ page }) => {
    await page.setViewportSize(size);
    await avoidThirdPartyRequests(page);
    await page.goto('/gm-screen/preview-campaign?demo=1');
    await expect(page.getByTestId('live-session-grid')).toBeVisible();
    const menu = page.getByTestId('live-tool-menu');
    if (await menu.isVisible()) await menu.click();
    await page.locator('[data-testid="live-tool-filter"]:visible').fill('environment');
    await page.getByRole('button', { name: 'Environment', exact: true }).click();
    const form = page.getByRole('form', { name: 'Campaign environment' });
    await expect(form).toBeVisible();
    const rain = form.getByRole('radio', { name: 'Rain' });
    await rain.focus();
    await rain.press('Space');
    await expect(rain).toBeChecked();
    await rain.press('ArrowRight');
    await expect(form.getByRole('radio', { name: 'Storm' })).toBeChecked();
    await form.getByLabel('Player-visible notes').fill('Mist over the harbour.');
    await expect(form.getByRole('button', { name: 'Save environment' })).toBeDisabled();
    const fields = await form.locator('.rqk-environment__fields').boundingBox();
    const backdrop = await form.getByRole('complementary', { name: 'Scene backdrop' }).boundingBox();
    expect(fields).toBeTruthy();
    expect(backdrop).toBeTruthy();
    if (size.width === 320) {
      expect(backdrop!.y).toBeGreaterThanOrEqual(fields!.y + fields!.height - 1);
    } else {
      expect(backdrop!.x).toBeGreaterThanOrEqual(fields!.x + fields!.width - 1);
    }
    await assertFitsViewport(page, size.width);
  });
}

for (const size of [{ width: 390, height: 844 }, { width: 1024, height: 768 }]) {
  test(`combat lookup returns to the same fight without overlaps at ${size.width}px`, async ({ page }) => {
    await page.setViewportSize(size);
    await avoidThirdPartyRequests(page);
    await page.addInitScript(token => {
      localStorage.setItem('dm_token', token);
      localStorage.setItem('gm.activeCombat.practice', JSON.stringify({
        version: 3, ownerId: 'responsive-display-user', campaignId: 'practice',
        scenarioId: 'e1', scenarioName: 'River crossing', source: 'live-play', savedAt: Date.now(),
        combatants: [
          { id: 'a', name: 'Scout', type: 'player', hp: 15, maxHp: 22, ac: 15, initiative: 18 },
          { id: 'b', name: 'Goblin', type: 'enemy', hp: 3, maxHp: 7, ac: 15, initiative: 12 },
        ],
        currentTurn: 1, round: 4, selectedMapId: '', mapTokens: [], collectedLoot: [],
      }));
    }, syntheticDisplayToken);
    await page.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname;
      const data = path.endsWith('/auth/me') ? { username: 'responsive-display-user' }
        : path.endsWith('/npcs') ? [{ id: 'npc', name: 'Harbour keeper', notes: 'Private clue' }]
          : path.endsWith('/handouts') ? [{ id: 'note', title: 'Harbour chart', content: 'Test chart' }] : [];
      return route.fulfill({ json: data });
    });
    await page.goto('/combat/practice');
    await expect(page.locator('.combat-now')).toContainText('Goblin');
    await expect(page.getByTestId('dice-roller-toggle')).toBeVisible();
    const layout = await page.evaluate(() => {
      const box = (key: string) => document.querySelector(key)!.getBoundingClientRect();
      const map = box('.combat-map-view'), tracker = box('.combat-tracker');
      const dice = box('[data-testid="dice-roller-toggle"]'), turn = box('.combat-bottom-bar > span');
      const next = box('.combat-bottom-bar button'), feedback = box('[data-testid="global-feedback-btn"]');
      return {
        clearMap: map.bottom <= tracker.top || map.right <= tracker.left,
        aligned: Math.abs(map.top - box('.combat-view-tabs').bottom) < 16,
        clearBar: dice.right <= turn.left && (!feedback.width || next.right <= feedback.left),
      };
    });
    expect(layout).toEqual({ clearMap: true, aligned: true, clearBar: true });
    const toolbar = page.getByRole('group', { name: 'Map zoom' });
    await toolbar.getByRole('button', { name: '+', exact: true }).click();
    const find = page.getByRole('button', { name: 'Find NPCs and handouts' });
    await find.click();
    const modal = page.getByRole('dialog');
    await modal.getByRole('searchbox').fill('harb');
    await modal.getByText('Harbour keeper').click();
    await expect(modal.getByText('Private clue')).toBeVisible();
    await expect(modal).toBeInViewport({ ratio: 0.99 });
    await modal.getByRole('button', { name: 'Back to results' }).click();
    await modal.getByText('Harbour chart').click();
    await expect(modal.getByText('Test chart')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(find).toBeFocused();
    await expect(toolbar).toContainText('120%');
    await expect(page.locator('.combat-round')).toContainText('4');
    await expect(page.locator('.combat-now')).toContainText('Goblin');
    await assertFitsViewport(page, size.width);
  });
}

test('a combat save conflict leaves End combat and retry reachable on a small phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await avoidThirdPartyRequests(page);
  await page.addInitScript(token => {
    localStorage.setItem('dm_token', token);
    localStorage.setItem('gm.activeCombat.practice', JSON.stringify({
      version: 3, ownerId: 'responsive-display-user', campaignId: 'practice',
      scenarioId: 'e1', scenarioName: 'River crossing', source: 'live-play', savedAt: Date.now(),
      combatants: [
        { id: 'a', character_id: 'scout', name: 'Scout', type: 'player', hp: 15, maxHp: 22, ac: 15, initiative: 18 },
      ],
      currentTurn: 0, round: 4, selectedMapId: '', mapTokens: [], collectedLoot: [],
    }));
  }, syntheticDisplayToken);
  let attempts = 0;
  await page.route('**/api/**', route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === 'PATCH' && path.endsWith('/characters/scout')) {
      attempts++;
      if (attempts === 1) return route.fulfill({ status: 409, json: { detail: 'Character changed' } });
      return route.fulfill({ json: request.postDataJSON() });
    }
    return route.fulfill({ json: path.endsWith('/auth/me') ? { username: 'responsive-display-user' } : [] });
  });
  await page.goto('/combat/practice');
  await expect(page.locator('.combat-now')).toContainText('Scout');
  page.on('dialog', dialog => dialog.accept());
  const end = page.getByRole('button', { name: 'End combat', exact: true });
  await end.click();
  const alert = page.getByRole('alert').filter({ hasText: 'Character changed' });
  await expect(alert).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Keep playing' })).toBeInViewport();
  await assertFitsViewport(page, 320);
  await end.click({ trial: true, timeout: 2000 });
  expect(attempts).toBe(1);
  expect(await page.evaluate(() => localStorage.getItem('gm.activeCombat.practice'))).toBeTruthy();

  await page.getByRole('button', { name: 'Retry ending combat' }).click();
  await expect(page).toHaveURL(/\/gm-screen\/practice/);
  expect(attempts).toBe(2);
  expect(await page.evaluate(() => localStorage.getItem('gm.activeCombat.practice'))).toBeNull();
});
