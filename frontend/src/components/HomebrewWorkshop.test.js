import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import apiClient from '@/lib/apiClient';
import { toast } from 'sonner';
import HomebrewWorkshop from './HomebrewWorkshop';

jest.mock('@/lib/apiClient', () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
    post: jest.fn(),
    delete: jest.fn(),
  },
}));

jest.mock('sonner', () => ({
  toast: {
    success: jest.fn(),
    warning: jest.fn(),
    error: jest.fn(),
  },
}));

jest.mock('@/components/ImageUploadPanel', () => ({
  __esModule: true,
  default: () => <div data-testid="mock-image-upload" />,
}));

function renderWorkshop() {
  return render(
    <MemoryRouter initialEntries={['/homebrew']}>
      <HomebrewWorkshop />
    </MemoryRouter>
  );
}

const savedSubclass = {
  id: 'hb-1',
  name: 'Scarab Pact',
  description: 'A saved subclass that must not disappear when refresh fails.',
  visibility: 'private',
  edition: '2014',
};

describe('HomebrewWorkshop library reliability', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('does not present an initial load failure as an empty library', async () => {
    apiClient.get.mockRejectedValueOnce(new Error('offline'));

    renderWorkshop();

    expect(await screen.findByTestId('hb-library-warning')).toHaveTextContent(
      'Homebrew library could not be loaded. Retry before assuming it is empty.'
    );
    expect(screen.queryByText(/No saved subclass yet\./i)).not.toBeInTheDocument();
  });

  test('preserves last-known-good homebrew when a manual refresh fails', async () => {
    apiClient.get
      .mockResolvedValueOnce({ data: { homebrew: { subclass: [savedSubclass] } } })
      .mockRejectedValueOnce(new Error('offline'));

    renderWorkshop();

    expect(await screen.findByText('Scarab Pact')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('hb-refresh-library'));

    await waitFor(() => {
      expect(screen.getByTestId('hb-library-warning')).toHaveTextContent(
        'Library refresh failed. Showing your last loaded homebrew.'
      );
    });

    expect(screen.getByText('Scarab Pact')).toBeInTheDocument();
    expect(screen.queryByText(/No saved subclass yet\./i)).not.toBeInTheDocument();
    expect(toast.error).toHaveBeenCalledWith('Could not refresh your Homebrew library.');
  });

  test('treats malformed successful responses as failures instead of believable emptiness', async () => {
    apiClient.get.mockResolvedValueOnce({ data: { homebrew: null } });

    renderWorkshop();

    expect(await screen.findByTestId('hb-library-warning')).toHaveTextContent(
      'Homebrew library could not be loaded. Retry before assuming it is empty.'
    );
    expect(screen.queryByText(/No saved subclass yet\./i)).not.toBeInTheDocument();
  });
});

