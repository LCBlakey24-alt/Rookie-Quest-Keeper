import { act, renderHook } from '@testing-library/react';
import { toast } from 'sonner';
import apiClient from '@/lib/apiClient';
import { getAuthToken } from '@/lib/auth';
import useAdminCsv from './useAdminCsv';

jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
jest.mock('@/lib/apiClient', () => ({ get: jest.fn(), post: jest.fn() }));
jest.mock('@/lib/auth', () => ({ getAuthToken: jest.fn(), sessionSubject: value => value }));

const users = 'username,email,created_at,character_count,owned_campaign_count,joined_campaign_count,feedback_count,review_count\r\n';
const campaigns = 'id,name,dm_user_id,system,rules_edition,setting,player_count,created_at,updated_at\r\n';
const feedback = 'id,created_at,username,category,area,priority,status,page_path,title,message,admin_notes\r\n';
const response = (text, type = 'text/csv', status = 200) => ({ data: new Blob([text], { type }), status });
const saved = [];
const originalUrl = URL.createObjectURL;
const revoke = URL.revokeObjectURL;
const text = Blob.prototype.text;

beforeEach(() => {
  saved.length = 0;
  jest.resetAllMocks();
  jest.useFakeTimers();
  // jsdom's Blob implements slicing but lacks the browser text method.
  Blob.prototype.text = function read() {
    return new Promise(resolve => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.readAsText(this);
    });
  };
  URL.createObjectURL = jest.fn(() => 'blob:file');
  URL.revokeObjectURL = jest.fn();
  jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function click() { saved.push(this.download); });
  apiClient.post.mockResolvedValue({});
  getAuthToken.mockReturnValue('staff');
});

afterEach(() => {
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
  jest.restoreAllMocks();
  URL.createObjectURL = originalUrl;
  URL.revokeObjectURL = revoke;
  if (text) Blob.prototype.text = text;
  else delete Blob.prototype.text;
});

test.each([
  ['users', users, 'rook-users.csv'],
  ['campaigns', campaigns, 'rook-campaigns.csv'],
  ['testing', feedback, 'rook-testing-notes.csv'],
  ['feedback', feedback, 'rook-feedback.csv'],
])('checks %s file before offering it, including an empty table', async (kind, header, name) => {
  apiClient.get.mockResolvedValue(response(header, 'text/csv; charset=utf-8'));
  const { result } = renderHook(useAdminCsv);
  await act(async () => { await result.current.downloadCsv(kind); });
  expect(saved).toEqual([name]);
  const [path, config] = apiClient.get.mock.calls[0];
  expect(config.rqkExpectedAccount).toBe('staff');
  expect(path).toBe('/admin/export/' + (kind === 'testing' ? 'feedback' : kind) + '.csv');
  if (header === feedback) {
    expect(config.params).toEqual({ kind });
    expect(apiClient.post.mock.calls[0][1].action).toMatch(/prepared/);
  }
  expect(toast.success).toHaveBeenCalledWith('CSV ready. Check your downloads.');
  expect(document.querySelector('a[download]')).toBeNull();
  expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  jest.advanceTimersByTime(30000);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:file');
  expect(result.current.exportingKind).toBe('');
});

test.each([
  response(campaigns), response('<html/>', 'text/html'), response(''), response(users, 'text/csv', 206),
  response(users + 'partial'), response(users, 'application/json'), { status: 200, data: users },
])('rejects an incomplete or unexpected response %#', async reply => {
  apiClient.get.mockResolvedValue(reply);
  const { result } = renderHook(useAdminCsv);
  await act(async () => { await result.current.downloadCsv('users'); });
  expect(saved).toHaveLength(0);
  expect(toast.success).not.toHaveBeenCalled();
  expect(toast.error).toHaveBeenCalledTimes(1);
  expect(result.current.exportingKind).toBe('');
});

test.each(['account switched', 'unmounted'])('drops a pending download when %s', async change => {
  let finish, flight;
  apiClient.get.mockReturnValue(new Promise(resolve => { finish = resolve; }));
  const { result, unmount } = renderHook(useAdminCsv);
  act(() => {
    flight = result.current.downloadCsv('feedback');
    result.current.downloadCsv('feedback');
  });
  expect(apiClient.get).toHaveBeenCalledTimes(1);
  expect(result.current.exportingKind).toBe('feedback');
  if (change === 'unmounted') unmount();
  else getAuthToken.mockReturnValue('member');
  await act(async () => { finish(response(feedback)); await flight; });
  expect(URL.createObjectURL).not.toHaveBeenCalled();
  expect(apiClient.post).not.toHaveBeenCalled();
  expect(toast.success).not.toHaveBeenCalled();
});
