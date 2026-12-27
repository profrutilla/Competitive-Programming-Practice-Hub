// The olympiads of the oj.uz tab. Each has its own list, which is read when the person first opens it.
// `series`: the pages on oj.uz that link the rounds, /problems/source/SLUG, and what a round of it is called.
export const OLYMPIADS = [
  { id: 'ioi', short: 'IOI', name: 'International Olympiad in Informatics', series: [{ slug: 'ioi', title: 'IOI' }] },
  { id: 'apio', short: 'APIO', name: 'Asia-Pacific Informatics Olympiad', series: [{ slug: 'apio', title: 'APIO' }] },
  { id: 'joi', short: 'JOI', name: 'Japanese Olympiad in Informatics',
    series: [{ slug: 'joioc', title: 'JOI Open' }, { slug: 'joisc', title: 'JOI Spring Camp' }, { slug: 'joifinal', title: 'JOI Final Round' }] },
  { id: 'ceoi', short: 'CEOI', name: 'Central European Olympiad in Informatics', series: [{ slug: 'ceoi', title: 'CEOI' }] },
  // Both are called BOI.
  { id: 'boi', short: 'Baltic OI', name: 'Baltic Olympiad in Informatics', series: [{ slug: 'boi', title: 'Baltic OI' }] },
  { id: 'balkanoi', short: 'Balkan OI', name: 'Balkan Olympiad in Informatics', series: [{ slug: 'balkanoi', title: 'Balkan OI' }] },
  { id: 'sgnoi', short: 'Singapore NOI', name: 'Singapore National Olympiad in Informatics', series: [{ slug: 'sgnoi', title: 'Singapore NOI' }] },
];
export const olympiadOf = (id) => OLYMPIADS.find((o) => o.id === id) ?? null;

/** What "joisc2026" or "joifinal20242025" stands for: {id, name, year}, or null, as for "apio2026practice". */
export function roundOf(slug, { slug: series, title }) {
  const m = slug.startsWith(series) && /^((?:19|20)\d\d)((?:19|20)\d\d)?$/.exec(slug.slice(series.length));
  return m ? { id: slug, name: `${title} ${m[1]}${m[2] ? `/${m[2]}` : ''}`, year: Number(m[2] ?? m[1]) } : null;
}

/** "Day 0 (Practice)", "Practice Session": the person does not want these (2026-12-23). */
export const isPractice = (day) => /\bday 0\b|practice|연습/i.test(day);
