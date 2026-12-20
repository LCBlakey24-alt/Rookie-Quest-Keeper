import React, { useLayoutEffect, useRef, useState } from 'react';

export function useHandoutAttachment(setDraft, current, lock) {
  const active = useRef(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');

  function stop() {
    const reader = active.current;
    active.current = null;
    reader?.abort();
  }
  useLayoutEffect(() => stop, []);

  const reset = () => {
    stop();
    setReading(false);
    setError('');
  };
  const clear = () => {
    if (!current() || lock.current) return;
    reset();
    setDraft(prev => ({ ...prev, attachment_url: '', attachment_type: '', attachment_name: '', image_url: '' }));
  };
  const select = event => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !current() || lock.current) return;
    reset();
    const image = file.type.startsWith('image/');
    if (!file.size || file.type === 'image/svg+xml' || !(image || file.type === 'application/pdf' || file.type.startsWith('audio/'))) {
      setError('Choose a non-empty image (except SVG), PDF or audio file.');
      return;
    }
    // Base64 expands the file and the legacy image field stores a second copy.
    // Leave room for text and metadata under the 16 MiB document limit.
    const limit = image ? 5 : 11;
    if (file.size > limit * 1024 * 1024) {
      setError(`Choose a smaller file (up to ${limit} MiB for this type).`);
      return;
    }
    const reader = new FileReader();
    active.current = reader;
    setReading(true);
    const done = () => {
      if (active.current !== reader || !current()) return false;
      active.current = null;
      setReading(false);
      return true;
    };
    const fail = () => {
      if (done()) setError('Could not read the file. Choose it again or keep the current draft.');
    };
    reader.onerror = fail;
    reader.onabort = fail;
    reader.onload = () => {
      const data = reader.result;
      if (typeof data !== 'string' || !data.startsWith('data:' + file.type + ';base64,') || data.endsWith(',')) {
        fail();
        return;
      }
      if (done()) setDraft(prev => ({
        ...prev, attachment_name: file.name, attachment_type: file.type, attachment_url: data,
        image_url: image ? data : '',
      }));
    };
    try {
      reader.readAsDataURL(file);
    } catch {
      fail();
    }
  };
  return { active, reading, error, select, reset, clear };
}

export function HandoutFileButton({ attachment, children, style }) {
  const input = useRef(null);
  return (
    <>
      <button type="button" style={style} onClick={() => input.current?.click()}>
        {children}
      </button>
      <input ref={input} type="file" hidden accept="image/*,application/pdf,audio/*" onChange={attachment.select} />
    </>
  );
}
