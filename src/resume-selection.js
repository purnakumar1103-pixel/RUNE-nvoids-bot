import { countTerms } from './matcher.js';

// Split curated filenames such as AK_JavaGCP and AK_JavaFullStackDeveloper into
// words before comparing their technical terms with the job title.
function filenameTerms(folder) {
  const readable = String(folder)
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ');
  const terms = new Set(countTerms(readable).keys());
  if (/\b(?:backend|back end)\b/i.test(readable)) terms.add('role:backend');
  if (/\b(?:full stack|fullstack)\b/i.test(readable)) terms.add('role:full-stack');
  if (/\b(?:frontend|front end)\b/i.test(readable)) terms.add('role:frontend');
  return terms;
}

export function titleLaneHits(folder, title, configuredPhrases = []) {
  if (configuredPhrases.length) {
    const words = s => ` ${String(s).toLowerCase().replace(/[^a-z0-9+#]+/g, ' ').trim()} `;
    const normalizedTitle = words(title);
    return configuredPhrases.filter(p => normalizedTitle.includes(words(p))).length;
  }
  if (/^\d+$/.test(String(folder))) return 0;
  const titleTerms = filenameTerms(title);
  return [...filenameTerms(folder)].filter(term => titleTerms.has(term)).length;
}

// A small score difference is not enough to ignore a title-specific resume.
// Keep the keyword score as the eligibility gate; these signals only choose among close fits.
export function pickNearTie(scored, tieGap) {
  const top = scored[0];
  const close = scored.filter(r => top.final - r.final <= tieGap);
  const chosen = [...close].sort((a, b) =>
    b.lane - a.lane || (b.semantic ?? 0) - (a.semantic ?? 0) || b.final - a.final
  )[0];
  if (close.length === 1) return { chosen, reason: 'best fit' };

  const others = close.filter(r => r !== chosen);
  const sameLane = others.filter(r => r.lane === chosen.lane);
  const decidingSignal = chosen.lane > Math.max(...others.map(r => r.lane)) ? 'title lane'
    : sameLane.some(r => (chosen.semantic ?? 0) > (r.semantic ?? 0)) ? 'AI similarity'
    : 'score';
  return { chosen, reason: `near-tie with ${others.length} other resume(s); decided by ${decidingSignal}` };
}
