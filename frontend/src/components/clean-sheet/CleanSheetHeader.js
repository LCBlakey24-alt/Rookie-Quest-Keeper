import React, { useState } from 'react';
import { Edit3, FileDown, Moon, Settings, Sun, TrendingUp } from 'lucide-react';
import { toast } from 'sonner';
import { restBlockReason } from '@/data/characterRestRules';
import './CleanSheetHeaderCompact.css';
import './CleanSheetFinalHammer.css';

const SMALL_WORDS = new Set(['of', 'the', 'and', 'or', 'a', 'an', 'to', 'in']);
const ACRONYMS = new Set(['ac', 'dc', 'hp', 'str', 'dex', 'con', 'int', 'wis', 'cha']);

function titleCaseSlug(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (/^lv\s*\d+/i.test(raw)) return raw.replace(/^lv/i, 'Lv');

  const wrapped = raw.match(/^\((.*)\)$/);
  const text = wrapped ? wrapped[1] : raw;
  const formatted = text
    .replace(/[‐‑‒–—―]+/g, ' ')
    .replace(/[_-]+/g, ' ')
    .replace(/\bdash\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .map((word, index) => {
      const lower = word.toLowerCase();
      if (ACRONYMS.has(lower)) return lower.toUpperCase();
      if (index > 0 && SMALL_WORDS.has(lower)) return lower;
      // Capitalise the first letter, not the first character: "(lightfoot)" -> "(Lightfoot)".
      return lower.replace(/[a-z]/, (letter) => letter.toUpperCase());
    })
    .join(' ');

  return wrapped ? `(${formatted})` : formatted;
}

function formatSubtitleParts(parts) {
  return parts.map((part) => titleCaseSlug(part)).filter(Boolean);
}

export function compactSubtitleParts(character, fallbackSubtitle) {
  const suppliedParts = String(fallbackSubtitle || '')
    .split('•')
    .map((part) => part.trim())
    .filter(Boolean)
    .filter((part) => !/^(?:lv|level)\s*\d+/i.test(part))
    .map((part) => (/[/\d]/.test(part) ? part : titleCaseSlug(part)));

  if (suppliedParts.length) return suppliedParts;

  const directParts = [
    character?.race,
    character?.character_class,
    character?.subclass,
  ].filter(Boolean);

  return formatSubtitleParts(directParts);
}

export default function CleanSheetHeader({ character, subtitle, onEdit, onLevelUp, onShortRest, onLongRest, onExportPdf, resting, levelUpReady = false }) {
  const [showOptions, setShowOptions] = useState(false);
  const subtitleParts = compactSubtitleParts(character, subtitle);
  const primaryLine = subtitleParts.slice(0, 2).join(' • ');
  const secondaryLine = subtitleParts[2] || '';
  const levelLabel = `Level ${character?.level || 1}`;

  const confirmRest = (type) => {
    const blocked = restBlockReason(character, type === 'long' ? 'long' : 'short');
    if (blocked) {
      toast.error(blocked);
      return;
    }
    const isLongRest = type === 'long';
    const message = isLongRest
      ? 'Take a Long Rest? This may restore HP, reset temporary HP, restore spell slots/resources, reset death saves, and recover hit dice where the sheet supports it.'
      : 'Take a Short Rest? This may restore short-rest resources and allow hit dice recovery where the sheet supports it.';
    if (!window.confirm(message)) return;
    if (isLongRest) onLongRest?.();
    else onShortRest?.();
  };

  const handleHeroAction = (action) => {
    setShowOptions(false);
    action?.();
  };

  return (
    <>
      <header className="clean-sheet-header clean-sheet-header--simple">
        <div className="clean-sheet-identity">
          <span className="clean-sheet-hero-level-badge">{levelLabel}</span>
          <h1><span className="rqk-cc-hero-name">{character.name}</span></h1>
          <p className="clean-sheet-hero-subtitle" aria-label={[...subtitleParts, levelLabel].join(' • ')}>
            {primaryLine && <span className="clean-sheet-hero-subtitle-line clean-sheet-hero-subtitle-line--primary">{primaryLine}</span>}
            {secondaryLine && <span className="clean-sheet-hero-subtitle-line clean-sheet-hero-subtitle-line--secondary">{secondaryLine}</span>}
          </p>
          <button
            type="button"
            className="clean-sheet-hero-options-toggle"
            aria-label="Character options"
            aria-expanded={showOptions}
            onClick={() => setShowOptions(value => !value)}
          >
            <Settings size={17} />
          </button>
          {showOptions && (
            <div className="clean-sheet-hero-options-menu" role="menu" aria-label="Character options">
              <button type="button" role="menuitem" onClick={() => handleHeroAction(onLevelUp)}>
                <TrendingUp size={16} /> Level Up Character
              </button>
              <button type="button" role="menuitem" onClick={() => handleHeroAction(onEdit)}>
                <Edit3 size={16} /> Edit Character
              </button>
              {onExportPdf && (
                <button type="button" role="menuitem" data-testid="clean-sheet-export-pdf" onClick={() => handleHeroAction(onExportPdf)}>
                  <FileDown size={16} /> Export PDF
                </button>
              )}
              <button type="button" role="menuitem" onClick={() => setShowOptions(false)}>Cancel</button>
            </div>
          )}
        </div>
      </header>
      <div className="clean-sheet-header-actions clean-sheet-header-actions--play" aria-label="Character sheet actions">
        <button className={`clean-sheet-level${levelUpReady ? ' is-ready' : ''}`} onClick={onLevelUp} type="button" data-testid="sheet-level-up">
          <TrendingUp size={18} /> {levelUpReady ? `Level up ready · ${character?.level_up_grant?.to_level}` : 'Level Up'}
        </button>
        <button className="clean-sheet-edit" onClick={onEdit} type="button">
          <Edit3 size={18} /> Edit
        </button>
        <button className="clean-sheet-rest clean-sheet-rest--short" onClick={() => confirmRest('short')} type="button" disabled={resting}>
          <Moon size={17} /> Short Rest
        </button>
        <button className="clean-sheet-rest clean-sheet-rest--long" onClick={() => confirmRest('long')} type="button" disabled={resting}>
          <Sun size={17} /> Long Rest
        </button>
      </div>
    </>
  );
}