describe('HomebrewWorkshop editing', () => {
  const saved2024 = { ...savedSubclass, edition: '2024', parent_class: 'Warlock', features: [{ level: 3, name: 'Shell', description: 'A hard shell.' }] };

  beforeEach(() => {
    jest.clearAllMocks();
    apiClient.get.mockImplementation((url) => Promise.resolve(
      url === '/homebrew' ? { data: { homebrew: { subclass: [saved2024] } } } : { data: [] }
    ));
  });

  test('the missing badge and field labels follow the draft as you type', async () => {
    renderWorkshop();

    expect(await screen.findByText('3 missing')).toBeInTheDocument();
    fireEvent.change(screen.getByText('Name · missing').closest('label').querySelector('input'), { target: { value: 'Oath of Tides' } });

    expect(screen.getByText('2 missing')).toBeInTheDocument();
    expect(screen.queryByText('Name · missing')).not.toBeInTheDocument();
  });

  test('editing restores the entry edition, and filling gaps still updates that entry', async () => {
    apiClient.post.mockImplementation((url) => Promise.resolve(
      url === '/homebrew/complete-draft'
        ? { data: { content_type: 'subclass', draft: { ...saved2024, description: 'Filled by Rook.' }, missing_fields: [] } }
        : { data: {} }
    ));
    renderWorkshop();

    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(screen.getByTestId('hb-edition')).toHaveValue('2024');

    fireEvent.click(screen.getByTestId('hb-complete-draft-btn'));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Rook filled the draft gaps.'));
    expect(screen.getByTestId('hb-save-btn')).toHaveTextContent('Update');

    fireEvent.click(screen.getByTestId('hb-save-btn'));
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/homebrew/save', expect.objectContaining({ homebrew_id: 'hb-1', edition: '2024' })));
  });

  test('importing while editing saves a new private entry rather than overwriting the original', async () => {
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
    apiClient.post.mockImplementation(url => Promise.resolve(url === '/homebrew/parse-template-v2'
      ? { data: { content_type: 'subclass', draft: { name: 'Oath of Tides', parent_class: 'Paladin', features: [{ level: 3, name: 'Tide', description: 'Test.' }] } } }
      : { data: {} }));
    renderWorkshop();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /rights|permission|own/i }));
    fireEvent.change(screen.getByTestId('hb-paste-text'), { target: { value: 'template text' } });
    fireEvent.click(screen.getByTestId('hb-parse-text-btn'));
    await waitFor(() => expect(screen.getByTestId('hb-save-btn')).toHaveTextContent('Save to Library'));
    fireEvent.click(screen.getByTestId('hb-save-btn'));
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/homebrew/save', expect.objectContaining({
      homebrew_id: undefined, visibility: 'private', data: expect.objectContaining({ name: 'Oath of Tides' }),
    })));
    confirm.mockRestore();
  });

  test('cancelled import keeps the current draft and makes no parse request', async () => {
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
    renderWorkshop();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /rights|permission|own/i }));
    fireEvent.change(screen.getByTestId('hb-paste-text'), { target: { value: 'other notes' } });
    fireEvent.click(screen.getByTestId('hb-parse-text-btn'));
    expect(apiClient.post).not.toHaveBeenCalled();
    expect(screen.getByTestId('hb-save-btn')).toHaveTextContent('Update');
    confirm.mockRestore();
  });
});

describe('HomebrewWorkshop template upload', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    apiClient.get.mockImplementation((url) => Promise.resolve(url === '/homebrew' ? { data: { homebrew: {} } } : { data: [] }));
  });

  test('a pasted template is read without Rook', async () => {
    apiClient.post.mockImplementation((url) => (url === '/homebrew/parse-template-v2'
      ? Promise.resolve({ data: { content_type: 'subclass', draft: { name: 'Oath of Tides', parent_class: 'Paladin', features: [{ level: 3, name: 'Undertow', description: 'Pull.' }] }, parsed_by: 'template' } })
      : Promise.reject(new Error(`unexpected ${url}`))));
    renderWorkshop();

    fireEvent.click(await screen.findByRole('checkbox', { name: /rights|permission|own/i }));
    fireEvent.change(screen.getByTestId('hb-paste-text'), { target: { value: '## Name\nOath of Tides' } });
    fireEvent.click(screen.getByTestId('hb-parse-text-btn'));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Read your template.'));
    expect(apiClient.post).toHaveBeenCalledTimes(1);
    expect(apiClient.post.mock.calls[0][0]).toBe('/homebrew/parse-template-v2');
  });

  test('notes that are not a template still go to Rook', async () => {
    apiClient.post.mockImplementation((url) => (url === '/homebrew/parse-template-v2'
      ? Promise.reject(Object.assign(new Error('422'), { response: { status: 422, data: { detail: 'not_a_template' } } }))
      : Promise.resolve({ data: { content_type: 'subclass', draft: { name: 'Oath of Tides' } } })));
    renderWorkshop();

    fireEvent.click(await screen.findByRole('checkbox', { name: /rights|permission|own/i }));
    fireEvent.change(screen.getByTestId('hb-paste-text'), { target: { value: 'a paladin who loves the sea' } });
    fireEvent.click(screen.getByTestId('hb-parse-text-btn'));

    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/homebrew/parse-text', expect.objectContaining({ text: 'a paladin who loves the sea' })));
  });

  test('a template bundle previews entries and only creates a draft when selected', async () => {
    apiClient.post.mockResolvedValue({ data: { entries: [
      { content_type: 'subclass', draft: { name: 'Tide Knight' } },
      { content_type: 'magic_item', draft: { name: 'Tide Blade' } },
    ] } });
    renderWorkshop();
    fireEvent.click(await screen.findByRole('checkbox', { name: /rights|permission|own/i }));
    fireEvent.change(screen.getByTestId('hb-paste-text'), { target: { value: 'two synthetic templates' } });
    fireEvent.click(screen.getByTestId('hb-parse-text-btn'));
    expect(await screen.findByTestId('hb-import-entries')).toHaveTextContent('Tide Knight');
    expect(screen.getByTestId('hb-import-entries')).toHaveTextContent('Tide Blade');
    expect(apiClient.post).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /Review .*Tide Blade/i }));
    expect(screen.getByTestId('hb-save-btn')).toHaveTextContent('Save to Library');
    expect(screen.getByTestId('hb-import-entries')).toHaveTextContent('Tide Knight');
    expect(apiClient.post).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('hb-save-btn'));
    await waitFor(() => expect(screen.getByRole('button', { name: /Saved .*Tide Blade/i })).toBeDisabled());
    expect(screen.getByRole('button', { name: /Review .*Tide Knight/i })).toBeEnabled();
  });

  test('an invalid bundle error is shown without sending its content to Rook', async () => {
    apiClient.post.mockRejectedValue({ response: { status: 422, data: { detail: 'Template 2 needs a name before it can be reviewed.' } } });
    renderWorkshop();
    fireEvent.click(await screen.findByRole('checkbox', { name: /rights|permission|own/i }));
    fireEvent.change(screen.getByTestId('hb-paste-text'), { target: { value: 'invalid templates' } });
    fireEvent.click(screen.getByTestId('hb-parse-text-btn'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Template 2')));
    expect(apiClient.post).toHaveBeenCalledTimes(1);
  });
});

