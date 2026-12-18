// Mirror the display API for old second-screen caches and offline snapshots.
// Uploads used to send private text along with an inline file. The scene
// editor, which has public text inputs, also sends a party list.
export function publicImagePayload(payload) {
  if (payload?.public_image_text === true || Array.isArray(payload?.party)
      || !/^data:image\//i.test(payload?.image_url || '')) return payload;
  const safe = { ...payload };
  delete safe.title;
  delete safe.caption;
  return safe;
}
