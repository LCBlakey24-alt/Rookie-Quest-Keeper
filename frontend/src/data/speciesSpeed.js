/**
 * Walking speed for a race (2014) or species (2024).
 *
 * The 2024 rules give Dwarves, Halflings and Gnomes 30 ft (they had 25 ft in
 * 2014). Other species keep their own or their subrace's speed, so a Wood
 * Elf stays at 35 ft and homebrew species keep what their author set.
 */
const SPEED_30_IN_2024 = new Set(['dwarf', 'halfling', 'gnome']);

export function speciesSpeed(raceName = '', raceData = {}, subrace = '', edition = '2014') {
  const base = Number(raceData?.subraces?.[subrace]?.speed || raceData?.speed || 30);
  if (String(edition) === '2024' && SPEED_30_IN_2024.has(String(raceName).trim().toLowerCase())) return Math.max(30, base);
  return base;
}