describe('HomebrewWorkshop send to campaign', () => {
  test('a saved monster can be copied into one of the GM campaigns', async () => {
    jest.clearAllMocks();
    const troll = { id: 'm-1', name: 'Ash Troll', challenge_rating: '5', hit_points: '84', armor_class: '15', actions: [{ name: 'Claw', description: '2d6+4 slashing.' }] };
    apiClient.get.mockImplementation((url) => Promise.resolve(
      url === '/homebrew' ? { data: { homebrew: { monster: [troll] } } }
        : url === '/campaigns' ? { data: [{ id: 'c1', name: 'Tia-Karta' }] }
          : { data: [] }
    ));
    apiClient.post.mockResolvedValue({ data: {} });
    renderWorkshop();

    fireEvent.click(await screen.findByTestId('hb-type-monster'));
    fireEvent.click(await screen.findByTestId('hb-send-m-1'));
    await waitFor(() => expect(screen.getByTestId('hb-send-campaign-m-1')).toHaveValue('c1'));
    fireEvent.click(screen.getByTestId('hb-send-confirm-m-1'));

    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/campaigns/c1/custom-creatures', expect.objectContaining({ name: 'Ash Troll', hp: 84, ac: 15, cr: '5' })));
    expect(toast.success).toHaveBeenCalledWith('Copied "Ash Troll" to Tia-Karta\'s custom creatures.');
  });
});

describe('HomebrewWorkshop start panel', () => {
  const originalMatchMedia = window.matchMedia;
  beforeEach(() => {
    jest.clearAllMocks();
    apiClient.get.mockResolvedValue({ data: [] });
  });
  afterEach(() => { window.matchMedia = originalMatchMedia; });

  test('is open on wider screens', async () => {
    window.matchMedia = jest.fn(() => ({ matches: false }));
    renderWorkshop();
    expect(await screen.findByTestId('hb-start-panel')).toHaveAttribute('open');
  });

  test('starts folded on phones so the draft comes first', async () => {
    window.matchMedia = jest.fn(() => ({ matches: true }));
    renderWorkshop();
    expect(await screen.findByTestId('hb-start-panel')).not.toHaveAttribute('open');
  });
});
