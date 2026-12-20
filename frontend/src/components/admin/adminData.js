import apiClient from '@/lib/apiClient';
import { getAuthToken, sessionSubject } from '@/lib/auth';

export async function adminData(path, params) {
  const token = getAuthToken();
  const response = await apiClient.get(path, {
    rqkExpectedAccount: sessionSubject(token),
    ...(params ? { params } : {}),
  });
  if (response.status !== 200 || !token || getAuthToken() !== token) throw new Error('Admin read unconfirmed');
  return response.data;
}

export async function adminRows(path, params) {
  const rows = await adminData(path, params);
  if (!Array.isArray(rows) || !rows.every(row => row && typeof row === 'object' && !Array.isArray(row))) {
    throw new Error('Unexpected list response');
  }
  return rows;
}

export async function siteMetrics() {
  let data;
  try {
    data = await adminData('/admin/mission-overview');
  } catch (error) {
    if (error?.response?.status !== 404) throw error;
    data = await adminData('/admin/overview');
  }
  // Partial or older summaries may lack a metric. Only display recorded counts.
  const counts = Object.entries(data || {}).filter(([, count]) => Number.isSafeInteger(count) && count >= 0);
  return Object.fromEntries(counts);
}
