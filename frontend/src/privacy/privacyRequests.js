const types = new Set(['access', 'correction', 'deletion', 'portability', 'restriction', 'objection', 'other']);
const states = new Set(['received', 'in_review', 'needs_information', 'responded', 'closed']);
const text = value => typeof value === 'string' && Boolean(value.trim());
const timestamp = value => text(value) && Number.isFinite(Date.parse(value));

function confirmed(response, status) {
  if (response?.status !== status || response.rqkOffline || response.headers?.['x-rqk-offline-cache'] === '1') {
    throw new Error('Request could not be verified');
  }
  return response.data;
}

function valid(row, staff) {
  if (!text(row?.id) || !types.has(row.request_type) || !states.has(row.status) || !timestamp(row.created_at)
    || (row.updated_at != null && !timestamp(row.updated_at))
    || ['details', 'public_note'].some(key => row[key] != null && typeof row[key] !== 'string')) return false;
  if (staff) return text(row.username) && (row.admin_notes == null || typeof row.admin_notes === 'string');
  return !['admin_notes', 'username', 'updated_by', 'owner_id'].some(key => Object.hasOwn(row, key));
}

export function privacyRows(response, staff = false) {
  const rows = confirmed(response, 200);
  if (!Array.isArray(rows) || !rows.every(row => valid(row, staff))
    || new Set(rows.map(row => row.id)).size !== rows.length) throw new Error('Invalid request history');
  return rows;
}

export function acceptedRequest(response, sent) {
  const request = confirmed(response, 202)?.request;
  if (!valid(request, false) || request.status !== 'received'
    || request.request_type !== sent.request_type || request.details !== sent.details) {
    throw new Error('Submission unconfirmed');
  }
  return request;
}

export function confirmedReview(response, previous, sent) {
  const row = confirmed(response, 200);
  if (!valid(row, true) || row.id !== previous.id || row.username !== previous.username
    || row.request_type !== previous.request_type || !row.updated_at || row.updated_at === previous.updated_at
    || row.status !== sent.status || row.admin_notes !== sent.admin_notes || row.public_note !== sent.public_note
    || (row.status === 'responded' && !timestamp(row.responded_at))) {
    throw new Error('Review unconfirmed');
  }
  return row;
}
