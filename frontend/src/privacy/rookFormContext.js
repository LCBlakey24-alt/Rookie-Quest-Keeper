// Text drafting needs the boxes on this form, including the completed ones
// that give a request to fill the blanks its context. Keep uploads, links to
// other records, sharing state and object graphs out of the request.
export function rookFormContext(values, names) {
  const allowed = new Set(names);
  return Object.fromEntries(Object.entries(values || {}).filter(([name, value]) =>
    allowed.has(name) && !/^(attachment_|image_url$|portrait_url$|file_url$)/i.test(name)
    && (typeof value === 'string' ? !/^\s*(data|blob):/i.test(value)
      : typeof value === 'boolean' || Number.isFinite(value))));
}
