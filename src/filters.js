// Which nvoids postings get a draft. Three tiers, checked in this order:
//   1. SKIP   (EXCLUDE_TITLE, EXCLUDE)  — never drafted; the reason is logged under "All scraped".
//   2. KEEP   Java / Spring roles with clear stack evidence.
//   3. FLAG   (FLAGS) — still drafted, but the draft shows a warning so you read it before approving.
// Every entry is a case-insensitive regex.

// ── 1a. Skip if the TITLE matches ────────────────────────────────────────────
import { cleanJd } from './matcher.js';
import { db } from './db.js';

const EXCLUDE_TITLE = [
  /^\W*(?:updated\s+)?(?:resume|profile|cv)s?\s+(?:of|for)\b/i, // "Resume of …" = a consultant being marketed
  /\b(?:looking\s+for|open\s+to|seeking)\s+(?:a\s+)?(?:new\s+)?(?:project(?!\s+(?:manag|coordinat|lead|engineer|analyst|admin|director|owner|control|plan|office|portfolio|scheduler))s?|opportunit(?:y|ies)|assignment)s?\b/i,
  /\bin\s+response\s+(?:of|to)\s+your\b/i,
  /^\W*application\s*:/i,
  /\bbench\b/i, /consultants? available/i, /candidates? available/i, /available (?:consultants?|candidates?)/i,
  // not engineering roles, even when the JD name-drops an AI stack
  /business analyst/i, /product (?:manager|analyst)/i, /(?:project|program) manager/i, /scrum master/i,
  /\bqa\b/i, /\btester\b/i, /\bsdet\b/i, /\bdesigner\b/i, /\bintern(?:ship)?\b/i, /test manager/i,
  /marketing\s+(?:specialist|manager|coordinator|associate)/i, /enablement coach/i, /\bpayroll\b/i,
  // package-specific roles (title only: a JD that merely integrates with SAP etc. is fine)
  /\bsap\b/i, /\bmainframes?\b/i, /\bcobol\b/i, /\bsalesforce\b/i, /\bpeoplesoft\b/i, /\bworkday\b/i,
  /\bservicenow\b/i, /\bguidewire\b/i, /\baem\b/i,
  // site ads
  /resumes? for just/i, /hrtech offerings/i, /job board software/i,
];

