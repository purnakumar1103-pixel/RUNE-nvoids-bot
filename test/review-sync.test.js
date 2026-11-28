import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dataDir = mkdtempSync(join(tmpdir(), 'nvoids-review-sync-'));
process.env.DATA_DIR = dataDir;
process.env.RESUMES_DIR = join(dataDir, 'resumes');

const { db, now, updateApp } = await import('../src/db.js');
const { reviewSnapshot } = await import('../src/ui.js');

function addDraft(id, posted) {
  const t = now();
  db.prepare(`INSERT INTO jobs (id, url, title, posted_utc, jd_text, status, source, scraped_at, updated_at)
              VALUES (?, ?, 'Java Developer', ?, 'Java Spring Boot developer role', 'pending_approval', 'nvoids', ?, ?)`)
    .run(id, `https://nvoids.com/job/${id}`, posted, t, t);
  db.prepare(`INSERT INTO applications (job_id, resume_folder, resume_path, match_score, ranking_json, to_email, subject, body, status, created_at, updated_at)
              VALUES (?, 'Java', '/tmp/java.docx', 80, '[{"folder":"Java","score":80}]', 'recruiter@example.com', 'Java Developer', 'Hello', 'draft', ?, ?)`)
    .run(id, t, t);
  return db.prepare('SELECT id FROM applications WHERE job_id = ?').get(id).id;
}

test('review sync orders new posts and moves existing drafts into Held or out of the list', () => {
  try {
    const older = addDraft(1000001, '2026-11-01T12:00:00.000Z');
    const newer = addDraft(1000002, '2026-11-02T12:00:00.000Z');
    let snapshot = reviewSnapshot(false);
    assert.deepEqual(snapshot.groups.std.ids, [newer, older]);
    assert.deepEqual(snapshot.groups.fix.ids, []);
    const known = Object.fromEntries(snapshot.items.map(item => [item.id, /data-version="([^"]+)"/.exec(item.html)[1]]));
    assert.equal(reviewSnapshot(false, known).items.length, 0);

    updateApp(older, { status: 'held', hold_kind: 'repost', hold_reason: 'Review before sending' });
    snapshot = reviewSnapshot(false, known);
    assert.deepEqual(snapshot.groups.std.ids, [newer]);
    assert.deepEqual(snapshot.groups.fix.ids, [older]);
    assert.deepEqual(snapshot.items.map(item => item.id), [older]);
    assert.match(snapshot.items.find(item => item.id === older).html, /data-status="held"/);

    updateApp(newer, { status: 'queued' });
    snapshot = reviewSnapshot(false);
    assert.deepEqual(snapshot.groups.std.ids, []);

    updateApp(newer, { status: 'held', hold_kind: 'weekly_cap', hold_reason: 'Review before sending' });
    snapshot = reviewSnapshot(false);
    assert.deepEqual(snapshot.groups.fix.ids, [newer, older]);

    const latest = addDraft(1000003, '2026-11-03T12:00:00.000Z');
    snapshot = reviewSnapshot(false);
    assert.deepEqual(snapshot.groups.std.ids, [latest]);
  } finally {
    db.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});
