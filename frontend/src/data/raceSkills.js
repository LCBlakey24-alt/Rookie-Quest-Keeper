/**
 * Skills a 2014 race gives, read from its traits:
 * - "Keen Senses (Perception proficiency)" grants Perception (Elf);
 * - "Menacing (Intimidation proficiency)" grants Intimidation (Half-Orc);
 * - "Skill Versatility (2 skill proficiencies)" lets the player pick two
 *   skills (Half-Elf).
 *
 * The 2024 species work differently (several are choices), so these apply
 * to 2014 characters only.
 */
export const ALL_SKILLS = [
  'Acrobatics', 'Animal Handling', 'Arcana', 'Athletics', 'Deception', 'History',
  'Insight', 'Intimidation', 'Investigation', 'Medicine', 'Nature', 'Perception',
  'Performance', 'Persuasion', 'Religion', 'Sleight of Hand', 'Stealth', 'Survival',
];

function raceTraits(raceData = {}, subrace = '') {
  return [...(raceData?.traits || []), ...(raceData?.subraces?.[subrace]?.traits || [])].map((trait) => String(trait?.name || trait || ''));
}

export function raceGrantedSkills(raceData = {}, subrace = '', edition = '2014') {
  if (String(edition) === '2024') return [];
  const skills = new Set();
  raceTraits(raceData, subrace).forEach((trait) => {
    const match = trait.match(/\(([A-Za-z ]+) proficiency\)/i);
    const skill = match && ALL_SKILLS.find((name) => name.toLowerCase() === match[1].trim().toLowerCase());
    if (skill) skills.add(skill);
  });
  return [...skills];
}

export function raceSkillChoiceCount(raceData = {}, subrace = '', edition = '2014') {
  if (String(edition) === '2024') return 0;
  return raceTraits(raceData, subrace).reduce((total, trait) => {
    const match = trait.match(/\((\d+) skill proficienc(?:y|ies)\)/i);
    return total + (match ? Number(match[1]) : 0);
  }, 0);
}

/**
 * Abilities a 2014 race already raises by a fixed amount. The Half-Elf's two
 * floating +1s go to "two other ability scores", so these are not offered.
 */
export function fixedRaceAsiAbilities(raceData = {}, subrace = '') {
  const fixed = new Set();
  [raceData?.asi2014 || {}, raceData?.subraces?.[subrace]?.asi2014 || {}].forEach((asi) => {
    Object.entries(asi).forEach(([ability, value]) => {
      if (ability !== 'choice' && ability !== 'all' && Number(value) > 0) fixed.add(ability);
    });
  });
  return [...fixed];
}
