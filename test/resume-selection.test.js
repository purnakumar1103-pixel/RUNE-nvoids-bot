import test from 'node:test';
import assert from 'node:assert/strict';
import { pickNearTie, titleLaneHits } from '../src/resume-selection.js';

test('named resumes inherit title matches from their technical filename terms', () => {
  const title = 'Senior Java Full Stack Developer on GCP';
  assert.ok(titleLaneHits('AK_JavaFullStackDeveloper_10142026_v2', title) > titleLaneHits('AK_JavaBackend_11102026', title));
  assert.ok(titleLaneHits('AK_JavaGCP_08192026', title) > titleLaneHits('AK_JavaBackend_11102026', title));
});

test('configured lanes still control legacy numbered folders', () => {
  assert.equal(titleLaneHits('5', 'Senior Java Full Stack Developer', ['java full stack', 'react']), 1);
  assert.equal(titleLaneHits('5', 'Senior Java Full Stack Developer'), 0);
});

test('a title-specific resume wins a near tie even when semantic similarity is lower', () => {
  const generic = { folder: 'generic', final: 85, lane: 0, semantic: 95 };
  const specialist = { folder: 'specialist', final: 83, lane: 2, semantic: 50 };
  const result = pickNearTie([generic, specialist], 3);
  assert.equal(result.chosen, specialist);
  assert.match(result.reason, /title lane/);
});

test('title lanes cannot overrule a clear score lead', () => {
  const leader = { folder: 'leader', final: 85, lane: 0, semantic: 50 };
  const specialist = { folder: 'specialist', final: 80, lane: 3, semantic: 95 };
  assert.equal(pickNearTie([leader, specialist], 3).chosen, leader);
});

test('semantic similarity breaks near ties when title lanes are equal', () => {
  const leader = { folder: 'leader', final: 85, lane: 1, semantic: 50 };
  const related = { folder: 'related', final: 83, lane: 1, semantic: 70 };
  const result = pickNearTie([leader, related], 3);
  assert.equal(result.chosen, related);
  assert.match(result.reason, /AI similarity/);
});
