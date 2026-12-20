import React, { useState } from 'react';

// Native validation still blocks submission. Keep its message in the form
// so the browser's floating prompt cannot cover controls on a narrow screen.
export default function AdultDeclaration({ id, checked, disabled, onChange, children }) {
  const [missing, setMissing] = useState(false);
  const hintId = id + '-hint';
  const invalid = event => {
    event.preventDefault();
    const field = event.currentTarget;
    const firstInvalid = Array.from(field.form?.elements || []).find(input =>
      input.willValidate && !input.validity.valid);
    if (firstInvalid === field) {
      setMissing(true);
      field.focus();
    }
  };
  return (
    <div>
      <label className="rqk-auth-age-check" htmlFor={id}>
        <input
          id={id}
          data-testid={id}
          type="checkbox"
          required
          checked={checked}
          disabled={disabled}
          aria-invalid={missing || undefined}
          aria-describedby={missing ? hintId : undefined}
          onInvalid={invalid}
          onChange={event => {
            setMissing(false);
            onChange(event.target.checked);
          }}
        />
        <span>{children}</span>
      </label>
      {missing && <p id={hintId} role="alert">You must be 18 or over to create an account. If eligible, tick the box to continue.</p>}
    </div>
  );
}
