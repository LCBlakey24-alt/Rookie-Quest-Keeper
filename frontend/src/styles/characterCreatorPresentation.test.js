import fs from 'fs';
import path from 'path';

function read(relativePath) {
  return fs.readFileSync(path.join(__dirname, relativePath), 'utf8');
}

function exists(relativePath) {
  return fs.existsSync(path.join(__dirname, relativePath));
}

describe('Character Creator presentation ownership', () => {
  test('live creator uses the shared navy, cream, gold and blue presentation', () => {
    const base = read('../components/FullCharacterCreatorV2.css');
    const flow = read('../components/FullCharacterCreatorFlow.css');
    const css = `${base}\n${flow}`;

    expect(css).toContain('var(--rq-bg');
    expect(css).toContain('var(--guild-c1)');
    expect(css).toContain('#3C92E0');
    expect(css).toContain('#ffffff');
    expect(css).not.toMatch(/#FF2DAA|rgba\(255\s*,\s*45\s*,\s*170/i);
    expect(css).not.toMatch(/rqk-creator-sunset|rq-sunset-gradient|rq-sunset-cream/i);
    expect(css).not.toMatch(/linear-gradient|radial-gradient|conic-gradient/i);
    expect(css).not.toMatch(/#7357ff|#d84df1|#ff4f81|#ff9542/i);
    expect(css).not.toMatch(/Cinzel/i);
  });

  test('creator uses explicit Guild Ledger accent and journey state language', () => {
    const base = read('../components/FullCharacterCreatorV2.css');
    const flow = read('../components/FullCharacterCreatorFlow.css');
    const mobile = read('../layouts/mobile/characterCreator.css');
    const component = read('../components/FullCharacterCreatorV2.js');
    const css = `${base}\n${flow}\n${mobile}`;

    expect(base).toContain('--rqk-creator-accent: var(--rq-primary, var(--guild-c1))');
    expect(css).not.toContain('--rqk-creator-pink');
    expect(css).not.toMatch(/255\s*,\s*45\s*,\s*170|#FF2DAA/i);
    expect(component).toContain('Draft saves automatically on this device.');
    // The hub wheel replaced the step strip: a part with sensible defaults is
    // not "done" until opened, and editing starts with every part done.
    expect(component).toContain("state: !complete ? 'todo' : editMode || visitedSteps.has(item.id) ? 'done' : 'default',");
    expect(component).toContain("hubItems.every((item) => item.state === 'done') && report.priority.length === 0");
  });

  test('interactive creator choices expose and visibly reinforce selected state', () => {
    const component = read('../components/FullCharacterCreatorV2.js');
    const presentation = read('../components/full-character-creator/CreatorPresentation.js');
    const base = read('../components/FullCharacterCreatorV2.css');

    expect(presentation).toContain("aria-pressed={Boolean(active)}");
    expect(component).toContain("aria-pressed={equipmentMode === 'equipment'}");
    expect(component).toContain("aria-pressed={equipmentMode === 'gold'}");
    expect(presentation).toContain("interactive ? 'is-interactive' : 'is-reference'");
    expect(base).toContain(".full-creator-choice-block.is-interactive h3::after");
    expect(base).toContain("button[aria-pressed='true']");
    expect(base).toContain(".full-creator-choice-check");
    expect(base).toContain("content: 'Selected'");
    expect(base).not.toContain(".full-creator-choice-block h3::after {\n  content: ' · select an option'");
  });

  test('creator option cards have readable selected-state styling', () => {
    const component = read('../components/FullCharacterCreatorV2.js');
    const base = read('../components/FullCharacterCreatorV2.css');

    expect(component).toContain('full-creator-option-grid');
    expect(component).toContain('active={draft.race === name}');
    expect(component).toContain('active={draft.characterClass === name}');
    expect(component).toContain('active={draft.background === name}');
    expect(base).toContain('.full-creator-option-card');
    expect(base).toContain(".full-creator-option-card[aria-pressed='true']");
    expect(base).toContain('.full-creator-option-card-summary');
  });

  test('creator base imports explicit tablet and mobile layout lanes', () => {
    const base = read('../components/FullCharacterCreatorV2.css');
    expect(base).toContain("@import '../layouts/tablet/characterCreator.css';");
    expect(base).toContain("@import '../layouts/mobile/characterCreator.css';");
  });

  test.each([
    ['../layouts/tablet/characterCreator.css', 'tablet'],
    ['../layouts/mobile/characterCreator.css', 'mobile'],
  ])('%s is scoped to the %s device lane', (relativePath, device) => {
    expect(read(relativePath)).toContain(`[data-rq-device='${device}']`);
  });

  test('retired mixed creator presentation files are deleted and not globally imported', () => {
    const stack = read('featurePresentationStack.css');
    expect(exists('mobileAppBoxGrid.css')).toBe(false);
    expect(exists('fullCreatorReadiness.css')).toBe(false);
    expect(stack).not.toMatch(/mobileAppBoxGrid\.css|fullCreatorReadiness\.css/);
  });

  test('readiness styling belongs to the creator base', () => {
    const base = read('../components/FullCharacterCreatorV2.css');
    expect(base).toContain('.full-creator-readiness-panel');
    expect(base).toContain('.full-creator-readiness-list.priority');
  });

  test('base fixed Level 1 control is hidden because the bridge owns starting level', () => {
    const flow = read('../components/FullCharacterCreatorFlow.css');
    expect(flow).toContain("label:has(> select:disabled)");
    expect(flow).toContain('display: none');
  });
});