// ── 1b. Skip if the TITLE or JD matches ───────────────────────────────────────
const EXCLUDE = [
  // W2 / no C2C (you are doing C2C)
  /\bw-?2\s*only\b/i, /\bonly\s*w-?2\b/i, /\bw-?2 requirements?\b/i, /\bmust be w-?2\b/i, /\bw-?2 preferred\b/i,
  /\bw-?2 candidates\b/i, /\brequires w-?2\b/i, /\bw-?2\b role/i, /\bw-?2\b contract/i,
  /\bno\s*c-?2-?c\b/i, /\bc-?2-?c (?:is )?not (?:allowed|accepted|open|possible|considered)\b/i,
  /\bnot (?:open|accepting) (?:to|for) c-?2-?c\b/i, /\bno\s*corp[- ]to[- ]corp\b/i, /\bno\s*third[- ]part(?:y|ies)\b/i,
  /\bc2h only\b/i, /\bonly c2h\b/i, /\bcontract-?to-?hire only\b/i,
  // citizenship / visa / clearance
  /\b(?:usc|us citizens?|citizens?|gc)(?: and| or|\/|,)? ?(?:usc|gc|ead)? only\b/i, /\bgreen card only\b/i,
  /\bgc\/?usc only\b/i, /\bonly gc\/?usc\b/i, /\bno h-?1b\b/i, /\bh-?1b (?:is )?not\b/i,
  /\bnot (?:open|accepting) (?:to|for) h-?1b\b/i, /\bts\/sci\b/i, /\bsecret clearance\b/i, /\bclearance required\b/i,
  // clear consultant-marketing posts (someone advertising a candidate, not a job)
  /\b(?:i|we) have an? [^.\n]{0,80}consultants? (?:is |are )?available\b/i,
  /resume\s+of\s+(?:my|our)\s+(?:consultants?|candidates?)\b/i,
  /\b(?:attach\w*|attaching|find|sharing|shared)\b[^.\n]{0,60}\b(?:resume|profile|cv)\b[^.\n]{0,30}\b(?:of|for)\s+(?:my|our|one\s+of\s+my)\s+(?:consultants?|candidates?)\b/i,
  /\bmy\s+(?:consultant|candidate)\s+(?:is|was|has|have|who|having|ready|available|can|would)\b/i,
  /\bmy\s+(?:consultant|candidate)'?s?\s+(?:resume|profile)\b/i,
  /\bdetails\s+of\s+my\s+(?:consultants?|candidates?)\b/i, /\bconsultant\s+submission\s+details\b/i,
  /\bavailable\s+for\s+(?:c2c|w2|contract|new)\s+opportunit/i,
];
// A candidate sheet: a "Name:" line followed later by Relocation / Visa / PP number / DOB lines.
const CANDIDATE_SHEET = /^\W*name\s*[:\-][\s\S]{0,1500}?^\W*(?:relocation|visa(?:\s*status)?|pp\s*(?:number|no)|dob)\s*[:\-]/im;
// Vendor-forwarded candidate profiles are not job openings. These labels and phrases are
// strong profile signals and avoid relying only on a person's name in the posting title.
const CANDIDATE_MARKETING = [
  /^\s*candidate\s+name\s*[:\-]\s*\S/im,
  /\bdear\s+vendors?\b[\s\S]{0,500}\b(?:candidate|consultant)\s+details?\b/i,
  /\bplease find below\b[\s\S]{0,160}\b(?:candidate|consultant)\s+details?\b/i,
  /\b(?:please find|sharing|submitting)\b[^\n]{0,100}\b(?:candidate|consultant)\s+(?:profile|resume|cv)\b/i,
  /\b(?:candidate|consultant)\s+(?:available|hotlist)\b[^\n]{0,120}\b(?:c2c|w2|resume|profile|submission)\b/i,
];

// Weaker profile clues. These only trigger a warning when paired with a Gmail sender; none
// of them is sufficient on its own to discard a possible real job opening.
const CANDIDATE_PROFILE_SIGNALS = [
  /\blinkedin\.com\/in\//i,
  /^\s*total\s+experience\s*[:\-]/im,
  /^\s*current\s+(?:role|title|location)\s*[:\-]/im,
  /^\s*education\s*[:\-]/im,
  /\b(?:please find|attached|sharing)\b[^\n]{0,80}\b(?:my|our|the)?\s*(?:candidate|consultant)?\s*(?:resume|profile|cv)\b/i,
  /^\s*(?:visa\s+status|relocation|work\s+authorization)\s*[:\-]/im,
];

// ── 2. Java / Spring relevance gate ──────────────────────────────────────────
const AI_TITLE = [
  /\bai\b/i, /\ba\.i\./i, /\bai[\s/-]?ml\b/i, /\bml\b/i, /machine[\s-]?learning/i, /deep[\s-]?learning/i, /\bneural\b/i,
  /\bllms?\b/i, /gen(?:erative)?[\s-]?ai/i, /\bgenerative\b/i, /\bagentic\b/i, /\brag\b/i, /prompt engineer/i,
  /foundation model/i, /vector (?:database|search|db)/i, /\bcopilot\b/i, /\bopenai\b/i, /lang(?:chain|graph)/i, /hugging ?face/i,
  /\bmlops\b/i, /\bllmops\b/i, /\baiops\b/i, /sagemaker/i, /\bbedrock\b/i, /vertex ai/i, /azure (?:ai|machine learning|openai)/i,
  /cognitive services/i, /tensorflow|pytorch/i, /data[\s-]?scien/i, /applied[\s-]?scientist/i, /research[\s-]?(?:scientist|engineer)/i,
  /\bnlp\b/i, /natural language/i, /computer vision/i, /speech (?:recognition|ai)|voice ai/i, /conversational ai/i,
  /chat ?bots?/i, /recommend(?:ation|er) (?:system|engine)s?/i, /artificial intelligence/i,
];
// Deeper JD check for AI roles whose headline doesn't say so; needs several distinct hits.
const AI_JD_TERMS = [
  /\bLLMs?\b/i, /large language model/i, /generative ai|\bgenai\b|gen ai/i, /\bRAG\b|retrieval[- ]augmented/i,
  /langchain|llamaindex|langgraph/i, /vector (?:db|database|search|store)|pinecone|weaviate|faiss|chroma|pgvector/i,
  /machine learning/i, /deep learning/i, /pytorch|tensorflow|keras|\bjax\b/i, /hugging ?face|\btransformers\b/i,
  /\bmlops\b|mlflow|kubeflow|sagemaker|vertex ai|azure ml|bedrock|databricks ml/i,
  /fine[- ]?tun/i, /prompt engineering/i, /\bnlp\b|natural language processing/i, /computer vision|\bopencv\b/i,
  /\bagents?\b.*\b(?:ai|llm)|agentic|autogen|crewai/i, /openai|anthropic|claude|gpt-?4|gemini|llama/i,
  /scikit-learn|sklearn|xgboost|lightgbm/i, /model (?:training|serving|deployment|evaluation)/i,
];

