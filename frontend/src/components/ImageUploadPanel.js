import React, { useEffect, useRef, useState } from 'react';
import { Image as ImageIcon, Upload, X } from 'lucide-react';
import './ImageUploadPanel.css';

export default function ImageUploadPanel({
  title = 'Upload Image',
  subtitle = 'Upload your own image. AI image generation is not available in Rookie Quest Keeper.',
  selectedImage,
  onSelectImage,
  onClearImage,
  disabled = false,
  uploadLabel = 'Upload image',
}) {
  const input = useRef(null);
  const pending = useRef(null);
  const [error, setError] = useState('');
  const [failedPreview, setFailedPreview] = useState(null);

  // Ignore a late read or decode after a new selection, a changed record or unmount.
  useEffect(() => {
    setError('');
    return () => { pending.current = null; };
  }, [selectedImage, disabled]);

  const handleUpload = (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    event.target.value = '';
    pending.current = null;
    if (!file.type.startsWith('image/')) {
      setError('Choose an image file.');
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setError('Choose an image up to 4 MB.');
      return;
    }
    setError('');
    const reader = new FileReader();
    pending.current = reader;
    const fail = () => {
      if (pending.current !== reader) return;
      pending.current = null;
      setError('This image could not be opened. Try another file.');
    };
    reader.onerror = fail;
    reader.onload = () => {
      if (pending.current !== reader) return;
      const image = new Image();
      image.onerror = fail;
      image.onload = () => {
        if (pending.current !== reader) return;
        pending.current = null;
        setFailedPreview(null);
        onSelectImage?.(reader.result, { source: 'upload', name: file.name });
      };
      image.src = reader.result;
    };
    reader.readAsDataURL(file);
  };

  return (
    <section className="rq-artwork">
      <div className="rq-artwork__header">
        <div><h4>{title}</h4><p>{subtitle}</p></div>
        <button type="button" disabled={disabled} onClick={() => input.current?.click()}>
          <Upload size={16} aria-hidden="true" /> {uploadLabel}
        </button>
        <input ref={input} type="file" accept="image/*" onChange={handleUpload} disabled={disabled} hidden />
      </div>
      {error && <p className="rq-artwork__error" role="alert">{error}</p>}
      <div className="rq-artwork__preview">
        {selectedImage && selectedImage !== failedPreview
          ? <img key={selectedImage} src={selectedImage} alt="Selected upload" onError={() => setFailedPreview(selectedImage)} />
          : <ImageIcon size={20} aria-hidden="true" />}
        <span>{selectedImage
          ? selectedImage === failedPreview ? 'Image preview unavailable' : 'Selected image'
          : 'No image selected'}</span>
        {selectedImage && onClearImage && (
          <button type="button" disabled={disabled} aria-label="Clear selected image" onClick={() => {
            pending.current = null;
            setError('');
            onClearImage();
          }}><X size={16} aria-hidden="true" /></button>
        )}
      </div>
    </section>
  );
}
