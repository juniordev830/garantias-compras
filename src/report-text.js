// Presentation only: keep original catalog strings intact and preserve
// joining characters used by scripts and emoji (e.g. ZWJ).
const reportControls = /[\x00-\x1f\x7f-\x9f\p{Bidi_Control}\u2028\u2029]/gu;

export function neutralizeReportControls(value) {
  return value.replace(reportControls, ' ');
}

// JSON.stringify already escapes C0; escape remaining presentation controls
// without changing the decoded value.
export function escapeReportControls(json) {
  return json.replace(reportControls, (character) =>
    '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0'));
}