// ── 3. Flags: drafted, but with a warning ────────────────────────────────────
const FLAGS = [
  { where: 'any',   re: /\bhot[\s._-]*list\b/i, say: "This post is marked 'hotlist'; it may be a real opening or a consultant profile, so check the description carefully" },
  { where: 'body',  re: /\bbench\s+sales\s+(?:recruiter|executive|manager|specialist|team)\b/i, say: 'Signed by a bench-sales recruiter: may be a consultant profile, not a requirement' },
  { where: 'any',   re: /\(\s*(?:no|need|avoid|only)\s*(?:and|or|,)?\s*\)|\bneed\s+or\b|\bonly\s+or\b|\bavoid\s+and\b/i, say: 'nvoids removed words from this post (a visa/work-authorization restriction may be hidden): read the posting before sending' },
  { where: 'title', re: /\b(?:h4\s*-?\s*ead|gc\s*-?\s*ead|opt|cpt|usc)\b/i, say: 'The title names a work-authorization status (H4 EAD / GC EAD / OPT / CPT / USC): check it fits you' },
  { where: 'any',   re: /only\s+local|locals?\s+only|local\s+(?:candidates?|profiles?)\s+only|must be local/i, say: 'Local candidates only: send only if you are local or can be on site' },
  { where: 'any',   re: /\bw-?2\b/i, say: 'Mentions W2 (not "W2 only"): check that C2C is accepted' },
];

const first = (list, text) => list.find(re => re.test(text));

// Face-to-face interviews: skipped (a remote/video interview for an onsite job is fine).
const F2F = [
  /\bf2f\b/i, /\bface[\s-]*to[\s-]*face\b/i, /\bin[\s-]*person\s+(?:final\s+)?interviews?\b/i,
  /\b(?:on[\s-]?site|onsite)\s+(?:final\s+)?interviews?\b/i, /\binterview(?:s)?\s*(?:will be|is|:)?\s*(?:in[\s-]*person|on[\s-]?site|onsite)\b/i,
];

