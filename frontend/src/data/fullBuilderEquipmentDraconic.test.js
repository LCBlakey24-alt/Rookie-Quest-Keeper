import { armorClassForPayload, buildFullBuilderEquipmentState, isDraconicSorcerer } from './fullBuilderEquipment';

const scores = { dexterity: 14, charisma: 16, wisdom: 10, constitution: 12 };

test('Draconic Bloodline sorcerers without armour use 13 + DEX (2014)', () => {
  expect(isDraconicSorcerer('Sorcerer', 'Draconic Bloodline')).toBe(true);
  const state = buildFullBuilderEquipmentState({ className: 'Sorcerer', abilities: scores, subclass: 'Draconic Bloodline', edition: '2014' });
  expect(state.armorClass).toBe(15);
});

test('2024 Draconic Sorcery uses 10 + DEX + CHA; other sorcerers stay 10 + DEX', () => {
  expect(buildFullBuilderEquipmentState({ className: 'Sorcerer', abilities: scores, subclass: 'Draconic Sorcery', edition: '2024' }).armorClass).toBe(15);
  expect(buildFullBuilderEquipmentState({ className: 'Sorcerer', abilities: scores, subclass: 'Wild Magic' }).armorClass).toBe(12);
});

test('AC is worked out again from final scores and the equipped gear', () => {
  const base = { character_class: 'Fighter', dexterity: 16, equipped: { armor: { name: 'Leather Armor' }, shield: { name: 'Shield' } }, class_features: [] };
  expect(armorClassForPayload(base)).toBe(11 + 3 + 2);
  expect(armorClassForPayload({ ...base, dexterity: 18 })).toBe(11 + 4 + 2);
  expect(armorClassForPayload({ ...base, class_features: [{ name: 'Fighting Style: Defense' }] })).toBe(17);
  expect(armorClassForPayload({ character_class: 'Monk', dexterity: 16, wisdom: 16, equipped: {} })).toBe(16);
  expect(armorClassForPayload({ character_class: 'Sorcerer', subclass: 'Draconic Bloodline', dexterity: 14, equipped: {} })).toBe(15);
});
