import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dataDir = mkdtempSync(join(tmpdir(), 'nvoids-scraper-detail-'));
process.env.DATA_DIR = dataDir;
const { parseJobDetail, fetchJobDetail, extractLocation } = await import('../src/scraper.js');
const { extraSkillWeights } = await import('../src/matcher.js');
test.after(() => rmSync(dataDir, { recursive: true, force: true }));

test('keeps requirements before Job Description and removes site footer', () => {
  const html = `<div id="outer"><table>
    <tr><td>Java Developer at Austin, Texas, USA</td></tr>
    <tr><td>Email: recruiter@example.com</td></tr>
    <tr><td>http://bit.ly/abc<br>https://jobs.nvoids.com/job_details.jsp?id=1234<br><br>
      From:<br>Sam Recruiter,<br>Agency Inc<br>sam@example.com<br>Reply to: recruiter@example.com<br><br>
      Visa: H1B not accepted<br>Role: Java Developer<br>Job Description:<br>
      <ul><li>Java</li><li>Spring Boot</li><li>Kafka</li></ul>
      Thanks &amp; Regards:<br>Sam Recruiter<br>
      Keywords: information technology Texas<br>Java Developer<br>recruiter@example.com<br>
      http://bit.ly/abc<br>https://jobs.nvoids.com/job_details.jsp?id=1234
    </td></tr>
    <tr><td>recruiter@example.com<br><a href="job_email.jsp?email=recruiter@example.com">View All</a></td></tr>
    <tr><td>06:03 AM 22-Oct-26</td></tr>
  </table></div>`;
  const parsed = parseJobDetail(html);
  assert.equal(parsed.recruiter_email, 'recruiter@example.com');
  assert.equal(parsed.recruiter_name, 'Sam Recruiter');
  assert.equal(parsed.company, 'Agency Inc');
  assert.match(parsed.jd_text, /^Visa: H1B not accepted/);
  assert.match(parsed.jd_text, /Java\n+Spring Boot\n+Kafka/);
  assert.doesNotMatch(parsed.jd_text, /Keywords:|bit\.ly|job_details\.jsp|View All|06:03 AM/);
});

test('plain posts without a heading still keep the full message', () => {
  const html = `<table><tr><td>Java Engineer at Remote</td></tr><tr><td>Email: recruiter@example.com</td></tr>
    <tr><td>http://bit.ly/abc<br>https://jobs.nvoids.com/job_details.jsp?id=1234<br>
    We need a Java Engineer with Spring Boot, REST APIs, and Kafka experience.<br>
    Remote contract role. Please share your resume at recruiter@example.com.<br>
    Keywords: java information technology<br>Java Engineer<br>https://jobs.nvoids.com/job_details.jsp?id=1234</td></tr></table>`;
  const parsed = parseJobDetail(html);
  assert.match(parsed.jd_text, /^We need a Java Engineer/);
  assert.match(parsed.jd_text, /Remote contract role/);
  assert.doesNotMatch(parsed.jd_text, /Keywords:|job_details\.jsp/);
});

test('removed pages cannot be stored as job descriptions', () => {
  assert.throws(() => parseJobDetail('<body>This page is not available or removed</body>'), /not available or removed/);
});

test('a removed detail page is retried under the other page name', async () => {
  const originalFetch = globalThis.fetch;
  const urls = [];
  globalThis.fetch = async url => {
    urls.push(String(url));
    return new Response(urls.length === 1
      ? '<body>This page is not available or removed</body>'
      : '<table><tr><td>Java Developer</td></tr><tr><td>Email: recruiter@example.com</td></tr><tr><td>We need a Java Developer with Spring Boot, Kafka, REST APIs, and AWS experience for a long contract.</td></tr></table>',
    { status: 200, headers: { 'Content-Type': 'text/html' } });
  };
  try {
    const detail = await fetchJobDetail('https://nvoids.com/j_details.jsp?id=1234');
    assert.match(detail.jd_text, /Spring Boot, Kafka/);
    assert.match(urls[1], /job_details\.jsp/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('a title beginning Required does not turn city and state into skills', () => {
  const jd = 'Required Senior Java Developer in Sunnyvale, CA | Austin, TX\nStrong experience with Java, Kafka, and Couchbase.';
  const extras = [...extraSkillWeights(jd).values()].map(x => x.label);
  assert.ok(extras.includes('Couchbase'));
  assert.ok(!extras.some(x => /^(?:CA|Austin|TX)$/i.test(x)));
});

test('location scanning handles split labels and does not treat No Remote as remote', () => {
  assert.equal(extractLocation('Location:\n100% onsite. No Remote, No Hybrid. Las Vegas location'), 'Las Vegas');
  assert.equal(extractLocation('Senior Java Developer\nSunnyvale, CA/Austin, TX\n6-12 Months'), 'Sunnyvale, CA');
  assert.equal(extractLocation('100% onsite. No Remote, No Hybrid.'), '');
});
