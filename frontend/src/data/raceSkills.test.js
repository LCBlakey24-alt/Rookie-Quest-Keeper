import { RACES } from './characterRules5e';
import { fixedRaceAsiAbilities, raceGrantedSkills, raceSkillChoiceCount } from './raceSkills';

test('2014 races grant the skills their traits name', () => {
  expect(raceGrantedSkills(RACES.Elf, '', '2014')).toEqual(['Perception']);
  expect(raceGrantedSkills(RACES['Half-Orc'], '', '2014')).toEqual(['Intimidation']);
  expect(raceGrantedSkills(RACES.Human, '', '2014')).toEqual([]);
  expect(raceGrantedSkills(RACES.Elf, '', '2024')).toEqual([]);
});

test('Half-Elf picks two skills and its floating bonus skips Charisma', () => {
  expect(raceSkillChoiceCount(RACES['Half-Elf'], '', '2014')).toBe(2);
  expect(raceSkillChoiceCount(RACES.Elf, '', '2014')).toBe(0);
  expect(fixedRaceAsiAbilities(RACES['Half-Elf'])).toEqual(['charisma']);
});
