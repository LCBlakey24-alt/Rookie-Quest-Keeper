import fs from 'fs';
import path from 'path';

// Jest stubs CSS, so this reads the stylesheet: the group list sets
// display: grid, which beats the browser's own [hidden] rule unless the
// stylesheet hides collapsed groups itself on every layout.
test('collapsed tool groups are hidden on every layout, not only tablet', () => {
  const css = fs.readFileSync(path.join(__dirname, 'LiveToolRail.css'), 'utf8');
  expect(css).toMatch(/^\.rqk-tool-rail__group-items\[hidden\]\s*\{\s*display:\s*none;\s*\}/m);
});
