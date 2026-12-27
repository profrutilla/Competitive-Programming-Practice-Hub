export function aceInPage(origin, paths, source) {
  if (location.origin !== origin || !paths.includes(location.pathname.replace(/\/$/, ''))) return null;
  const el = document.querySelector('form.submit-form .ace_editor, form .ace_editor');
  if (!el) return { present: false };
  const editor = el.env?.editor ?? (window.ace ? window.ace.edit(el) : null);
  if (!editor) return { present: true, value: null };
  if (source !== null) editor.setValue(source, -1);
  return { present: true, value: editor.getValue() };
}
