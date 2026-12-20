import apiClient from '@/lib/apiClient';
import { submitReviewDecision } from './reviewDecision';

jest.mock('@/lib/apiClient', () => ({ put: jest.fn(), delete: jest.fn() }));
jest.mock('@/lib/auth', () => ({ getAuthToken: () => 'fixture', sessionSubject: () => 'staff' }));

const review = { id: 'item', revision: 'seen', is_approved: false, comment: 'Private draft' };

beforeEach(() => { jest.resetAllMocks(); });

test.each([true, false])('sends the explicit new visibility %s for the current version', async approved => {
  apiClient.put.mockResolvedValue({ status: 200, data: { id: 'item', is_approved: approved } });
  const action = await submitReviewDecision({ ...review, is_approved: !approved });
  expect(action).toBe(approved ? 'Review shown' : 'Review hidden');
  expect(apiClient.put).toHaveBeenCalledWith('/reviews/item/approve',
    { expected_revision: 'seen', is_approved: approved }, { rqkExpectedAccount: 'staff' });
});

test('requires a confirmed delete of the same review', async () => {
  apiClient.delete.mockResolvedValueOnce({ status: 200, data: { id: 'other', deleted: true } });
  await expect(submitReviewDecision(review, true)).rejects.toThrow('unconfirmed');
  expect(apiClient.delete).toHaveBeenCalledWith('/reviews/item', {
    rqkExpectedAccount: 'staff', params: { expected_revision: 'seen' },
  });
  apiClient.delete.mockResolvedValueOnce({ status: 200, data: { id: 'item', deleted: true } });
  await expect(submitReviewDecision(review, true)).resolves.toBe('Review deleted');
});

test('no action from an old server response without a review revision', async () => {
  await expect(submitReviewDecision({ ...review, revision: null })).rejects.toThrow('Refresh');
  expect(apiClient.put).not.toHaveBeenCalled();
});

test.each([
  { status: 200, data: {} }, { status: 202, data: { id: 'item', is_approved: true } },
  { status: 200, data: { id: 'item', is_approved: false } },
])('rejects an unconfirmed moderation action %#', async reply => {
  apiClient.put.mockResolvedValue(reply);
  await expect(submitReviewDecision(review)).rejects.toThrow('unconfirmed');
});
