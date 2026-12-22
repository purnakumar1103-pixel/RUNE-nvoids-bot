// Compare matcher strategies against explicitly confirmed dashboard choices.
// Run with: npm run benchmark:matching
import { db } from './db.js';

const labels = db.prepare(`SELECT job_id, job_title, expected_folder, legacy_ranking_json, evidence_ranking_json
  FROM resume_match_feedback ORDER BY id`).all();

async function evaluate(strategy) {
  let top1 = 0, top3 = 0, reciprocalRank = 0, scored = 0;
  for (const label of labels) {
    const ranking = JSON.parse(strategy === 'legacy' ? label.legacy_ranking_json : label.evidence_ranking_json);
    const index = ranking.findIndex(row => String(row.folder) === String(label.expected_folder));
    if (index < 0) continue;
    scored++;
    if (index === 0) top1++;
    if (index < 3) top3++;
    reciprocalRank += 1 / (index + 1);
  }
  return {
    labeled: labels.length,
    comparable: scored,
    top1_accuracy: scored ? Number((top1 / scored).toFixed(3)) : null,
    top3_accuracy: scored ? Number((top3 / scored).toFixed(3)) : null,
    mean_reciprocal_rank: scored ? Number((reciprocalRank / scored).toFixed(3)) : null,
  };
}

try {
  if (!labels.length) {
    console.log('No confirmed resume-match labels yet. In Review or Manual, choose the resume you believe is right and click “Confirm this is the right resume.”');
  } else {
    const legacy = await evaluate('legacy');
    const evidence = await evaluate('evidence');
    const delta = key => legacy[key] === null || evidence[key] === null
      ? null : Number((evidence[key] - legacy[key]).toFixed(3));
    console.log(JSON.stringify({ feedback_samples: labels.length, legacy, evidence, evidence_minus_legacy: {
      top1_accuracy: delta('top1_accuracy'), top3_accuracy: delta('top3_accuracy'),
      mean_reciprocal_rank: delta('mean_reciprocal_rank'),
    } }, null, 2));
  }
} finally {
  db.close();
}
