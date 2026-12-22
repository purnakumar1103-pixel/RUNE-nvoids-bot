import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dataDir = mkdtempSync(join(tmpdir(), 'nvoids-cc-contacts-'));
process.env.DATA_DIR = dataDir;
process.env.RESUMES_DIR = join(dataDir, 'resumes');

const { db, getApp, updateApp, now } = await import('../src/db.js');
const { getCcEmails, setCcEmails, getCcContacts, addCcContact, removeCcContact, appendHistory, HISTORY_PATH } = await import('../src/email.js');
const { approve, editQueued, setDraftCc } = await import('../src/actions.js');
const { draftView } = await import('../src/ui.js');

test('saved CC suggestions are separate from each application and sent history', async () => {
  try {
    mkdirSync(process.env.RESUMES_DIR, { recursive: true });
    const resumePath = join(process.env.RESUMES_DIR, 'Java.docx');
    writeFileSync(resumePath, 'test resume');
    setCcEmails('default@example.com');
    assert.deepEqual(getCcContacts(), ['default@example.com']);
    addCcContact('other@example.com');
    addCcContact('OTHER@example.com');
    assert.deepEqual(getCcContacts(), ['default@example.com', 'other@example.com']);
    assert.throws(() => addCcContact('not-an-email'), /valid email address/);

    const t = now();
    db.prepare(`INSERT INTO jobs (id, url, title, jd_text, status, source, scraped_at, updated_at)
                VALUES (1000001, 'manual:1000001', 'Java Developer', 'Java Spring Boot developer', 'pending_approval', 'manual', ?, ?)`).run(t, t);
    db.prepare(`INSERT INTO applications (job_id, resume_folder, resume_path, match_score, to_email, subject, body, status, created_at, updated_at)
                VALUES (1000001, 'Java', ?, 80, 'recruiter@example.com', 'Java Developer', 'Hello', 'draft', ?, ?)`).run(resumePath, t, t);
    const id = db.prepare('SELECT id FROM applications WHERE job_id = 1000001').get().id;

    setDraftCc(id, 'other@example.com');
    assert.equal(getApp(id).cc_emails, 'other@example.com');
    const html = await draftView(getApp(id), db.prepare('SELECT * FROM jobs WHERE id = 1000001').get());
    assert.match(html, /data-cc-app="1"/);
    assert.match(html, /data-cc-choice value="other@example\.com" checked/);
    updateApp(id, { resume_path: '/old/Java.docx' });
    assert.throws(() => approve(id), /current RESUMES_DIR/);
    updateApp(id, { resume_path: resumePath });
    approve(id);
    assert.throws(() => setDraftCc(id, 'default@example.com'), /Can't edit CC/);
    assert.deepEqual(getCcEmails(), ['default@example.com']);
    editQueued(id, { cc_emails: 'other@example.com, one-time@example.com' });
    assert.equal(getApp(id).cc_emails, 'other@example.com,one-time@example.com');

    removeCcContact('other@example.com');
    assert.deepEqual(getCcContacts(), ['default@example.com']);
    assert.equal(getApp(id).cc_emails, 'other@example.com,one-time@example.com');

    appendHistory({ ...getApp(id), sent_at: t }, db.prepare('SELECT * FROM jobs WHERE id = 1000001').get());
    const history = readFileSync(HISTORY_PATH, 'utf8');
    assert.match(history, /\*\*CC:\*\* other@example\.com, one-time@example\.com/);
    assert.doesNotMatch(history, /\*\*CC:\*\* default@example\.com/);
  } finally {
    db.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});
