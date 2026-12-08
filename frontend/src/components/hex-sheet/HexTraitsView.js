import React, { useMemo, useState } from 'react';

import GuildChoiceWheel from '@/components/guild-motif/GuildChoiceWheel';
import { deriveCharacterSnapshot } from '@/data/deriveCharacterSnapshot';
import { mergeFeatures } from '@/components/clean-sheet/CleanSheetFeaturesTab';
import { traitSections } from './traitsModel';

const EMPTY = {
  class: 'No class features saved yet.',
  race: 'No traits saved yet.',
  feats: 'No feats yet. Feats you take when levelling up appear here.',
  background: 'No background saved yet.',
};

/**
 * Traits & Feats on the hexagon sheet: turn the wheel to Class, Race (or
 * Species), Feats or Background, and the traits from it are listed below:
 * a few key facts, then each trait by name. Tap a trait to read it.
 * "All details" opens the full class page (resources, homebrew, checks).
 * The search box looks through every section at once by name, tag and text;
 * it only narrows what is shown and never changes the character.
 */
export default function HexTraitsView({ character, classFeatureSummary = [], rulesEdition = '2014', onMore, moreOpen = false }) {
  const snapshot = useMemo(() => deriveCharacterSnapshot(character), [character]);
  const classFeatures = useMemo(() => mergeFeatures(snapshot.features, classFeatureSummary), [snapshot.features, classFeatureSummary]);
  const sections = useMemo(
    () => traitSections(character, { classFeatures, snapshotRace: snapshot.race || {}, rulesEdition }),
    [character, classFeatures, snapshot.race, rulesEdition],
  );
  const [sectionId, setSectionId] = useState('class');
  const [open, setOpen] = useState(null);
  const [query, setQuery] = useState('');
  const current = sections.find((section) => section.id === sectionId) || sections[0];
  const needle = query.trim().toLowerCase();
  const searching = needle.length > 0;
  const shown = useMemo(() => {
    if (!searching) return current.items.map((item) => ({ item, sectionId: current.id }));
    return sections.flatMap((section) => section.items
      .filter((item) => [item.name, item.tag, item.description].some((text) => String(text || '').toLowerCase().includes(needle)))
      .map((item) => ({ item: { ...item, tag: [section.label, item.tag].filter(Boolean).join(' · ') }, sectionId: section.id })));
  }, [searching, needle, sections, current]);

  return (
    <section className="hex-traits" aria-label="Traits and feats" data-testid="hex-traits">
      <div className="hex-sheet__wheel-anchor" data-testid="hex-wheel-anchor">
        <GuildChoiceWheel
          label="Traits"
          caption="TRAITS"
          options={sections.map((section) => ({ id: section.id, label: section.label }))}
          value={current.id}
          onChange={(id) => { setSectionId(id); setOpen(null); }}
          centreNote={`${current.items.length} ${current.items.length === 1 ? 'trait' : 'traits'}`}
        />
      </div>
      <div className="hex-traits__list" data-testid="hex-traits-list">
        <input
          type="search"
          className="hex-traits__search"
          value={query}
          onChange={(event) => { setQuery(event.target.value); setOpen(null); }}
          placeholder="Search all traits and feats"
          aria-label="Search all traits and feats"
          data-testid="hex-traits-search"
        />
        <p className="hex-traits__count" role="status" data-testid="hex-traits-count">
          {searching && (shown.length ? `${shown.length} ${shown.length === 1 ? 'match' : 'matches'}` : `No traits match “${query.trim()}”.`)}
        </p>
        {!searching && current.facts.length > 0 && (
          <dl className="hex-traits__facts" data-testid="hex-traits-facts">
            {current.facts.map((fact) => (
              <div key={fact.label}><dt>{fact.label}</dt><dd>{fact.value}</dd></div>
            ))}
          </dl>
        )}
        {shown.length ? shown.map(({ item, sectionId: itemSection }, index) => {
          const key = `${itemSection}-${item.name}-${index}`;
          const isOpen = open === key;
          return (
            <article key={key} className={`hex-trait${isOpen ? ' is-open' : ''}`} data-testid={`hex-trait-${item.name}`}>
              <button type="button" className="hex-trait__name" onClick={() => setOpen(isOpen ? null : key)} aria-expanded={isOpen} disabled={!item.description}>
                <strong>{item.name}</strong>
                {item.tag && <small>{item.tag}</small>}
              </button>
              {isOpen && item.description && <p>{item.description}</p>}
            </article>
          );
        }) : !searching && <p className="hex-traits__empty">{EMPTY[current.id]}</p>}
        {onMore && (
          <button type="button" className="hex-sheet__text-button hex-traits__more" onClick={onMore} aria-expanded={moreOpen} data-testid="hex-traits-more">
            <span className="hex-glass" aria-hidden="true" />
            {moreOpen ? 'Hide all details' : 'All details: resources, homebrew and checks'}
          </button>
        )}
      </div>
    </section>
  );
}
