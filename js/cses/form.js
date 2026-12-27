// Turns the CSES submit page into the one request that sends the code. Pure: takes the parsed page, does no network.
// The signed-in form could not be inspected, so anything that does not fit what we know stops the submit.

export const ORIGIN = 'https://cses.fi';
export const MAX_SOURCE_BYTES = 128 * 1024;
const KNOWN_STANDARDS = ['C++11', 'C++17', 'C++20', 'C++23'];

/** codes: login_required offline not_found form_changed rejected timeout unknown.
 *  `maybeSubmitted` is true only when the code had already been sent and CSES did not clearly refuse it. */
export class CsesError extends Error {
  constructor(code, message, { maybeSubmitted = false } = {}) {
    super(message);
    this.name = 'CsesError';
    this.code = code;
    this.maybeSubmitted = maybeSubmitted;
  }
}

const NOTHING = 'Nothing was submitted.';
const changed = (what) => new CsesError('form_changed', `The CSES submit page is not as expected (${what}). ${NOTHING}`);
const tidy = (s) => (s ?? '').replace(/\s+/g, ' ').trim();

/** 'C++20' -> 2020, so that C++98 sorts below C++11. Null for anything that is not plain C++ with a standard. */
function year(text) {
  const m = /^C\+\+ ?(\d\d)$/i.exec(tidy(text));
  return m ? Number(m[1]) + (Number(m[1]) >= 90 ? 1900 : 2000) : null;
}

/** LF line ends, and the checks that need no page. Throws CsesError('rejected'). */
export function prepareSource(source) {
  const text = String(source ?? '').replace(/\r\n?/g, '\n');
  if (!text.trim()) throw new CsesError('rejected', `There is no code to submit. ${NOTHING}`);
  if (new Blob([text]).size > MAX_SOURCE_BYTES) throw new CsesError('rejected', `The code is larger than 128 kB, the CSES limit. ${NOTHING}`);
  return text;
}

/** The wanted standard as a year. Throws CsesError('rejected') when it is not C++. */
export function wantedStandard(language) {
  const y = year(/^\s*C\+\+ ?\d\d(?!\d)/i.exec(language ?? '')?.[0]);
  if (!y) throw new CsesError('rejected', `Only C++ can be submitted to CSES from here, not "${tidy(language)}". ${NOTHING}`);
  return y;
}

function chooseStandard(select, wanted, langIsCpp) {
  const options = Array.from(select?.options ?? [], (o) => {
    const byText = year(o.textContent), byValue = year(o.value);
    // A label and a value that name different standards cannot be trusted.
    const y = byText && byValue && byText !== byValue ? null : byText ?? byValue;
    return { value: o.value, year: y, unclear: !y && /\+\+/.test(`${o.value} ${o.textContent}`), disabled: o.disabled || Boolean(o.parentElement?.disabled) };
  });
  let offered = options.filter((o) => o.year);
  if (!offered.length) {
    // Empty, or still filled for the language the page starts with: the page's script would fill it in for C++.
    const leftover = options.some((o) => o.value && !o.disabled);
    if (options.some((o) => o.unclear) || (leftover && langIsCpp)) throw changed('no C++ version in the list');
    offered = KNOWN_STANDARDS.map((value) => ({ value, year: year(value) }));
  }
  const best = offered.filter((o) => !o.disabled && o.value && o.year <= wanted).sort((a, b) => b.year - a.year)[0];
  if (!best) throw changed('the chosen C++ version is not offered');
  return { value: best.value, language: `C++${String(best.year).slice(2)}` };
}

export function buildSubmission(doc, taskId, source, language) {
  const text = prepareSource(source);
  const wanted = wantedStandard(language);

  const isFile = (el) => el.tagName === 'INPUT' && el.type === 'file';
  const forms = Array.from(doc.querySelectorAll('form')).filter((f) => Array.from(f.elements).some(isFile));
  if (forms.length !== 1) throw changed(forms.length ? 'more than one form' : 'no form for sending a file');
  const form = forms[0];
  const controls = Array.from(form.elements);
  const named = (name) => controls.filter((el) => el.name === name && !el.disabled);
  const one = (name) => {
    const found = named(name);
    if (found.length !== 1) throw changed(found.length ? `"${name}" appears twice` : `"${name}" is missing`);
    return found[0];
  };

  if (controls.some((el) => el.type === 'password')) throw changed('it asks for a password');
  if ((form.getAttribute('method') ?? '').toLowerCase() !== 'post') throw changed('the form is not sent by POST');
  // Not form.action: a page parsed from text would resolve it against our own address.
  let action;
  try { action = new URL(form.getAttribute('action') ?? '', `${ORIGIN}/problemset/submit/${taskId}/`); } catch { throw changed('bad form address'); }
  if (action.origin !== ORIGIN || action.username || action.password) throw changed('the form leads to another site');

  if (!one('csrf_token').value) throw changed('"csrf_token" is empty');
  if (one('task').value.trim() !== String(taskId)) throw changed('the form is for another task');
  for (const [name, value] of [['target', 'problemset'], ['type', 'course']]) {
    if (named(name).some((el) => el.value !== value)) throw changed(`"${name}" has another value`);
  }
  const files = controls.filter((el) => isFile(el) && !el.disabled);
  if (files.length !== 1 || !files[0].name) throw changed('the file field is different');
  const file = files[0];

  // Only hidden fields are copied below, so a field that is anything else now would be left out.
  if (controls.some((el) => ['csrf_token', 'task', 'type', 'target'].includes(el.name) && !el.disabled && el.type !== 'hidden')) throw changed('a hidden field is shown');
  if (controls.some((el) => el.required && !el.disabled && !isFile(el) && !['lang', 'option'].includes(el.name))) throw changed('it asks for something new');

  const lang = one('lang');
  if (lang.tagName !== 'SELECT') throw changed('"lang" is not a list');
  let langValue = 'C++';
  if (lang.options.length) {
    const cpp = Array.from(lang.options).filter((o) => !o.disabled && o.value && (o.value === 'C++' || tidy(o.textContent) === 'C++'));
    if (cpp.length !== 1) throw changed('C++ is not in the language list');
    langValue = cpp[0].value;
  }
  // The list may start out disabled until the page's script has filled it, so disabled ones count here.
  const optionFields = controls.filter((el) => el.name === 'option');
  if (optionFields.length > 1 || (optionFields[0] && optionFields[0].tagName !== 'SELECT')) throw changed('the C++ version field is different');
  const standard = chooseStandard(optionFields[0], wanted, lang.value === langValue);

  const body = new FormData();
  for (const el of controls) {
    if (el.tagName === 'INPUT' && el.type === 'hidden' && el.name && !el.disabled) body.append(el.name, el.value);
  }
  body.append(file.name, new Blob([text], { type: 'text/plain' }), `${taskId}.cpp`);
  body.append('lang', langValue);
  body.append('option', standard.value);
  return { action: action.href, body, language: standard.language };
}
