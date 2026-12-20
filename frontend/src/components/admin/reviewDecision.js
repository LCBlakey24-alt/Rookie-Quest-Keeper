import apiClient from '@/lib/apiClient';
import { getAuthToken, sessionSubject } from '@/lib/auth';

export async function submitReviewDecision(review, removing = false) {
  if (!review?.id || !review.revision || typeof review.is_approved !== 'boolean') {
    throw new Error('Refresh reviews and read the current version before continuing.');
  }
  const options = { rqkExpectedAccount: sessionSubject(getAuthToken()) };
  const url = '/reviews/' + encodeURIComponent(review.id);
  const params = { expected_revision: review.revision };
  const approved = !review.is_approved;
  const reply = removing
    ? await apiClient.delete(url, { ...options, params })
    : await apiClient.put(url + '/approve', { ...params, is_approved: approved }, options);
  if (reply.status !== 200 || reply.data?.id !== review.id
    || (removing ? reply.data.deleted !== true : reply.data.is_approved !== approved)) {
    throw new Error('Review change unconfirmed');
  }
  return removing ? 'Review deleted' : approved ? 'Review shown' : 'Review hidden';
}
