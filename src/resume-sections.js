import { TERMS, countTerms, countLiteralTerm } from './matcher.js';

const SECTION_HEADINGS = [
  { title: 'Professional Summary', re: /^\s*professional summary\s*$/i },
  { title: 'Fidelity Investments', re: /^\s*fidelity investments\b[^\n]*$/i },
  { title: 'Inland Empire Health Plan (IEHP)', re: /^\s*(?:inland empire health plan\b|iehp\s*\(\s*inland empire health plan\s*\))[^\n]*$/i },
  { title: 'State of Massachusetts', re: /^\s*state of massachusetts\b[^\n]*$/i },
  { title: 'Genpact', re: /^\s*genpact\b[^\n]*$/i },
  { title: 'Octal IT Solutions', re: /^\s*octal it solutions\b[^\n]*$/i },
];

function splitResumeSections(text) {
  const contents = new Map([...SECTION_HEADINGS.map(h => [h.title, []]), ['Other resume sections', []]]);
  let current = 'Other resume sections';
  for (const line of String(text ?? '').replace(/\r/g, '').split('\n')) {
    const heading = SECTION_HEADINGS.find(h => h.re.test(line));
    if (heading) { current = heading.title; continue; }
    if (/^\s*(?:professional experience|technical skills|skills|technical proficiencies)\s*:?\s*$/i.test(line)) {
      current = 'Other resume sections';
      continue;
    }
    contents.get(current).push(line);
  }
  return [...contents].map(([title, lines]) => ({ title, text: lines.join('\n') }));
}

/** Group an existing matched-skill list by the resume sections where each skill appears. */
export function groupResumeSkills(text, matchedSkills = []) {
  const skillKeys = new Map([...TERMS].map(([key, term]) => [term.display.toLowerCase(), key]));
  const sections = splitResumeSections(text).map(section => ({ ...section, terms: countTerms(section.text), skills: [] }));
  const unmatched = [];

  for (const label of [...new Set(matchedSkills.map(String))]) {
    const key = skillKeys.get(label.toLowerCase());
    let assigned = false;
    for (const section of sections) {
      const present = key ? section.terms.has(key) : countLiteralTerm(section.text, label) > 0;
      if (present) { section.skills.push(label); assigned = true; }
    }
    if (!assigned) unmatched.push(label);
  }

  sections.find(section => section.title === 'Other resume sections').skills.push(...unmatched);
  return sections.filter(section => section.skills.length).map(({ title, skills }) => ({ title, skills }));
}
