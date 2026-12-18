import React, { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import PageHelpTour from './PageHelpTour';
import { CHARACTER_SHEET_TOUR, LIVE_PLAY_TOUR, getPageHelpTour, PAGE_HELP_TOURS } from './pageHelpTours';

function sizeEverything() {
  // jsdom has no layout; give every element a box so targets count as visible.
  return jest.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    top: 100, left: 20, right: 220, bottom: 140, width: 200, height: 40, x: 20, y: 100, toJSON() {},
  });
}

function Harness({ steps }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="present-target">Target</div>
      <button type="button" onClick={() => setOpen(true)}>Help</button>
      <PageHelpTour open={open} title="Test page" steps={steps} onClose={() => setOpen(false)} />
    </>
  );
}

const steps = [
  { title: 'First', body: 'Points at something real.', target: '.present-target' },
  { title: 'Missing', body: 'Its target is not on the page.', target: '.not-here' },
  { title: 'Page note', body: 'No target, so it shows centred.' },
];

describe('PageHelpTour', () => {
  let spy;
  beforeEach(() => { spy = sizeEverything(); Element.prototype.scrollIntoView = jest.fn(); });
  afterEach(() => spy.mockRestore());

  test('stays closed until Help is pressed', () => {
    render(<Harness steps={steps} />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Help' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('First');
  });

  test('skips steps whose target is not on screen, then closes on Done', () => {
    render(<Harness steps={steps} />);
    fireEvent.click(screen.getByRole('button', { name: 'Help' }));
    expect(screen.getByText('Test page · 1 of 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Page note');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('Escape closes the guide', () => {
    render(<Harness steps={steps} />);
    fireEvent.click(screen.getByRole('button', { name: 'Help' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('page help tours', () => {
  test('main pages have their own short guide', () => {
    expect(getPageHelpTour('/home').id).toBe('home');
    expect(getPageHelpTour('/characters').id).toBe('characters');
    expect(getPageHelpTour('/characters/new').id).toBe('character-new');
    expect(getPageHelpTour('/characters/abc/edit').id).toBe('character-edit');
    expect(getPageHelpTour('/campaigns/').id).toBe('campaigns');
    expect(getPageHelpTour('/campaign/c1').id).toBe('gm-campaign');
    expect(getPageHelpTour('/homebrew').id).toBe('homebrew');
    expect(getPageHelpTour('/somewhere-else').id).toBe('page');
  });

  test('every step is short enough to read at a glance', () => {
    [...PAGE_HELP_TOURS, CHARACTER_SHEET_TOUR, LIVE_PLAY_TOUR].forEach((tour) => {
      expect(tour.steps.length).toBeGreaterThan(0);
      tour.steps.forEach((step) => expect(step.body.length).toBeLessThanOrEqual(160));
    });
  });
});
