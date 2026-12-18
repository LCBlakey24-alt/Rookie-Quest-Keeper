import { speciesSpeed } from './speciesSpeed';

test('2024 Dwarves, Halflings and Gnomes walk 30 ft; 2014 keeps 25 ft', () => {
  for (const name of ['Dwarf', 'Halfling', 'Gnome']) {
    expect(speciesSpeed(name, { speed: 25 }, '', '2024')).toBe(30);
    expect(speciesSpeed(name, { speed: 25 }, '', '2014')).toBe(25);
  }
});

test('subrace and other species speeds are kept', () => {
  expect(speciesSpeed('Elf', { speed: 30, subraces: { 'Wood Elf': { speed: 35 } } }, 'Wood Elf', '2024')).toBe(35);
  expect(speciesSpeed('Homebrew Snail', { speed: 20 }, '', '2024')).toBe(20);
  expect(speciesSpeed('Human', {}, '', '2014')).toBe(30);
});
