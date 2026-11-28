import test from 'node:test';
import assert from 'node:assert/strict';
import { groupResumeSkills } from '../src/resume-sections.js';

test('groups matched skills under the recognized resume section headings', () => {
  const resume = `PROFESSIONAL SUMMARY
Java and Spring Boot
Fidelity Investments, Boston, MA
Java and SQL
Inland Empire Health Plan (IEHP), Rancho Cucamonga, CA
React and Java
State of Massachusetts, Malden, MA
PostgreSQL
Genpact, India
Spring Boot
Octal IT Solutions, India
Docker`;

  assert.deepEqual(groupResumeSkills(resume, ['Java', 'Spring Boot', 'SQL', 'React', 'PostgreSQL', 'Docker']), [
    { title: 'Professional Summary', skills: ['Java', 'Spring Boot'] },
    { title: 'Fidelity Investments', skills: ['Java', 'SQL'] },
    { title: 'Inland Empire Health Plan (IEHP)', skills: ['Java', 'React'] },
    { title: 'State of Massachusetts', skills: ['PostgreSQL'] },
    { title: 'Genpact', skills: ['Spring Boot'] },
    { title: 'Octal IT Solutions', skills: ['Docker'] },
  ]);
});

test('places skills outside the named sections and unmatched labels in the fallback group', () => {
  const resume = `PROFESSIONAL SUMMARY
Java
TECHNICAL SKILLS
JavaScript and RareTool`;

  assert.deepEqual(groupResumeSkills(resume, ['Java', 'JavaScript', 'RareTool', 'NotInResume']), [
    { title: 'Professional Summary', skills: ['Java'] },
    { title: 'Other resume sections', skills: ['JavaScript', 'RareTool', 'NotInResume'] },
  ]);
});

test('assigns a skill to every section where it appears, without duplicate labels', () => {
  const resume = `Fidelity Investments
Java
Genpact, India
Java`;

  assert.deepEqual(groupResumeSkills(resume, ['Java', 'Java']), [
    { title: 'Fidelity Investments', skills: ['Java'] },
    { title: 'Genpact', skills: ['Java'] },
  ]);
});
