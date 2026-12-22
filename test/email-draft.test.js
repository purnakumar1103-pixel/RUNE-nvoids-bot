import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dataDir = mkdtempSync(join(tmpdir(), 'nvoids-email-draft-'));
process.env.DATA_DIR = dataDir;
process.env.SENDER_NAME = 'Test Sender';
process.env.SENDER_PHONE = '000-000-0000';
process.env.SENDER_EMAIL = 'sender@example.com';
const { buildDraft, assertNoJobDetails, assertNoSourceMention, cleanTitle, toHtml } = await import('../src/email.js');
const { backgroundFor } = await import('../src/resumes.js');
after(() => rmSync(dataDir, { recursive: true, force: true }));

test('draft preserves .NET, removes posting filler, and omits location codes from skills', () => {
  const job = {
    id: 3855673,
    title: 'Senior .NET Full Stack Software Engineer || Remote',
    jd_text: 'Position: .Net Software Engineer -\nRequired: C#, .NET Framework, SQL Server',
    location_listed: 'Remote',
    recruiter_email: 'recruiter@example.com',
  };
  const chosen = { matched: ['Git', 'Agile', 'CA', 'SQL Server', 'C#', '.NET'], core: ['Java'], background: [] };
  const draft = buildDraft(job, chosen);
  assert.match(draft.subject, /^\.Net Software Engineer – /);
  assert.match(draft.body, /\.NET, C#, and SQL Server/);
  assert.doesNotMatch(draft.body, /\b(?:Git|Agile|CA|Java)\b/);
  assertNoSourceMention(draft.subject, draft.body);
  assertNoJobDetails(job, draft.subject, draft.body);
  assert.equal(cleanTitle('Required Senior Java Developer in Sunnyvale, CA | Austin, TX'), 'Senior Java Developer');
});

test('HTML rendering bolds only visa and contract terms', () => {
  const html = toHtml('**Java** engineer on H1B, open to C2C.');
  assert.doesNotMatch(html, /<b>Java<\/b>/);
  assert.match(html, /<b>H1B<\/b>/);
  assert.match(html, /<b>C2C<\/b>/);
});

test('a city named Spring does not become a skill or block a draft', () => {
  const job = { id: 3850000, title: 'Windows on ARM Developer Spring, USA', jd_text: 'Windows on ARM Developer', location_jd: 'Spring, USA', location_listed: 'Spring, Texas, USA' };
  const draft = buildDraft(job, { matched: ['Spring', 'C++', 'Linux'], background: [] });
  assert.doesNotMatch(draft.body, /\bSpring\b/);
  assertNoJobDetails(job, draft.subject, draft.body);
});

test('background claims require the JD to ask for that specific work', () => {
  const resume = 'Built production ML models using MLflow and led cloud deployments with AWS.';
  const javaJd = 'Java Technical Lead with AWS cloud deployment. Experience with AI/Agent automation, preferably a production implementation. Work in an onsite-offshore delivery model.';
  assert.deepEqual(backgroundFor(javaJd, resume), []);
  assert.ok(backgroundFor('Deploy production ML models with MLOps', resume).includes('building production ML models'));
  assert.deepEqual(backgroundFor('Preferred Qualifications\nExposure to ETL pipelines', 'Built ETL pipelines'), []);
});
