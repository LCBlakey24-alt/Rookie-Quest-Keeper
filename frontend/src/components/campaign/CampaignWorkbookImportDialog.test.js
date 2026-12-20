import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import apiClient from '@/lib/apiClient';
import CampaignWorkbookImportDialog from './CampaignWorkbookImportDialog';

jest.mock('@/lib/apiClient', () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
    post: jest.fn(),
  },
}));

describe('CampaignWorkbookImportDialog', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    apiClient.post.mockImplementation((url) => {
      if (url === '/campaign-workbook/preview') {
        return Promise.resolve({
          data: {
            format: 'RQK-WORKBOOK-V1', counts: { NPC: 1 },
            total_records: 1, target: 'existing', warnings: [],
          },
        });
      }
      if (url === '/campaign-workbook/import') {
        return Promise.resolve({ data: { campaign_id: 'camp-123', created_campaign: false, created: { NPC: 1 } } });
      }
      return Promise.reject(new Error('Unknown URL'));
    });
  });

  const confirmRights = () => fireEvent.click(screen.getByRole('checkbox', { name: /permission to use it/i }));
  const uploadFile = () => new File(
    ['fake docx contents'],
    'World.docx',
    { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
  );

  test('offers new or existing campaign destination, reviews then imports', async () => {
    const onImported = jest.fn();
    render(<CampaignWorkbookImportDialog
      campaigns={[{ id: 'camp-123', name: 'The Sky Roads' }]}
      onImported={onImported}
      onClose={jest.fn()}
    />);
    const destination = screen.getByLabelText('Import destination');
    fireEvent.change(destination, { target: { value: 'camp-123' } });
    confirmRights();
    fireEvent.change(screen.getByLabelText('Completed workbook (.docx or .md)'), { target: { files: [uploadFile()] } });
    fireEvent.click(screen.getByRole('button', { name: 'Preview contents' }));
    expect(await screen.findByText('1 record found')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm import' }));
    expect(await screen.findByTestId('workbook-result')).toHaveTextContent('Added: People 1');
    expect(screen.queryByRole('button', { name: 'Confirm import' })).not.toBeInTheDocument();
    expect(onImported).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(onImported).toHaveBeenCalledWith(
      expect.objectContaining({ campaign_id: 'camp-123' }),
    ));
    expect(apiClient.post.mock.calls[0][0]).toBe('/campaign-workbook/preview');
    expect(apiClient.post.mock.calls[1][0]).toBe('/campaign-workbook/import');
    expect(apiClient.post.mock.calls[0][1].get('campaign_id')).toBe('camp-123');
  });

  test('changing destination invalidates the approved preview', async () => {
    render(<CampaignWorkbookImportDialog
      campaigns={[{ id: 'camp-123', name: 'The Sky Roads' }]}
      onClose={jest.fn()}
    />);
    confirmRights();
    fireEvent.change(screen.getByLabelText('Completed workbook (.docx or .md)'), { target: { files: [uploadFile()] } });
    fireEvent.click(screen.getByRole('button', { name: 'Preview contents' }));
    expect(await screen.findByText('1 record found')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Import destination'), { target: { value: 'camp-123' } });
    expect(screen.queryByRole('button', { name: 'Confirm import' })).not.toBeInTheDocument();
  });

  test('does not report a completed import as failed when the library refresh fails', async () => {
    const onImported = jest.fn().mockRejectedValue(new Error('Refresh failed'));
    render(<CampaignWorkbookImportDialog campaigns={[]} onImported={onImported} onClose={jest.fn()} />);
    confirmRights();
    fireEvent.change(screen.getByLabelText('Completed workbook (.docx or .md)'), { target: { files: [uploadFile()] } });
    fireEvent.click(screen.getByRole('button', { name: 'Preview contents' }));
    expect(await screen.findByText('1 record found')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm import' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Done' }));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByTestId('workbook-result')).toHaveTextContent('Import complete');
    expect(screen.getByRole('alert')).toHaveTextContent(/Import completed.*could not refresh/i);
    expect(screen.getByRole('alert')).not.toHaveTextContent(/Could not import workbook/i);
  });

  test('asks for the rights confirmation before a workbook can be chosen or imported', () => {
    render(<CampaignWorkbookImportDialog campaigns={[]} onImported={jest.fn()} onClose={jest.fn()} />);
    expect(screen.getByLabelText('Completed workbook (.docx or .md)')).toBeDisabled();
    confirmRights();
    expect(screen.getByLabelText('Completed workbook (.docx or .md)')).toBeEnabled();
  });

  test('a Markdown workbook is accepted and sent for the same preview', async () => {
    render(<CampaignWorkbookImportDialog campaignId="camp-123" campaignName="The Sky Roads" onImported={jest.fn()} onClose={jest.fn()} />);
    confirmRights();
    const markdown = new File(['# NPC\nName: Mara Quill\n'], 'campaign.md', { type: 'text/markdown' });
    fireEvent.change(screen.getByLabelText('Completed workbook (.docx or .md)'), { target: { files: [markdown] } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Preview contents' }));
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/campaign-workbook/preview', expect.any(FormData), expect.anything()));
    const sent = apiClient.post.mock.calls[0][1];
    expect(sent.get('file').name).toBe('campaign.md');
    expect(screen.getByTestId('workbook-markdown-help')).toHaveTextContent('# NPC');
  });

  test('rejects the wrong extension before making any requests', () => {
    render(<CampaignWorkbookImportDialog campaigns={[]} onClose={jest.fn()} />);
    const bad = new File(['bad'], 'notes.pdf', { type: 'application/pdf' });
    confirmRights();
    fireEvent.change(screen.getByLabelText('Completed workbook (.docx or .md)'), { target: { files: [bad] } });
    expect(screen.getByRole('alert')).toHaveTextContent(/\.docx or Markdown \.md workbook/);
    expect(screen.getByRole('button', { name: 'Preview contents' })).toBeDisabled();
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  test('the preview says what is already in the campaign, and the result says what was skipped', async () => {
    apiClient.post.mockImplementation((url) => Promise.resolve(url === '/campaign-workbook/preview'
      ? { data: { counts: { NPC: 2, QUEST: 1 }, total_records: 3, target: 'existing', warnings: [], already_in_campaign: { NPC: 2, QUEST: 1 } } }
      : { data: { campaign_id: 'camp-123', created: {}, skipped: { NPC: 2, QUEST: 1 } } }));
    render(<CampaignWorkbookImportDialog campaignId="camp-123" campaignName="The Sky Roads" onImported={jest.fn()} onClose={jest.fn()} />);
    confirmRights();
    fireEvent.change(screen.getByLabelText('Completed workbook (.docx or .md)'), { target: { files: [uploadFile()] } });
    fireEvent.click(screen.getByRole('button', { name: 'Preview contents' }));

    expect(await screen.findByText('People: 2 (2 already in this campaign)')).toBeInTheDocument();
    expect(screen.getByTestId('workbook-already-there')).toHaveTextContent('Everything in this file is already in the campaign');

    fireEvent.click(screen.getByRole('button', { name: 'Confirm import' }));
    const result = await screen.findByTestId('workbook-result');
    expect(result).toHaveTextContent('Nothing new to add');
    expect(result).toHaveTextContent('Skipped, already in the campaign: People 2 · Quests 1');
  });

  test('Rook suggests text for blank boxes, and only the picked ones go with the import', async () => {
    apiClient.post.mockImplementation((url, body) => {
      if (url === '/campaign-workbook/preview') {
        return Promise.resolve({ data: {
          counts: { NPC: 1 }, total_records: 1, target: 'existing', warnings: [],
          rook_fillable: [{ section: 'NPC', index: 0, name: 'Mara Quill', blank: ['personality', 'backstory'], fingerprint: 'abc123',
            values: { name: 'Mara Quill', role: 'Innkeeper', portrait: 'private-file', notes: 'outside chosen boxes',
              location_type: 'different form', appearance: 'data:image/jpeg;base64,dGVzdA==' } }],
        } });
      }
      if (url === '/rook/form-fill') {
        return Promise.resolve({ data: { suggestions: { personality: 'Warm but watchful.', backstory: 'Ran the inn for years.', race: 'Not asked for' } } });
      }
      return Promise.resolve({ data: { campaign_id: 'camp-123', created: { NPC: 1 }, rook_applied: 1 } });
    });
    render(<CampaignWorkbookImportDialog campaignId="camp-123" campaignName="The Sky Roads" onImported={jest.fn()} onClose={jest.fn()} />);
    confirmRights();
    fireEvent.change(screen.getByLabelText('Completed workbook (.docx or .md)'), { target: { files: [uploadFile()] } });
    fireEvent.click(screen.getByRole('button', { name: 'Preview contents' }));

    fireEvent.click(await screen.findByRole('button', { name: 'Ask Rook to fill blank boxes for Mara Quill' }));
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/rook/form-fill', expect.anything(), expect.anything()));
    const request = apiClient.post.mock.calls.find(([url]) => url === '/rook/form-fill')[1];
    expect(request).toEqual(expect.objectContaining({ section: 'gm_npc', campaign_id: 'camp-123', only_empty: true, current_values: { name: 'Mara Quill', role: 'Innkeeper' } }));
    expect(request.fields.map((field) => field.name)).toEqual(['personality', 'backstory']);

    expect(await screen.findByText('Warm but watchful.')).toBeInTheDocument();
    expect(screen.queryByText('Not asked for')).not.toBeInTheDocument();
    const use = screen.getByRole('button', { name: "Use Rook's personality for Mara Quill" });
    expect(use).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(use);
    expect(screen.getByRole('button', { name: "Stop using Rook's personality for Mara Quill" })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Confirm import' }));
    expect(await screen.findByTestId('workbook-result')).toHaveTextContent('filled 1 blank box');
    const sent = apiClient.post.mock.calls.find(([url]) => url === '/campaign-workbook/import')[1];
    expect(JSON.parse(sent.get('rook_additions'))).toEqual([
      { section: 'NPC', index: 0, name: 'Mara Quill', fingerprint: 'abc123', fields: { personality: 'Warm but watchful.' } },
    ]);
  });

  test('an import without picked Rook suggestions sends none', async () => {
    render(<CampaignWorkbookImportDialog campaignId="camp-123" campaignName="The Sky Roads" onImported={jest.fn()} onClose={jest.fn()} />);
    confirmRights();
    fireEvent.change(screen.getByLabelText('Completed workbook (.docx or .md)'), { target: { files: [uploadFile()] } });
    fireEvent.click(screen.getByRole('button', { name: 'Preview contents' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm import' }));
    await screen.findByTestId('workbook-result');
    expect(screen.queryByTestId('workbook-rook')).not.toBeInTheDocument();
    expect(apiClient.post.mock.calls[1][1].get('rook_additions')).toBeNull();
  });

  test('declining the Rook AI prompt says so instead of a vague failure', async () => {
    apiClient.post.mockImplementation((url) => {
      if (url === '/campaign-workbook/preview') {
        return Promise.resolve({ data: {
          counts: { NPC: 1 }, total_records: 1, target: 'existing', warnings: [],
          rook_fillable: [{ section: 'NPC', index: 0, name: 'Mara Quill', blank: ['backstory'], fingerprint: 'abc123', values: { name: 'Mara Quill' } }],
        } });
      }
      return Promise.reject(Object.assign(new Error('cancelled'), { code: 'RQK_AI_CONSENT_CANCELLED' }));
    });
    render(<CampaignWorkbookImportDialog campaignId="camp-123" campaignName="The Sky Roads" onImported={jest.fn()} onClose={jest.fn()} />);
    confirmRights();
    fireEvent.change(screen.getByLabelText('Completed workbook (.docx or .md)'), { target: { files: [uploadFile()] } });
    fireEvent.click(screen.getByRole('button', { name: 'Preview contents' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Ask Rook to fill blank boxes for Mara Quill' }));
    expect(await screen.findByText(/Rook AI is not allowed on this device/)).toBeInTheDocument();
  });
});