// Require Java stack evidence. Generic full-stack/backend titles qualify only when the JD
// also names Java, so unrelated React, Python, and Node roles don't pass on title alone.
const JAVA_TITLE = [/\bjava\b/i, /\bj2ee\b/i, /\bspring(?:\s*boot)?\b/i];
const JAVA_ROLE_TITLE = [/\bfull[\s-]?stack\b/i, /\bback[\s-]?end\b/i, /\bmicroservices?\b/i];
// Approval history is strongest for Java developer/backend/full-stack roles. Keep
// secondary tracks visible when Java is only mentioned in the body, but ask for a
// deliberate review instead of silently treating them as equally relevant.
const PREFERENCE_AI_TITLE = [
  /\bai\b/i, /\ba\.i\./i, /\bai[\s/-]?ml\b/i, /\bml\b/i, /machine[\s-]?learning/i,
  /deep[\s-]?learning/i, /\bllms?\b/i, /gen(?:erative)?[\s-]?ai/i, /\bagentic\b/i,
  /\brag\b/i, /\bdata scientist\b/i, /\bapplied scientist\b/i, /\bforward deployed\b/i,
];
const PREFERENCE_CLOUD_TITLE = [
  /\bcloud\b/i, /\bdevops\b/i, /\bsre\b/i, /\bsite reliability\b/i,
  /\bplatform engineer\b/i, /\binfrastructure engineer\b/i, /\baws (?:solution|solutions) architect\b/i,
];
const OTHER_TRACK_TITLE = [
  /\bdata (?:engineer|architect|analyst)\b/i,
  /\b(?:python|golang|go|node\.?js|\.net|c#|ruby|php|rust)\b/i,
  /\b(?:frontend|front-end|ui)\b/i,
];
const HANDS_ON_JAVA_TITLE = /\b(?:developer|engineer|programmer|full[\s-]?stack|back[\s-]?end|microservices?)\b/i;
const JAVA_JD = [
  /\bjava\b/i, /\bj2ee\b|\bjakarta\s+ee\b/i,
  /\bspring\s*(?:boot|framework|mvc|security|cloud|data|webflux)\b/i,
  /\bhibernate\b|\b(?:jpa|jdbc|jvm)\b/i,
  /\b(?:servlet|jsp|tomcat|jboss|wildfly)\b/i,
];

// Vendor blacklist (Vendors tab). A term matches the recruiter's email domain or address, the company
// name, or appears as a phrase in the JD (e.g. "tanisha systems" in a gmail posting's signature).
export function blacklistTerms() {
  try { return db.prepare(`SELECT term FROM vendor_blacklist`).all().map(r => r.term); } catch { return []; }
}
export function blacklistHit(job, terms = blacklistTerms()) {
  if (!terms.length) return '';
  const email = String(job.recruiter_email ?? job.to_email ?? '').toLowerCase();
  const company = String(job.company ?? '').toLowerCase();
  const text = `${job.title ?? ''}\n${job.jd_text ?? ''}`.toLowerCase();
  for (const term of terms) {
    const t = term.toLowerCase().trim();
    if (!t) continue;
    if (t.includes('@') ? email === t : email.split('@')[1]?.includes(t.replace(/^@/, ''))) return term;
    const re = new RegExp(`(?<![a-z0-9])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*')}(?![a-z0-9])`, 'i');
    if (re.test(company) || re.test(text)) return term;
  }
  return '';
}

export function classify(job, blacklist = blacklistTerms()) {
  const title = job.title ?? '';
  const jd = cleanJd(job.jd_text ?? '');   // without nvoids' auto "Keywords:" line, which names AI terms on non-AI posts
  const both = `${title}\n${jd}`;

  const bl = blacklistHit(job, blacklist);
  if (bl) return { keep: false, reason: `blacklisted vendor: ${bl}`, flags: [] };
  const t = first(EXCLUDE_TITLE, title);
  if (t) return { keep: false, reason: `title skip: "${title.match(t)[0].trim()}"`, flags: [] };
  const e = first(EXCLUDE, both);
  if (e) return { keep: false, reason: `skip: "${both.match(e)[0].trim()}"`, flags: [] };
  const f2f = first(F2F, both);
  if (f2f) return { keep: false, reason: `skip: face-to-face interview ("${both.match(f2f)[0].trim()}")`, flags: [] };
  if (CANDIDATE_SHEET.test(jd.slice(0, 4000))) return { keep: false, reason: 'skip: consultant profile sheet, not a job', flags: [] };
  const candidatePost = first(CANDIDATE_MARKETING, jd);
  if (candidatePost) return { keep: false, reason: 'skip: candidate profile marketed to vendors, not a job opening', flags: [] };

  // Only keep Java / Spring roles. A Java-family title is sufficient; a generic full-stack,
  // backend, or microservices title needs at least one Java signal in the JD. Other titles
  // need two separate Java stack signals so incidental mentions don't qualify.
  const javaTitleHit = first(JAVA_TITLE, title);
  const javaRoleTitleHit = first(JAVA_ROLE_TITLE, title);
  const javaJdHits = JAVA_JD.filter(re => re.test(jd)).length;
  const aiTitleHit = first(PREFERENCE_AI_TITLE, title);
  const cloudTitleHit = first(PREFERENCE_CLOUD_TITLE, title);
  const otherTrackHit = first(OTHER_TRACK_TITLE, title);
  const mixedRoleHasJavaEvidence = javaRoleTitleHit && javaJdHits >= 2 && /\bjava\b/i.test(jd);

  // Use the title to distinguish Java development jobs from unrelated roles that only
  // mention Java somewhere in a long JD. Mixed Java full-stack roles remain eligible
  // when the JD has multiple concrete Java-stack signals.
  if (/\barchitect\b/i.test(title) && !HANDS_ON_JAVA_TITLE.test(title)) {
    return { keep: false, reason: 'non-target role: architect title without a hands-on Java developer/engineer signal', flags: [] };
  }
  if (aiTitleHit && !javaTitleHit && !mixedRoleHasJavaEvidence) {
    return { keep: false, reason: `non-target role: AI/ML-focused title without a clear Java development match ("${title.match(aiTitleHit)[0].trim()}")`, flags: [] };
  }
  if (cloudTitleHit && !javaTitleHit && !mixedRoleHasJavaEvidence) {
    return { keep: false, reason: `non-target role: cloud/DevOps-focused title without a clear Java development match ("${title.match(cloudTitleHit)[0].trim()}")`, flags: [] };
  }
  if (otherTrackHit && !javaTitleHit && !mixedRoleHasJavaEvidence) {
    return { keep: false, reason: `non-target role: title is focused on another technology ("${title.match(otherTrackHit)[0].trim()}")`, flags: [] };
  }
  let reason = '';
  if (javaTitleHit) reason = `Java role ("${title.match(javaTitleHit)[0].trim()}")`;
  else if (javaRoleTitleHit && javaJdHits >= 1) reason = `Java stack role ("${title.match(javaRoleTitleHit)[0].trim()}", ${javaJdHits} Java stack signal${javaJdHits === 1 ? '' : 's'} in JD)`;
  else if (javaJdHits >= 2) reason = `Java stack JD (${javaJdHits} Java stack signals)`;
  else return { keep: false, reason: 'not a Java / Spring role', flags: [] };

  const flags = FLAGS.filter(f => {
    const text = f.where === 'title' ? title : f.where === 'body' ? jd : both;
    return f.re.test(text);
  }).map(f => f.say);
  const javaTitle = first(JAVA_TITLE, title);
  if (/\barchitect\b/i.test(title)) {
    flags.push('Preference check: your history is strongly tilted toward Java developer roles (4 of 42 architect-title jobs were sent). Confirm this is hands-on Java development before approving.');
  }
  if (!javaTitle && first(PREFERENCE_AI_TITLE, title)) {
    flags.push('Preference check: your history favors Java development over AI/ML-only roles. Confirm Java is a core requirement here, not just a JD mention.');
  }
  if (!javaTitle && first(PREFERENCE_CLOUD_TITLE, title)) {
    flags.push('Preference check: your history favors Java development over cloud/DevOps-only roles. Confirm Java development is the main job before approving.');
  }
  if (!javaTitle && otherTrackHit && mixedRoleHasJavaEvidence) {
    flags.push('Mixed-stack preference check: this title names another technology. Confirm Java/Spring is the main stack in the job description.');
  }
  const gmailRecruiter = /@gmail\.com$/i.test(String(job.recruiter_email ?? '').trim());
  const profileSignalCount = CANDIDATE_PROFILE_SIGNALS.filter(re => re.test(jd)).length;
  if (gmailRecruiter && profileSignalCount >= 2) {
    flags.push(`Possible candidate profile: Gmail sender plus ${profileSignalCount} profile signals in the description; review before approving`);
  }
  return { keep: true, reason, flags };
}

// Ads on the listing — skip without fetching the detail page.
export function isAdvert(row) {
  return /resumes? for just|hrtech offerings|job board software/i.test(row.title);
}
