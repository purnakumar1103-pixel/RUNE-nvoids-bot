// RUNE dashboard — everything that draws a page. server.js only routes requests here.
//
// Layout (standard app-shell / master-detail dashboard):
//   header  — logo, top tabs, search, controls
//   kpis    — one compact strip: sent today/cap · week/total · new + waiting · queued/held/failed · next send
//   work    — fills the rest of the window; never scrolls as a page. Lists and panes scroll inside.
//     Review / Manual: a list bar on the left (New postings → Needs fixing → Standard), the chosen draft in
//     the work area, JD under the email, Approve/Skip pinned to the bottom. Keyboard: j/k ↑/↓ move,
//     a approve, s skip, r re-match, x select, / filter.
// Theme: teal, hot pink, ink black, and coral.
import { config, emailConfigured, dailyCap, ROOT } from './config.js';
import { db, getState } from './db.js';
import { ccFor, getCcEmails, getCcContacts, HISTORY_PATH } from './email.js';
import { listResumeFiles, resumeLabel, resumeSkillSections } from './resumes.js';
import { draftWarnings, lockFor, lockLabel, parseVendor, todaysFolder, weeklyCount } from './rules.js';
import { isPriority, queueStatus, queuedInOrder } from './mailer.js';
import { breakerState } from './pipeline.js';
import { VENDOR_STATUSES, rematchStatus } from './actions.js';
import { blacklistTerms, classify } from './filters.js';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// ── Theme ─────────────────────────────────────────────────────────────────────

const CSS = `
:root{--bg:#07110f;--card:rgba(8,20,18,.86);--card-solid:#0a1715;--ink:#eafaf5;--muted:#8fb8ad;--line:#1f3d37;
  --accent:#ff3d7f;--accent2:#2ec4a0;--coral:#ff7b6b;--ok:#2ee6a8;--warn:#ff9f6b;--bad:#ff4d6d;
  --glow:0 0 0 1px rgba(255,61,127,.55),0 6px 22px rgba(255,61,127,.28);--glow2:0 0 0 1px rgba(46,196,160,.55),0 6px 20px rgba(46,196,160,.22);
  --field:rgba(3,10,9,.85);
  --head:'Orbitron','Segoe UI',sans-serif;--body:'Inter','Segoe UI',system-ui,sans-serif}
*{box-sizing:border-box}
html,body{height:100%}
body{margin:0;font:13.5px/1.5 var(--body);color:var(--ink);background:var(--bg);display:flex;flex-direction:column;overflow:hidden}
h1,h2,h3,.logo,.tabs a,.kpi span,.group,th,label,.badge{font-family:var(--head)}
a{color:var(--accent2);transition:color .15s}a:hover{color:var(--accent)}

/* header */
header{flex:none;display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px;padding:8px 16px;background:rgba(5,13,12,.94);border-bottom:2px solid var(--accent);backdrop-filter:blur(8px);animation:drop .45s cubic-bezier(.2,1.4,.4,1) both}
.logo{font-size:19px;font-weight:700;letter-spacing:.18em;color:var(--accent);display:inline-block;animation:glitch-idle 6s steps(1) infinite}
.logo:hover{animation:boom .5s cubic-bezier(.2,1.6,.4,1),glitch .35s steps(2) 2}
/* tabs never shrink into the search box: when the row is full, the header wraps instead */
.tabs{display:flex;gap:0;flex:none;max-width:100%;overflow-x:auto;scrollbar-width:none}.tabs::-webkit-scrollbar{display:none}
.tabs a{position:relative;padding:6px 8px;font-size:10.5px;white-space:nowrap;letter-spacing:.08em;text-transform:uppercase;text-decoration:none;color:var(--accent2);border-radius:6px;transition:color .15s,background .15s}
.tabs a::after{content:"";position:absolute;left:10px;right:10px;bottom:2px;height:2px;background:var(--accent);transform:scaleX(0);transform-origin:left;transition:transform .22s cubic-bezier(.2,1.4,.4,1)}
.tabs a:hover{color:var(--ink);background:rgba(46,196,160,.08)}.tabs a:hover::after,.tabs a.on::after{transform:scaleX(1)}.tabs a.on{color:var(--ink)}
.tabs a b{font-family:var(--body);font-size:10px;margin-left:4px;padding:0 5px;border-radius:8px;background:var(--accent);color:#fff}
/* search + controls travel together: beside the tabs when there is room, otherwise a full-width row of their own */
.hright{display:flex;align-items:center;gap:12px;flex:1 1 560px;min-width:0}
.search{display:flex;gap:6px;flex:1 1 200px;min-width:160px;max-width:420px}
.ctrl{display:flex;gap:6px;flex:none;align-items:center;margin-left:auto}
/* KPI strip */
.kpis{flex:none;display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:10px;padding:10px 16px;background:rgba(5,13,12,.6);border-bottom:1px solid var(--line)}
.kpi{position:relative;overflow:hidden;padding:8px 12px;border:1px solid var(--line);border-radius:10px;background:var(--card);text-decoration:none;color:var(--ink);
  transition:transform .18s cubic-bezier(.2,1.5,.4,1),box-shadow .18s,border-color .18s;animation:pop .4s cubic-bezier(.2,1.35,.4,1) both}
.kpi::before{content:"";position:absolute;left:0;top:0;bottom:0;width:3px;background:var(--accent2)}
.kpi:hover{transform:translateY(-2px);border-color:var(--accent);box-shadow:var(--glow)}
.kpi::after{content:"";position:absolute;top:0;bottom:0;left:-60%;width:40%;pointer-events:none;background:linear-gradient(100deg,transparent,rgba(255,255,255,.14),transparent);transform:skewX(-18deg)}
.kpi:hover::after{animation:sweep .6s ease-out}
.kpi span{display:block;font-size:9px;color:var(--muted);letter-spacing:.13em;text-transform:uppercase}
.kpi b{font-family:var(--head);font-size:19px;font-variant-numeric:tabular-nums}.kpi small{color:var(--muted);font-size:12px;margin:0 3px}
.kpi.bad::before{background:var(--bad)}.kpi.hot::before{background:var(--accent)}
.kpi:nth-child(2){animation-delay:.04s}.kpi:nth-child(3){animation-delay:.08s}.kpi:nth-child(4){animation-delay:.12s}.kpi:nth-child(5){animation-delay:.16s}

/* work area */
main{flex:1;min-height:0;display:flex}
.page{flex:1;overflow:auto;padding:16px 18px 30px}
@media (min-width:1280px){.page.narrow{max-width:min(1150px,calc(100vw - 56.25vh - 40px))}}
.split{flex:1;min-height:0;display:grid;grid-template-columns:minmax(300px,380px) 1fr}
@media (min-width:1500px){.split{grid-template-columns:400px minmax(0,calc(100vw - 400px - 56.25vh + 60px)) 1fr}}
.listbar{min-height:0;display:flex;flex-direction:column;border-right:1px solid var(--line);background:rgba(5,13,12,.88);}
.listtools{flex:none;padding:10px;border-bottom:1px solid var(--line);display:flex;flex-direction:column;gap:8px}
.listtools .rowx{display:flex;gap:6px;align-items:center}
.list{flex:1;overflow-y:auto;overflow-x:hidden;padding:4px 0 20px}
.group{position:sticky;top:0;z-index:1;padding:8px 12px 6px;font-size:10px;letter-spacing:.16em;text-transform:uppercase;color:var(--accent2);background:rgba(5,13,12,.97);display:flex;justify-content:space-between}
.group.hot{color:var(--accent)}.item.pop{animation:popin .6s ease-out}@keyframes popin{from{opacity:0;transform:translateX(-14px);background:rgba(255,62,165,.25)}to{opacity:1;transform:none}}.group.fix{color:var(--warn)}
.item{display:grid;grid-template-columns:18px minmax(0,1fr) minmax(0,38%);gap:8px;align-items:center;padding:8px 12px;border-left:3px solid transparent;cursor:pointer;outline:none;
  transition:background .12s,border-color .12s,transform .12s,opacity .35s;animation:slide .3s both}
.item:hover{background:rgba(46,196,160,.07)}.item.active{background:rgba(255,61,127,.12);border-left-color:var(--accent)}
.item:focus-visible{box-shadow:inset 0 0 0 1px var(--accent2)}
.item.hot{border-left-color:rgba(255,61,127,.55)}.item.fix{border-left-color:rgba(255,159,107,.6)}
.item.gone{animation:none;opacity:.35;pointer-events:none}
.it-title{min-width:0;color:var(--ink);font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.it-sub{font-size:11.5px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.it-state{color:var(--accent2);font-weight:600;text-transform:uppercase}
.it-score{min-width:0;max-width:100%;overflow:hidden;text-align:right;font-family:var(--head);font-size:13px;color:var(--accent2)}.it-score small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--body);font-size:10.5px;color:var(--muted)}
.item input{accent-color:var(--accent);margin:0}
.bulk{display:none;gap:6px;align-items:center;font-size:12px;color:var(--muted)}.bulk.on{display:flex}
.pane{min-height:0;overflow:hidden;display:flex;flex-direction:column;background:rgba(7,17,15,.86)}
.empty{margin:auto;text-align:center;color:var(--muted);max-width:420px;padding:30px}.empty h3{color:var(--ink);letter-spacing:.06em}
.pane.idle{cursor:default}
.pane.idle .empty{padding:14px 18px;border:1px solid var(--line);border-radius:12px;background:rgba(5,13,12,.82);max-width:360px}
kbd{font:11px ui-monospace,Consolas,monospace;padding:1px 6px;border:1px solid var(--line);border-bottom-width:2px;border-radius:4px;color:var(--ink)}

/* draft view */
.draft{flex:1;min-height:0;display:flex;flex-direction:column;animation:pop .3s cubic-bezier(.2,1.35,.4,1) both}
.draft-head{flex:none;padding:14px 18px 10px;border-bottom:1px solid var(--line)}
.draft-head h3{margin:0 0 4px;font-size:15px;letter-spacing:.03em}.draft-head h3 a{color:var(--ink);text-decoration:none}.draft-head h3 a:hover{color:var(--accent)}
.draft-body{flex:1;min-height:0;overflow:auto;padding:12px 18px}
.draft-actions{flex:none;display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:10px 18px;border-top:1px solid var(--line);background:rgba(5,13,12,.95)}
.draft-actions .msg{margin-left:auto;font-size:12.5px}
.meta{color:var(--muted);font-size:12.5px}
.warn{color:var(--warn);margin:3px 0;font-size:12.5px}.err{color:var(--bad);font-weight:600}.ok{color:var(--ok)}.bad{color:var(--bad)}
label{display:block;font-size:10px;color:var(--muted);margin:10px 0 3px;text-transform:uppercase;letter-spacing:.1em}
input,select,textarea{width:100%;font:inherit;padding:7px 10px;border:1px solid var(--line);border-radius:8px;background:var(--field);color:var(--ink);outline:none;transition:border-color .15s,box-shadow .15s}
input[type=checkbox]{width:auto}
input:hover,select:hover,textarea:hover{border-color:var(--accent2)}input:focus,select:focus,textarea:focus{border-color:var(--accent);box-shadow:var(--glow)}
textarea{min-height:210px;resize:vertical}
pre{white-space:pre-wrap;font:12.5px/1.45 ui-monospace,'Cascadia Code',Consolas,monospace;background:var(--field);border:1px solid var(--line);padding:10px;border-radius:8px;margin:0}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:14px}
.kw{font-size:12px;color:var(--muted);margin-top:10px;padding:9px 10px;border:1px solid var(--line);border-radius:8px;background:rgba(5,13,12,.42)}.kw span{display:inline-block;padding:1px 8px;margin:2px;border-radius:4px;border:1px solid var(--line);animation:chip .35s cubic-bezier(.2,1.6,.4,1) both}
.kw .m{border-color:var(--accent2);color:var(--accent2)}
.resume-skill-sections{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px;margin-top:5px}.resume-skill-group{min-width:0;padding:5px 6px;border:1px solid var(--line);border-radius:6px}.resume-skill-group b{display:block;color:var(--ink);font-size:11px;margin-bottom:2px}.resume-skill-group .m{padding:1px 6px;margin:1px;font-size:11px}
.resume-search{margin:3px 0 5px}.resume-search-count{margin:0 0 4px}
.resume-preview-row{display:flex;gap:8px;align-items:center;margin-top:7px}.resume-preview-dialog{width:min(1000px,94vw);height:min(900px,92vh);padding:0;border:1px solid var(--line);border-radius:12px;background:var(--card-solid);color:var(--ink);box-shadow:0 20px 80px #000a}
.resume-preview-dialog::backdrop{background:rgba(0,0,0,.76);backdrop-filter:blur(3px)}.resume-preview-head{height:48px;padding:8px 12px;display:flex;align-items:center;gap:10px;border-bottom:1px solid var(--line)}
.resume-preview-head strong{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.resume-preview-frame{display:block;width:100%;height:calc(100% - 48px);border:0;background:#e8eceb}
.resume-feedback{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:8px 0 12px}.match-evidence{margin-top:8px}.match-evidence summary{color:var(--accent2);cursor:pointer}.match-evidence ul{padding-left:20px;margin:6px 0}.match-evidence li{margin:4px 0}.match-evidence b{color:var(--ink)}
.cc-picker details{margin-top:6px;border:1px solid var(--line);border-radius:8px;background:var(--field)}
.cc-picker summary{padding:7px 10px;color:var(--accent2);cursor:pointer;font-size:12px}
.cc-picker details[open] summary{border-bottom:1px solid var(--line)}
.cc-options{max-height:180px;overflow:auto;padding:5px 9px}
.cc-option{display:flex;align-items:center;gap:8px;padding:3px 0}
.cc-option label{flex:1;display:flex;align-items:center;gap:8px;min-width:0;margin:0;font:12px var(--body);text-transform:none;letter-spacing:normal;overflow-wrap:anywhere;cursor:pointer}
.cc-option button{flex:none;padding:1px 6px}
.cc-add{display:flex;gap:6px;padding:8px 9px;border-top:1px solid var(--line)}
.cc-add input{min-width:0}.cc-add button{flex:none}
.cc-picker [data-cc-message]{display:block;padding:0 9px 7px}
.badge{display:inline-block;padding:2px 8px;border-radius:3px;font-size:9.5px;font-weight:700;letter-spacing:.1em;border:1px solid currentColor;vertical-align:middle}
.badge.hot{background:var(--accent);border-color:var(--accent);color:#fff;animation:pulse 1.8s ease-in-out infinite}
.jd{margin-top:14px}.jd h4{margin:0 0 6px;font:600 10px var(--head);letter-spacing:.14em;color:var(--accent2);text-transform:uppercase}

/* buttons */
button{font:inherit;font-size:12.5px;font-weight:600;padding:6px 13px;border-radius:8px;border:1.5px solid var(--accent2);background:transparent;color:var(--accent2);cursor:pointer;position:relative;
  transition:transform .14s cubic-bezier(.2,1.6,.4,1),box-shadow .15s,background .15s,color .15s;white-space:nowrap}
button:hover{transform:translateY(-2px);box-shadow:var(--glow2);background:var(--accent2);color:#04110e}button:active{transform:scale(.94)}
button.primary{border-color:var(--accent);background:var(--accent);color:#fff}button.primary:hover{background:#ff5a93;border-color:#ff5a93;box-shadow:var(--glow);color:#fff}
button.primary::after{content:"";position:absolute;inset:-3px;border-radius:10px;border:2px solid var(--accent);opacity:0;pointer-events:none}button.primary:hover::after{animation:ring .55s ease-out}
button.small{font-size:11.5px;padding:4px 9px}button:disabled{opacity:.5;cursor:wait;transform:none}
button.danger{border-color:var(--bad);color:var(--bad)}button.danger:hover{background:var(--bad);border-color:var(--bad);color:#fff;box-shadow:0 6px 20px rgba(255,77,109,.3)}
.rm-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}

/* panels / tables (Overview, Sent, Vendors, Logs, Health) */
.grid{display:grid;gap:14px}
.g3{grid-template-columns:repeat(3,minmax(0,1fr))}.g2{grid-template-columns:repeat(2,minmax(0,1fr))}
.panel{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px 16px;min-height:0;display:flex;flex-direction:column;
  transition:border-color .18s,box-shadow .18s;animation:pop .42s cubic-bezier(.2,1.35,.4,1) both}
.panel:hover{border-color:rgba(46,196,160,.5)}
.panel h3{margin:0 0 10px;font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:var(--accent2);display:flex;align-items:center;gap:8px}
.panel h3::before{content:"";width:14px;height:3px;background:var(--accent);border-radius:2px}
.panel .scroll{overflow:auto;min-height:0}
.panel:nth-child(2){animation-delay:.05s}.panel:nth-child(3){animation-delay:.1s}.panel:nth-child(4){animation-delay:.15s}.panel:nth-child(5){animation-delay:.2s}.panel:nth-child(6){animation-delay:.25s}
.fill{height:100%;min-height:0}
.big{font-family:var(--head);font-size:38px;color:var(--accent);letter-spacing:.04em;line-height:1.1}
table{width:100%;border-collapse:separate;border-spacing:0;font-size:12.5px}
th{position:sticky;top:0;z-index:1;font-size:9.5px;letter-spacing:.12em;text-transform:uppercase;color:var(--accent2);background:var(--card-solid);text-align:left}
th,td{border-bottom:1px solid var(--line);padding:7px 9px;vertical-align:top}tr td{transition:background .12s}tr:hover td{background:rgba(255,61,127,.06)}
.pill{display:inline-block;padding:1px 8px;border-radius:10px;font-size:11px;border:1px solid currentColor}
.pill.rtr{color:var(--accent2)}.pill.submitted{color:#9fd3ff}.pill.interview{color:var(--accent)}.pill.offer,.pill.placed{color:var(--ok)}.pill.not_interested{color:var(--muted)}
.subtabs{display:flex;gap:6px;margin-bottom:12px}.subtabs a{padding:5px 12px;border:1px solid var(--line);border-radius:16px;text-decoration:none;font-size:12px}.subtabs a.on{border-color:var(--accent);color:var(--ink)}
.check{display:flex;gap:10px;align-items:flex-start;padding:7px 0;border-bottom:1px solid var(--line)}.check:last-child{border:0}
.check i{font-style:normal;width:20px;text-align:center}.check b{display:block}

/* motion */
@keyframes pop{0%{opacity:0;transform:translateY(12px) scale(.97)}60%{opacity:1;transform:translateY(-2px) scale(1.005)}100%{opacity:1;transform:none}}
@keyframes slide{from{opacity:0;transform:translateX(-10px)}to{opacity:1;transform:none}}
@keyframes drop{from{opacity:0;transform:translateY(-100%)}to{opacity:1;transform:none}}
@keyframes boom{0%{transform:scale(1)}35%{transform:scale(1.16) rotate(-3deg)}65%{transform:scale(.96) rotate(1deg)}100%{transform:scale(1)}}
@keyframes pulse{0%,100%{box-shadow:0 0 0 0 rgba(255,61,127,.45)}50%{box-shadow:0 0 0 6px rgba(255,61,127,0)}}
@keyframes glitch{0%{text-shadow:2px 0 var(--accent2),-2px 0 var(--accent);transform:translate(0)}50%{text-shadow:-3px 0 var(--accent2),3px 0 var(--accent);transform:translate(1px,-1px)}100%{text-shadow:none;transform:translate(0)}}
@keyframes glitch-idle{0%,96%,100%{text-shadow:none;transform:none}97%{text-shadow:3px 0 var(--accent2),-3px 0 var(--accent);transform:translateX(2px)}98%{text-shadow:-2px 0 var(--accent2),2px 0 var(--accent);transform:translateX(-2px)}}
@keyframes sweep{from{left:-60%}to{left:130%}}
@keyframes ring{0%{opacity:.9;transform:scale(1)}100%{opacity:0;transform:scale(1.25)}}
@keyframes chip{from{opacity:0;transform:scale(.6)}to{opacity:1;transform:none}}
@media (max-width:1100px){.kpis{grid-template-columns:repeat(3,minmax(0,1fr))}.g3{grid-template-columns:1fr 1fr}.search{flex-basis:220px}}
@media (max-width:820px){.split{grid-template-columns:1fr}.listbar{max-height:40vh}.g3,.g2,.cols,.resume-skill-sections{grid-template-columns:1fr}body{overflow:auto}}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
`;

// ── Client script shared by every page ────────────────────────────────────────

const CLIENT_JS = `
async function post(url, data){
  const r = await fetch(url,{method:'POST',headers:{'Content-Type':'application/json','X-Nvoids-Bot':'1'},body:JSON.stringify(data||{})});
  return r.json();
}
function previewResume(id, button){
  const card = button.closest('.draft');
  const select = card?.querySelector('select[name="resume_folder"]');
  const dialog = card?.querySelector('[data-resume-preview-dialog]');
  if (!select || !dialog) return;
  const option = select.selectedOptions[0];
  dialog.querySelector('[data-resume-preview-title]').textContent = option?.textContent || 'Resume preview';
  dialog.querySelector('iframe').src = '/api/resume-preview/' + encodeURIComponent(id) + '?folder=' + encodeURIComponent(select.value);
  dialog.showModal();
}
function closeResumePreview(button){
  const dialog = button.closest('dialog');
  if (!dialog) return;
  dialog.close();
  dialog.querySelector('iframe').src = 'about:blank';
}
async function recordMatchFeedback(id, button){
  const card = button.closest('.draft');
  const folder = card?.querySelector('select[name="resume_folder"]')?.value;
  const status = card?.querySelector('[data-match-feedback-status]');
  if (!folder || !status) return;
  button.disabled = true;
  status.textContent = 'Saving confirmed match…';
  try {
    const result = await post('/api/match-feedback/' + id, {expected_folder:folder});
    status.textContent = result.ok ? 'Saved as a confirmed match for future benchmarking.' : (result.error || 'Could not save feedback.');
    status.className = result.ok ? 'meta ok' : 'meta bad';
  } catch {
    status.textContent = 'Could not save feedback.';
    status.className = 'meta bad';
  } finally { button.disabled = false; }
}
function ccValues(raw){ return String(raw || '').split(/[;,\\n]/).map(s => s.trim()).filter(Boolean) }
const ccSaveState = new WeakMap();
function queueDraftCcSave(picker){
  const id = picker?.dataset.ccApp;
  if (!id) return;
  let state = ccSaveState.get(picker);
  if (!state) { state = {timer:null, saving:false, pending:false}; ccSaveState.set(picker, state); }
  clearTimeout(state.timer);
  state.timer = setTimeout(async () => {
    if (state.saving) { state.pending = true; return; }
    state.saving = true;
    const input = picker.querySelector('[data-cc-value]');
    const value = input.value;
    const msg = picker.querySelector('[data-cc-message]');
    try {
      const result = await post('/api/draft-cc/' + id, {emails:value});
      if (input.value === value) {
        msg.textContent = result.ok ? 'CC selection saved for this draft.' : result.error;
        msg.className = result.ok ? 'meta ok' : 'meta bad';
      }
    } catch { if (input.value === value) { msg.textContent = 'Could not save this draft’s CC selection.'; msg.className = 'meta bad'; } }
    finally {
      state.saving = false;
      if (state.pending || input.value !== value) { state.pending = false; queueDraftCcSave(picker); }
    }
  }, 300);
}
function syncCcChecks(picker){
  const selected = new Set(ccValues(picker.querySelector('[data-cc-value]').value).map(s => s.toLowerCase()));
  for (const box of picker.querySelectorAll('[data-cc-choice]')) box.checked = selected.has(box.value.toLowerCase());
}
function setCcChoice(picker, address, on){
  const input = picker.querySelector('[data-cc-value]');
  const current = ccValues(input.value).filter(s => on || s.toLowerCase() !== address.toLowerCase());
  if (on && !current.some(s => s.toLowerCase() === address.toLowerCase())) current.push(address);
  input.value = current.join(', ');
  syncCcChecks(picker);
  queueDraftCcSave(picker);
}
function renderCcContacts(contacts){
  for (const picker of document.querySelectorAll('[data-cc-picker]')) {
    const options = picker.querySelector('[data-cc-options]');
    options.replaceChildren();
    if (!contacts.length) { const empty = document.createElement('span'); empty.className = 'meta'; empty.textContent = 'No saved addresses yet.'; options.append(empty); }
    for (const address of contacts) {
      const row = document.createElement('div'); row.className = 'cc-option';
      const label = document.createElement('label');
      const box = document.createElement('input'); box.type = 'checkbox'; box.dataset.ccChoice = ''; box.value = address; box.disabled = picker.dataset.ccDisabled === '1';
      const name = document.createElement('span'); name.textContent = address;
      label.append(box, name);
      const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'small'; remove.dataset.ccRemove = ''; remove.dataset.address = address; remove.title = 'Remove saved address'; remove.textContent = '×'; remove.disabled = picker.dataset.ccDisabled === '1';
      row.append(label, remove); options.append(row);
    }
    syncCcChecks(picker);
  }
}
document.addEventListener('input', e => { if (e.target.matches('[data-cc-value]')) syncCcChecks(e.target.closest('[data-cc-picker]')); });
document.addEventListener('change', e => {
  if (e.target.matches('[data-cc-choice]')) setCcChoice(e.target.closest('[data-cc-picker]'), e.target.value, e.target.checked);
  else if (e.target.matches('[data-cc-value]')) queueDraftCcSave(e.target.closest('[data-cc-picker]'));
});
document.addEventListener('toggle', async e => {
  if (!e.target.matches('[data-cc-picker] details') || !e.target.open) return;
  try { const r = await (await fetch('/api/cc-contacts')).json(); if (r.ok) renderCcContacts(r.contacts); } catch {}
}, true);
document.addEventListener('click', async e => {
  const add = e.target.closest('[data-cc-save]'), remove = e.target.closest('[data-cc-remove]');
  if (!add && !remove) return;
  const picker = e.target.closest('[data-cc-picker]');
  const msg = picker.querySelector('[data-cc-message]');
  const address = add ? picker.querySelector('[data-cc-add]').value.trim() : remove.dataset.address;
  const button = add || remove;
  button.disabled = true;
  try {
    const r = await post(add ? '/api/cc-contacts' : '/api/cc-contacts/remove', {address});
    msg.textContent = r.ok ? (add ? 'Saved and selected for this email.' : 'Removed from saved addresses. This email’s CC field was not changed.') : r.error;
    msg.className = r.ok ? 'meta ok' : 'meta bad';
    if (r.ok) {
      renderCcContacts(r.contacts);
      if (add) { setCcChoice(picker, r.address, true); picker.querySelector('[data-cc-add]').value = ''; }
    }
  } catch { msg.textContent = 'Could not update saved addresses.'; msg.className = 'meta bad'; }
  finally { button.disabled = false; }
});
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.matches('[data-cc-add]')) { e.preventDefault(); e.target.closest('[data-cc-picker]').querySelector('[data-cc-save]').click(); }
});
async function simple(url, data, btn, confirmText){
  if (confirmText && !confirm(confirmText)) return;
  if (btn) btn.disabled = true;
  const j = await post(url, data);
  if (j.ok) location.reload(); else { alert(j.error || 'Failed'); if (btn) btn.disabled = false }
}
async function pollNow(b){ b.disabled = true; b.textContent = 'Checking…'; await post('/api/poll'); location.reload() }
// Re-match runs in the background: Stop ends it after the draft in hand, and the numbers update in place
// (no page reloads, so nothing you have open or typed is lost).
async function stopRematch(b){
  b.disabled = true;
  const j = await post('/api/rematch-stop');
  if (!j.ok) { alert(j.error || 'Failed'); b.disabled = false }
}
function rmLabel(p){
  const n = p.done + '/' + p.total;
  if (p.running) return (p.stopping ? 'Stopping… ' : 'Re-matching… ') + n;
  return (p.stopped ? 'Stopped at ' : 'Re-match done ') + n + (p.changed ? ' · ' + p.changed + ' switched' : '');
}
if (document.querySelector('[data-rm-text]')) {
  const rmTimer = setInterval(async () => {
    try {
      const p = await (await fetch('/api/rematch-progress')).json();
      for (const el of document.querySelectorAll('[data-rm-text]')) el.textContent = rmLabel(p);
      if (!p.running) {
        clearInterval(rmTimer);
        for (const el of document.querySelectorAll('[data-rm-stop]')) el.remove();
        for (const el of document.querySelectorAll('[data-rm-done]')) el.style.display = '';
      }
    } catch {}
  }, 1500);
}
async function testSend(b){
  const resumes = ${JSON.stringify(listResumeFiles().map(r => ({ folder: r.folder, name: r.name })))};
  if (!resumes.length) { alert('No resumes found. Add a .docx resume to your resume folder first.'); return; }
  const choices = resumes.map(r => r.folder + ': ' + r.name).join('\\n');
  const f = prompt('Send a test email to YOUR OWN address. Enter a resume number/name from this list:\\n' + choices, resumes[0].folder); if (!f) return;
  b.disabled = true; const j = await post('/api/test-send',{folder:f}); b.disabled = false;
  alert(j.ok ? 'Test email sent to your own address. Check your inbox.' : 'Failed: ' + j.error);
}
// Live countdown to the next send (header strip and Overview).
function fmtLeft(ms){ const s = Math.max(0, Math.round(ms/1000)); const m = Math.floor(s/60); return m ? m + 'm ' + String(s%60).padStart(2,'0') + 's' : s + 's' }
function tick(){
  const nextAt = Number(document.body.dataset.nextAt || 0);
  for (const el of document.querySelectorAll('[data-countdown]')) {
    if (!nextAt) { el.textContent = el.dataset.idle || '—'; continue }
    const left = nextAt - Date.now();
    el.textContent = left > 0 ? fmtLeft(left) : 'sending…';
  }
}
setInterval(tick, 1000); tick();
async function refreshQueueIndicators(){
  try {
    const summary = await (await fetch('/api/summary')).json();
    if (!summary.queue) return;
    const q = summary.queue;
    const count = document.querySelector('[data-live-queue]');
    if (count) count.textContent = String(q.queued);
    const next = document.querySelector('[data-countdown]');
    if (next) next.dataset.idle = q.queued ? (q.paused ? 'paused' : 'cap reached') : q.waitingLater ? 'scheduled' : 'queue empty';
    document.body.dataset.nextAt = q.paused || q.dryRun ? 0 : (q.nextAt ?? 0);
    const sent = document.querySelector('[data-live-sent]');
    if (sent) sent.textContent = String(q.sentToday);
    const held = document.querySelector('[data-live-held]');
    if (held && summary.held !== undefined) held.textContent = String(summary.held);
    const failed = document.querySelector('[data-live-failed]');
    if (failed && summary.failed !== undefined) failed.textContent = String(summary.failed);
    for (const [selector, value] of [['[data-live-new]', summary.newPostings], ['[data-live-wait]', summary.waiting]]) {
      const el = document.querySelector(selector);
      if (el && value !== undefined) el.textContent = String(value);
    }
    for (const [selector, value] of [['[data-live-review-badge]', summary.pending], ['[data-live-manual-badge]', summary.manual]]) {
      const el = document.querySelector(selector);
      if (el && value !== undefined) { el.textContent = String(value); el.style.display = value ? '' : 'none'; }
    }
    if (summary.pending !== undefined) document.body.dataset.pending = String(summary.pending);
    tick();
  } catch {}

  for (const row of document.querySelectorAll('.item.done-queued')) {
    try {
      const status = await (await fetch('/api/status/' + row.dataset.id)).json();
      const label = row.querySelector('[data-done-label]');
      if (!label || !status.ok || !status.status) continue;
      if (status.status === 'sending') { label.textContent = 'sending'; continue }
      if (status.status !== 'queued' && status.status !== label.textContent) {
        label.textContent = status.status;
        row.classList.remove('done-queued');
        row.classList.add('done-' + status.status);
      }
    } catch {}
  }
}
setInterval(refreshQueueIndicators, 5000);
refreshQueueIndicators();
// KPI numbers count up on load.
addEventListener('DOMContentLoaded', () => {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  for (const b of document.querySelectorAll('.kpi b[data-n]')) {
    const target = Number(b.dataset.n); if (!(target > 0)) continue;
    const t0 = performance.now(), dur = 650;
    const step = (t) => { const p = Math.min(1, (t - t0) / dur); b.textContent = Math.round(target * (1 - Math.pow(1 - p, 3))); if (p < 1) requestAnimationFrame(step) };
    b.textContent = '0'; requestAnimationFrame(step);
  }
});
`;

// Review / Manual: list + work area behaviour.
const REVIEW_JS = `
const list = document.getElementById('list'), pane = document.getElementById('pane'), filter = document.getElementById('filter');
let current = null;
const items = () => [...list.querySelectorAll('.item:not(.gone)')].filter(i => i.style.display !== 'none');
async function openItem(el, focusList){
  if (!el) return;
  for (const i of list.querySelectorAll('.item.active')) i.classList.remove('active');
  el.classList.add('active'); current = el;
  el.scrollIntoView({block:'nearest', inline:'nearest'}); list.scrollLeft = 0;
  if (focusList) el.focus();
  history.replaceState(null, '', location.pathname + '?open=' + el.dataset.id);
  pane.classList.remove('idle');
  pane.innerHTML = '<div class="empty">Loading…</div>';
  let j; try { j = await (await fetch('/api/card/' + el.dataset.id)).json() } catch { j = {html:'<div class="empty">Could not load this draft. Click it again.</div>'} }
  if (current !== el) return;
  pane.innerHTML = j.html || '<div class="empty">Not found.</div>';
}
list.addEventListener('click', e => {
  if (e.target.matches('input[type=checkbox]')) { updateBulk(); return }
  const it = e.target.closest('.item'); if (it) { e.preventDefault(); openItem(it) }
});
function move(d){ const all = items(); if (!all.length) return; let i = all.indexOf(current); i = i < 0 ? 0 : Math.max(0, Math.min(all.length - 1, i + d)); openItem(all[i], true) }
function next(){ const all = items(); const i = all.indexOf(current); return all[i + 1] || all[i - 1] || null }
function markDone(text,id,state='done'){
  const el = [...list.querySelectorAll('.item')].find(row => row.dataset.id === String(id ?? current?.dataset.id));
  if (!el) return;
  const wasCurrent = current === el;
  const n = wasCurrent ? next() : null;
  el.classList.add('gone', 'done-' + state); el.classList.remove('active');
  const sub = el.querySelector('.it-sub');
  if (sub && state !== 'done' && el.dataset.doneState !== state) {
    sub.append(document.createTextNode(' · '));
    const label = document.createElement('span');
    label.className = 'it-state'; label.dataset.doneLabel = ''; label.textContent = state;
    sub.append(label);
    el.dataset.doneState = state;
  }
  if (!wasCurrent) return;
  pane.classList.add('idle');
  pane.innerHTML = '<div class="empty"><h3>' + text + '</h3><p>' + (n ? 'Press <kbd>j</kbd> or click the next post on the left.' : 'That was the last one here.') + '</p></div>';
  current = null; history.replaceState(null, '', location.pathname);
  if (n) openItem(n, true);
}
async function approveCard(id, btn){
  const c = document.getElementById('app-' + id); const data = {};
  for (const el of c.querySelectorAll('[name]')) { if (el.name === 'body') { if (el.value !== el.defaultValue) data.body = el.value } else data[el.name] = el.value }
  btn.disabled = true;
  const j = await post('/api/approve/' + id, data);
  if (j.ok) {
    markDone('✓ Queued — it goes out in turn after the vendor rules are re-checked', id, j.status || 'queued');
    refreshQueueIndicators();
  }
  else { c.querySelector('.msg').innerHTML = '<span class="err"></span>'; c.querySelector('.msg .err').textContent = j.error; btn.disabled = false }
}
async function cardAction(url, id, btn, doneText, confirmText, doneState='done'){
  if (confirmText && !confirm(confirmText)) return;
  if (btn) btn.disabled = true;
  const j = await post(url, {});
  if (!j.ok) { alert(j.error || 'Failed'); if (btn) btn.disabled = false; return }
  if (doneText) markDone(doneText, id, doneState); else openItem(current);
}
async function holdAction(id, decision, btn){
  btn.disabled = true; const j = await post('/api/hold/' + id, {decision});
  if (!j.ok) { alert(j.error); btn.disabled = false; return }
  if (decision === 'to_draft') openItem(current); else markDone('✓ Done — back in the queue', id, 'queued');
}
function renderChangedResumeSkills(container, groups, skills, note, evidence = []) {
  container.replaceChildren();
  const status = document.createElement('i'); status.textContent = note; container.append(status);
  container.append(document.createElement('br'));
  const addChips = (parent, values) => {
    for (const value of values) { const chip = document.createElement('span'); chip.className = 'm'; chip.textContent = value; parent.append(chip); }
  };
  if (!groups.length) {
    container.append(document.createTextNode('In this resume: '));
    if (skills.length) addChips(container, skills); else container.append(document.createTextNode('—'));
  } else {
    const heading = document.createElement('b'); heading.textContent = 'Skills by section:'; container.append(heading);
    const list = document.createElement('div'); list.className = 'resume-skill-sections';
    for (const group of groups) {
      const row = document.createElement('div'); row.className = 'resume-skill-group';
      const title = document.createElement('b'); title.textContent = group.title; row.append(title);
      const chips = document.createElement('div'); addChips(chips, group.skills); row.append(chips);
      list.append(row);
    }
    container.append(list);
  }
  if (evidence.length) {
    const details = document.createElement('details'); details.className = 'match-evidence';
    const summary = document.createElement('summary'); summary.textContent = 'Resume evidence'; details.append(summary);
    const snippets = document.createElement('ul');
    for (const item of evidence.slice(0, 8)) {
      const li = document.createElement('li');
      const label = document.createElement('b'); label.textContent = item.skill + ' · ' + item.strength + ': ';
      li.append(label, document.createTextNode((item.snippets || []).join(' … ')));
      snippets.append(li);
    }
    details.append(snippets); container.append(details);
  }
}
document.addEventListener('change', async e => {
  if (e.target.name !== 'resume_folder') return;
  const card = e.target.closest('.draft');
  const kw = card?.querySelector('.kw');
  if (!kw) return;
  const folder = e.target.value;
  renderChangedResumeSkills(kw, [], [], 'Resume changed. Loading skills by section…');
  try {
    const response = await fetch('/api/resume-sections/' + card.id.slice(4) + '?folder=' + encodeURIComponent(folder));
    const result = await response.json();
    if (e.target.value !== folder) return;
    renderChangedResumeSkills(kw, result.sections ?? [], result.skills ?? [], result.ok
      ? 'Resume changed. If you have not edited the text, it is rewritten for this resume when you approve.'
      : 'Resume changed. Section details are unavailable; matching is unchanged.', result.evidence ?? []);
  } catch {
    if (e.target.value === folder) renderChangedResumeSkills(kw, [], [], 'Resume changed. Section details are unavailable; matching is unchanged.');
  }
});
const resumeOptions = new WeakMap();
document.addEventListener('input', e => {
  const input = e.target.closest('[data-resume-filter]');
  if (!input) return;
  const select = document.getElementById(input.dataset.resumeFilter);
  if (!select) return;
  let all = resumeOptions.get(select);
  if (!all) {
    all = [...select.options].map(o => ({ value: o.value, text: o.textContent, disabled: o.disabled }));
    resumeOptions.set(select, all);
  }
  const q = input.value.trim().toLowerCase();
  const matches = q ? all.filter(o => (o.text + ' ' + o.value).toLowerCase().includes(q)) : all;
  const selected = all.find(o => o.value === select.value);
  const visible = selected && !matches.some(o => o.value === selected.value) ? [selected, ...matches] : matches;
  select.replaceChildren(...visible.map(o => new Option(o.text, o.value, false, false)));
  for (const option of select.options) option.disabled = all.find(o => o.value === option.value)?.disabled ?? false;
  if (selected) select.value = selected.value;
  const count = input.parentElement.querySelector('[data-resume-count]');
  if (count) count.textContent = q ? (matches.length ? matches.length + ' matching resume(s)' : 'No matching resumes') : all.length + ' resume(s) · search by name or folder';
});
// filter
function applyFilter(){
  const q = filter.value.trim().toLowerCase();
  for (const it of list.querySelectorAll('.item')) it.style.display = !q || it.dataset.s.includes(q) ? '' : 'none';
  for (const g of list.querySelectorAll('.group')) {
    let n = 0, el = g.nextElementSibling;
    let overflow = null;
    while (el && !el.classList.contains('group')) {
      if (el.classList.contains('item') && el.style.display !== 'none' && !el.classList.contains('gone')) n++;
      if (el.classList.contains('list-overflow')) overflow = el;
      el = el.nextElementSibling;
    }
    const total = n + (q ? 0 : Number(g.dataset.hidden || 0));
    g.querySelector('b').textContent = total;
    g.style.display = (g.classList.contains('fix') && !total) || (q && !n) ? 'none' : '';
    if (overflow) {
      overflow.style.display = !q && total > 250 ? '' : 'none';
      overflow.textContent = 'Showing the newest 250 of ' + total + '. Use the search box at the top to find older ones.';
    }
  }
}
filter.addEventListener('input', applyFilter);
// bulk
function selected(){ return [...list.querySelectorAll('.item input:checked')].map(c => Number(c.closest('.item').dataset.id)) }
function updateBulk(){ const n = selected().length; const b = document.getElementById('bulk'); b.classList.toggle('on', n > 0); document.getElementById('bulk-n').textContent = n }
async function bulk(action, btn){
  const ids = selected(); if (!ids.length) return;
  if (action === 'skip' && !confirm('Skip ' + ids.length + ' draft(s)?')) return;
  btn.disabled = true; btn.textContent = action === 'rematch' ? 'Re-matching…' : 'Skipping…';
  const j = await post('/api/bulk', {action, ids});
  if (!j.ok) alert(j.error); location.reload();
}
function selectAllShown(on){ for (const it of items()) it.querySelector('input').checked = on; updateBulk() }
// keyboard
document.addEventListener('keydown', e => {
  const t = e.target; const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && t.type !== 'checkbox';
  if (e.key === 'Escape') { if (typing) t.blur(); return }
  if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'j' || e.key === 'ArrowDown') { e.preventDefault(); move(1) }
  else if (e.key === 'k' || e.key === 'ArrowUp') { e.preventDefault(); move(-1) }
  else if (e.key === '/') { e.preventDefault(); filter.focus() }
  else if (e.key === 'x' && current) { const c = current.querySelector('input'); c.checked = !c.checked; updateBulk() }
  else if (e.key === 'a' && current) { const b = pane.querySelector('[data-act=approve]'); if (b) b.click() }
  else if (e.key === 's' && current) { const b = pane.querySelector('[data-act=skip]'); if (b) b.click() }
  else if (e.key === 'r' && current) { const b = pane.querySelector('[data-act=rematch]'); if (b) b.click() }
});
// open from URL (?open=id) or nothing
const want = new URLSearchParams(location.search).get('open');
const start = want && list.querySelector('.item[data-id="' + want + '"]');
if (start) openItem(start);
// Reconcile the visible groups with the database without replacing the open editor.
let syncingReview = false;
async function syncReview(){
  if (syncingReview || document.hidden) return;
  syncingReview = true;
  try {
    const known = Object.fromEntries([...list.querySelectorAll('.item:not(.gone)')].map(it => [it.dataset.id, it.dataset.version]));
    const result = await post('/api/review-sync', {manual: list.dataset.manual === '1', known});
    if (!result.ok) return;
    const changed = new Map();
    const parser = document.createElement('div');
    for (const item of result.items) {
      parser.innerHTML = item.html;
      changed.set(String(item.id), parser.firstElementChild);
    }
    const visible = new Set();
    let reloadCurrent = false;
    for (const [kind, group] of Object.entries(result.groups)) {
      const head = kind === 'std' ? [...list.querySelectorAll('.group')].pop() : list.querySelector('.group.' + (kind === 'hot' ? 'hot' : 'fix'));
      if (!head) continue;
      const fragment = document.createDocumentFragment();
      for (const id of group.ids) {
        const key = String(id);
        const old = list.querySelector('.item[data-id="' + key + '"]');
        const fresh = changed.get(key);
        const row = fresh || old;
        if (!row) continue;
        if (fresh && old) {
          if (current === old) {
            row.classList.add('active');
            current = row;
            reloadCurrent = old.dataset.status !== row.dataset.status || pane.textContent.trim() === 'Loading…';
          }
          old.remove();
        } else if (fresh) row.classList.add('pop');
        fragment.append(row);
        visible.add(key);
      }
      head.after(fragment);
      head.dataset.hidden = Math.max(0, group.total - group.ids.length);
    }
    for (const row of [...list.querySelectorAll('.item')]) if (!visible.has(row.dataset.id)) {
      if (row === current) {
        current = null;
        pane.classList.add('idle');
        pane.innerHTML = '<div class="empty">This draft has moved out of this list.</div>';
        history.replaceState(null, '', location.pathname);
      }
      row.remove();
    }
    applyFilter();
    if (reloadCurrent && current) openItem(current);
  } catch {}
  finally { syncingReview = false }
}
setInterval(syncReview, 5000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) syncReview(); });
syncReview();
`;

// ── Shared helpers ────────────────────────────────────────────────────────────

const IS_MANUAL = `j.source = 'manual'`;
const NOT_MANUAL = `j.source IS NOT 'manual'`;
const n = (sql, ...p) => db.prepare(sql).get(...p).n;
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function table(cols, rows) {
  return `<table><thead><tr>${cols.map(c => `<th>${esc(c[0])}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${cols.map(c => `<td>${c[1](r)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

export function jobTitle(job) {
  if (job.source === 'manual') return `<span class="badge" style="color:var(--accent)">MANUAL #${job.id ?? job.job_id}</span> ${esc(job.title)}`;
  return `<a href="${esc(job.url)}" target="_blank" rel="noopener">${esc(job.title)}</a>`;
}

function jobLine(job) {
  const loc = [job.location_jd, job.location_listed].filter(Boolean);
  const postedAge = job.source === 'manual' ? '' : postedAgo(job);
  return `#${job.id} · ${job.source === 'manual' ? 'pasted by you' : `posted ${postedAge ? `${postedAge} · ` : ''}${esc(job.posted_raw)}`} · ${esc(loc[0] ?? 'location unknown')}${loc[1] && loc[1] !== loc[0] ? ` (listed: ${esc(loc[1])})` : ''}
 · ${esc(job.recruiter_name)}${job.company ? `, ${esc(job.company)}` : ''}`;
}

function postedAgo(job) {
  const t = job.posted_utc ? Date.parse(job.posted_utc) : NaN;
  if (!Number.isFinite(t)) return '';
  const mins = Math.floor((Date.now() - t) / 60_000);
  if (mins < 0) return 'just now';
  if (mins < 60) return `${Math.max(1, mins)}m ago`;
  if (mins < 1440) return `${Math.floor(mins / 60)}h ago`;
  return `${Math.floor(mins / 1440)}d ago`;
}

function age(row) {
  const t = row.posted_utc ? Date.parse(row.posted_utc) : Date.parse(String(row.created_at ?? '').replace(' ', 'T'));
  if (!t) return '';
  const m = Math.max(0, Math.round((Date.now() - t) / 60000));
  return m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`;
}

const byMatch = (a, b) => (b.best_match_score ?? b.match_score ?? -1) - (a.best_match_score ?? a.match_score ?? -1) || b.job_id - a.job_id;
const byNewestPosting = (a, b) => (Date.parse(b.posted_utc ?? '') || 0) - (Date.parse(a.posted_utc ?? '') || 0) || b.job_id - a.job_id;
const reviewKinds = (rows) => ({
  prio: rows.filter(r => r.status === 'draft' && r.source !== 'manual' && isPriority(r)).sort(byMatch),
  fix: rows.filter(r => r.status === 'held' || r.status === 'failed').sort(byMatch),
  std: rows.filter(r => r.status === 'draft' && !(r.source !== 'manual' && isPriority(r))).sort(byNewestPosting),
});

const reviewVerdicts = new Map();
function openReviewRows(manual) {
  const blacklist = manual ? [] : blacklistTerms();
  const blacklistKey = blacklist.join('\u0000');
  const rows = db.prepare(`SELECT a.id, a.job_id, a.status, a.resume_folder, a.match_score, a.to_email, a.created_at, a.updated_at, a.hold_kind,
                            j.title, j.company, j.recruiter_name, j.posted_utc, j.source, j.jd_text, j.jd_hash, j.updated_at AS job_updated_at, j.recruiter_email
                     FROM applications a JOIN jobs j ON j.id = a.job_id
                     WHERE a.status IN ('draft','held','failed') AND ${manual ? IS_MANUAL : NOT_MANUAL}
                     ORDER BY a.job_id DESC`).all()
    // Re-screen the existing backlog with the current relevance rules too. Keep held/failed
    // items visible because they may already have been approved and need a send decision.
    .filter(row => {
      if (manual || row.status !== 'draft') return true;
      const key = `${row.job_updated_at}|${row.jd_hash}|${row.title}|${row.recruiter_email}|${row.company}|${blacklistKey}`;
      const cached = reviewVerdicts.get(row.job_id);
      if (cached?.key === key) return cached.keep;
      const keep = classify(row, blacklist).keep;
      reviewVerdicts.set(row.job_id, { key, keep });
      return keep;
    });
  return rows;
}

const reviewScores = new Map();
function reviewRows(manual) {
  const rows = openReviewRows(manual);
  const missing = rows.filter(row => reviewScores.get(row.id)?.updated_at !== row.updated_at);
  for (let start = 0; start < missing.length; start += 250) {
    const ids = missing.slice(start, start + 250).map(row => row.id);
    const details = db.prepare(`SELECT id, updated_at, ranking_json FROM applications WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids);
    for (const detail of details) {
      const ranking = JSON.parse(detail.ranking_json || '[]');
      const best = ranking.reduce((current, candidate) =>
        Number.isFinite(candidate.score) && (!current || candidate.score > current.score) ? candidate : current, null);
      reviewScores.set(detail.id, { updated_at: detail.updated_at, score: best?.score, folder: best?.folder });
    }
  }
  return rows.map(row => {
    const best = reviewScores.get(row.id);
    return {
      ...row,
      best_match_score: best?.score ?? row.match_score,
      best_resume_folder: best?.folder ?? row.resume_folder,
    };
  });
}

// Every page and the 30s poller ask for these; cache briefly so the site stays snappy.
let countsCache = null, countsAt = 0;
export function counts() {
  if (countsCache && Date.now() - countsAt < 500) return countsCache;
  countsCache = computeCounts(); countsAt = Date.now();
  return countsCache;
}
function computeCounts() {
  const q = queueStatus();
  const cutoff = new Date(Date.now() - config.priorityWindowMinutes * 60_000).toISOString();
  const nv = openReviewRows(false);
  const manual = openReviewRows(true).length;
  const prio = nv.filter(r => r.status === 'draft' && r.posted_utc >= cutoff).length;
  const waiting = nv.filter(r => r.status === 'draft' && !(r.posted_utc >= cutoff)).length;
  const fix = nv.filter(r => r.status === 'held' || r.status === 'failed').length;
  const wk = new Date(); wk.setHours(0, 0, 0, 0); wk.setDate(wk.getDate() - ((wk.getDay() + 6) % 7));
  return {
    q, newPostings: prio, waiting, fix, manual,
    held: n(`SELECT COUNT(*) n FROM applications WHERE status = 'held'`),
    failed: n(`SELECT COUNT(*) n FROM applications WHERE status = 'failed'`),
    week: n(`SELECT COUNT(*) n FROM applications WHERE status = 'sent' AND sent_at >= ?`, ymd(wk)),
    total: n(`SELECT COUNT(*) n FROM applications WHERE status = 'sent'`),
  };
}

// ── Layout ────────────────────────────────────────────────────────────────────

const TABS = [['/', 'overview', 'Overview'], ['/review', 'review', 'Review'], ['/manual', 'manual', 'Manual'], ['/sent', 'sent', 'Sent history'], ['/scraped', 'scraped', 'Scraped'],
  ['/vendors', 'vendors', 'Vendors & locks'], ['/logs', 'logs', 'Logs'], ['/health', 'health', 'Health']];

export function layout(active, body, { searchText = '', script = '', split = false } = {}) {
  const c = counts();
  const q = c.q;
  const watcherPaused = getState('watcher_paused', '0') === '1';
  const rm = rematchStatus();
  const badge ={ review: c.newPostings + c.waiting + c.fix, manual: c.manual };
  const tabs = TABS.map(([href, key, label]) => `<a href="${href}" class="${active === key ? 'on' : ''}">${label}${key === 'review' || key === 'manual' ? `<b data-live-${key}-badge${badge[key] ? '' : ' style="display:none"'}>${badge[key] || 0}</b>` : ''}</a>`).join('');
  const kpi = (label, inner, href, cls = '') => `<a class="kpi ${cls}" href="${href}"><span>${label}</span>${inner}</a>`;
  const num = (v, live = '') => `<b data-n="${v}" ${live}>${v}</b>`;
  const kpis = [
    kpi('Nvoids sends / cap', `${num(q.dailyCapSentToday, 'data-live-sent') }<small>/</small><b>${q.cap}</b>`, '/sent'),
    kpi('This week · total', `${num(c.week)}<small>·</small>${num(c.total)}`, '/sent'),
    kpi('New postings · waiting', `${num(c.newPostings, 'data-live-new')}<small>·</small>${num(c.waiting, 'data-live-wait')}`, '/review', c.newPostings ? 'hot' : ''),
    kpi('Queued · held · failed', `${num(q.queued, 'data-live-queue')}<small>·</small>${num(c.held, 'data-live-held')}<small>·</small>${num(c.failed, 'data-live-failed')}`, '/', c.failed ? 'bad' : ''),
    kpi(q.paused ? 'Sending paused' : q.dryRun ? 'Dry run — next' : 'Next send in', `<b data-countdown data-idle="${q.queued ? (q.paused ? 'paused' : 'cap reached') : 'queue empty'}">—</b>`, '/', q.paused ? 'bad' : ''),
  ].join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>RUNE</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Orbitron:wght@500;700&family=Inter:wght@400;600&display=swap">
<style>${CSS}</style></head>
<body data-next-at="${q.paused || q.dryRun ? 0 : (q.nextAt ?? 0)}" data-pending="${c.newPostings + c.waiting + c.fix}">
<header>
 <span class="logo">RUNE</span>
 <nav class="tabs">${tabs}</nav>
 <div class="hright">
 <form class="search" action="/search" method="get"><input type="search" name="q" value="${esc(searchText)}" placeholder="Search email, name, phone, company, job #…" aria-label="Search"><button type="submit">Search</button></form>
 <span class="ctrl">
  ${q.dryRun ? '<span class="badge bad" title="DRY_RUN=true in .env">DRY RUN</span>' : ''}
  ${rm.running ? `<button class="small danger" data-rm-stop onclick="stopRematch(this)" title="Stop re-matching drafts"><span data-rm-text>${rm.stopping ? 'Stopping…' : 'Re-matching…'} ${rm.done}/${rm.total}</span> · ■ Stop</button>` : ''}
  <button class="small" onclick="simple('/api/pause-sending',{on:${!q.paused}},this)" title="Pause or resume sending">${q.paused ? '▶ Sending' : '⏸ Sending'}</button>
  <button class="small" onclick="simple('/api/pause-watcher',{on:${!watcherPaused}},this)" title="Pause or resume checking nvoids">${watcherPaused ? '▶ Watcher' : '⏸ Watcher'}</button>
  <button class="small" onclick="pollNow(this)" title="Check nvoids now">↻ Check</button>
  <button class="small" onclick="testSend(this)" title="Send a test email to your own address">✉ Test</button>
 </span></div>
</header>
<div class="kpis">${kpis}</div>
<div id="fresh" style="display:none;text-align:center;padding:6px;background:var(--accent);color:#fff;cursor:pointer;font-family:var(--head);letter-spacing:.08em" onclick="location.reload()">New drafts arrived — click to refresh</div>
<main>${split ? `<div class="split">${body}</div>` : `<div class="page narrow">${body}</div>`}</main>
<script>${CLIENT_JS}${script}</script></body></html>`;
}

// ── Review / Manual ───────────────────────────────────────────────────────────

// Drafts created after id `after`, for the live Priority list (oldest first).
export function freshItems(manual, after) {
  const rows = reviewRows(manual).filter(r => r.id > after && r.status === 'draft').reverse().slice(-50);
  return rows.map(r => { const kind = !manual && isPriority(r) ? 'hot' : 'std'; return { id: r.id, kind, html: itemHtml(r, kind) } });
}

const rowVersion = (r) => [r.updated_at, r.status, r.resume_folder, r.match_score, r.hold_kind].join('|');

// The browser sends the versions it has; return only changed cards plus the full visible order.
// This catches draft → held/failed and removals as well as newly scraped posts.
export function reviewSnapshot(manual, known = {}) {
  const kinds = reviewKinds(reviewRows(manual));
  const groups = Object.fromEntries([['hot', kinds.prio], ['fix', kinds.fix], ['std', kinds.std]]
    .map(([kind, rows]) => [kind, { total: rows.length, ids: rows.slice(0, LIST_LIMIT).map(r => r.id) }]));
  const items = [];
  for (const [kind, rows] of [['hot', kinds.prio], ['fix', kinds.fix], ['std', kinds.std]]) {
    for (const r of rows.slice(0, LIST_LIMIT)) {
      if (known[r.id] !== rowVersion(r)) items.push({ id: r.id, html: itemHtml(r, kind) });
    }
  }
  return { groups, items };
}

function itemHtml(r, kind) {
  const who = r.company || r.recruiter_name || r.to_email;
  const title = String(r.title ?? '').trim() || `Posting #${r.job_id}`;
  const s = `${r.title} ${r.company ?? ''} ${r.recruiter_name ?? ''} ${r.to_email} folder ${r.resume_folder} #${r.job_id}`.toLowerCase();
  const tag = r.status === 'held' ? 'held' : r.status === 'failed' ? 'failed' : '';
  const posted = r.posted_utc ? Date.parse(r.posted_utc) || 0 : 0;
  const match = r.best_match_score ?? r.match_score;
  const resumeInfo = r.best_resume_folder && r.best_resume_folder !== r.resume_folder
    ? `best f${r.best_resume_folder} · selected f${r.resume_folder} (${r.match_score ?? '?'}%)`
    : `f${r.resume_folder}`;
  return `<div class="item ${kind}" data-id="${r.id}" data-job="${r.job_id}" data-posted="${posted}" data-match="${match ?? ''}" data-status="${r.status}" data-version="${esc(rowVersion(r))}" data-s="${esc(s)}" tabindex="0">
<input type="checkbox" aria-label="Select">
<div style="min-width:0"><div class="it-title" title="${esc(title)}">${esc(title)}</div><div class="it-sub">${tag ? `<span class="${tag === 'failed' ? 'bad' : 'warn'}">${tag}</span> · ` : ''}${esc(who)} · ${age(r)}</div></div>
<div class="it-score">${match ?? '?'}%<small>${esc(resumeInfo)}</small></div></div>`;
}

const LIST_LIMIT = 250;   // drafts rendered per group; 1000+ made the page heavy and slow to scroll
export function reviewPage(manual) {
  const rows = reviewRows(manual);
  const k = reviewKinds(rows);
  const group = (cls, label, list, kind) => kind === 'hot' && manual ? ''
    : `<div class="group ${cls}" data-hidden="${Math.max(0, list.length - LIST_LIMIT)}"${kind === 'fix' && !list.length ? ' style="display:none"' : ''}>${label}<b>${list.length}</b></div>${list.slice(0, LIST_LIMIT).map(r => itemHtml(r, kind)).join('')}<div class="meta list-overflow" style="padding:10px 14px;${list.length > LIST_LIMIT ? '' : 'display:none'}">Showing the newest ${LIST_LIMIT} of ${list.length}. Use the search box at the top to find older ones.</div>`;
  const rm = rematchStatus();
  const total = rows.length;
  const listbar = `<aside class="listbar">
 <div class="listtools">
  ${manual ? `<button class="primary" onclick="location.href='/manual'">＋ Add a JD</button>` : ''}
  <input id="filter" type="search" placeholder="Filter by title, company, email, folder…  ( / )">
  <div class="rowx"><label style="margin:0;display:flex;gap:6px;align-items:center;text-transform:none;letter-spacing:0;font:12px var(--body)"><input type="checkbox" onchange="selectAllShown(this.checked)"> select all shown</label>
   <span style="margin-left:auto"></span>
   ${total ? `<button class="small" title="${rm.running ? 'A re-match is already running' : 'Re-score every draft here against your current resumes'}"${rm.running ? ' disabled' : ''} onclick="simple('/api/rematch-all',{source:'${manual ? 'manual' : 'nvoids'}'},this,'Re-score all ${total} drafts against your current resumes? Unedited drafts switch to the best resume.')">Re-match all</button>` : ''}</div>
  <div class="bulk" id="bulk"><b id="bulk-n">0</b> selected <button class="small" onclick="bulk('rematch',this)">Re-match</button><button class="small" onclick="bulk('skip',this)">Skip</button></div>
  ${rm.running ? `<div class="meta rm-row"><span data-rm-text>${rm.stopping ? 'Stopping…' : 'Re-matching…'} ${rm.done}/${rm.total}</span><button class="small danger" data-rm-stop onclick="stopRematch(this)">■ Stop</button><a href="" data-rm-done style="display:none" onclick="location.reload();return false">↻ Refresh list</a></div>` : ''}
 </div>
 <div class="list" id="list" data-manual="${manual ? 1 : 0}" data-prio-ms="${config.priorityWindowMinutes * 60_000}">
  ${group('hot', 'Priority · under ' + config.priorityWindowMinutes + ' min', k.prio, 'hot')}
  ${group('fix', 'Needs fixing', k.fix, 'fix')}
  ${group('', manual ? 'Manual drafts' : 'Standard', k.std, 'std')}
 </div>
</aside>`;
  const emptyPane = manual ? addJdForm() : `<div class="empty"><h3>Pick a post on the left</h3>
<p>Priority postings are kept in their own group and sorted by best resume match, then newest. Standard postings follow from newest to oldest by posting time; needs-fixing items stay separate.</p>
<p><kbd>j</kbd>/<kbd>k</kbd> move · <kbd>a</kbd> approve · <kbd>s</kbd> skip · <kbd>r</kbd> re-match · <kbd>x</kbd> select · <kbd>/</kbd> filter</p></div>`;
  return listbar + `<section class="pane${manual ? '' : ' idle'}" id="pane">${emptyPane}</section>`;
}
export const REVIEW_SCRIPT = REVIEW_JS;

function addJdForm() {
  return `<div class="draft"><div class="draft-head"><h3>Add a job description</h3>
<div class="meta">Paste a JD from anywhere (LinkedIn, WhatsApp, an email). RUNE reads the recruiter, role and location, picks your best resume, writes the email, and adds it to this list as #1001, #1002, …</div></div>
<div class="draft-body" style="display:grid;grid-template-columns:minmax(0,1.6fr) minmax(240px,1fr);gap:16px">
 <div style="display:flex;flex-direction:column;min-height:0"><label>Job description (required)</label>
  <textarea id="m_jd" style="flex:1;min-height:260px" placeholder="Paste the whole JD here, including the recruiter's signature / email"></textarea></div>
 <div><label>Recruiter email</label><input id="m_to" placeholder="read from the JD">
  <label>Job title</label><input id="m_title" placeholder="read from the JD">
  <label>Location</label><input id="m_loc" placeholder="read from the JD">
  <p class="meta" style="margin-top:14px">Leave these empty and RUNE fills them from the JD. Things that would skip an nvoids post (W2-only, low match) show as warnings instead, since you chose this job.</p></div>
</div>
<div class="draft-actions"><button class="primary" onclick="addJd(this)">Create draft</button><span class="msg" id="m_msg"></span></div></div>
<script>
async function addJd(b){
  const msg = document.getElementById('m_msg');
  b.disabled = true; msg.textContent = 'Matching resumes…';
  const j = await post('/api/manual', { jd_text: document.getElementById('m_jd').value, to_email: document.getElementById('m_to').value,
                                        title: document.getElementById('m_title').value, location: document.getElementById('m_loc').value });
  b.disabled = false;
  if (j.ok) location.href = '/manual?open=' + j.app_id;
  else { msg.innerHTML = '<span class="err"></span>'; msg.querySelector('.err').textContent = j.error }
}
</script>`;
}

// "d 110 × Base 72 × multi-stack 1.4 × Res 0.25 (Java resume on an AI job) = 28"
function formulaLine(r) {
  const f = r.formula;
  if (!f) return '';
  const bits = [`d ${f.d}`, `Base ${f.base}`];
  if (f.strategy === 'evidence') bits.push(`evidence ${f.evidenceKeyword}/${f.rawKeyword} keyword`);
  if (f.semanticShift) bits.push(`semantic ${f.semanticShift > 0 ? '+' : ''}${f.semanticShift}`);
  if (f.dmgType !== 1) bits.push(`multi-stack ×${f.dmgType} (${f.clusters.join(' + ')})`);
  if (f.crit !== 1) bits.push(`custom ×${f.crit}`);
  if (f.res !== 1) bits.push(`wrong-lane ×${f.res} (R ${f.R}%${f.family ? `, ${f.family} resume` : ''})`);
  if (f.def !== 1) bits.push(`seniority ×${f.def}`);
  if (f.roleFit !== 1) bits.push(`role-fit ×${f.roleFit}`);
  return `<span title="Final score is capped by Base coverage. Evidence and semantic signals calibrate Base; remaining factors reflect stack breadth, folder curation, family fit, seniority, and role evidence.">Formula: ${esc(bits.join(' × '))} = <b>${r.score}</b></span><br>`;
}

function evidenceHtml(r) {
  const evidence = (r.evidence ?? []).slice(0, 8);
  if (!evidence.length) return '';
  return `<details class="match-evidence"><summary>Resume evidence (${evidence.length} matched skills)</summary><ul>${evidence.map(item =>
    `<li><b>${esc(item.skill)} · ${esc(item.strength)}</b>${(item.snippets ?? []).slice(0, 2).map(s => `<div>${esc(s)}</div>`).join('')}</li>`
  ).join('')}</ul></details>`;
}

function sectionSkillsHtml(groups, fallback = []) {
  if (!groups.length) return `In this resume: ${fallback.map(k => `<span class="m">${esc(k)}</span>`).join(' ') || '—'}`;
  return `Skills by section:<div class="resume-skill-sections">${groups.map(group =>
    `<div class="resume-skill-group"><b>${esc(group.title)}</b><div>${group.skills.map(k => `<span class="m">${esc(k)}</span>`).join(' ')}</div></div>`
  ).join('')}</div>`;
}

function ccPicker({ id = '', name = '', value = '', disabled = false, appId = null } = {}) {
  const selected = new Set(String(value).split(/[;,\n]/).map(s => s.trim().toLowerCase()).filter(Boolean));
  const options = getCcContacts().map(address => `<div class="cc-option"><label><input type="checkbox" data-cc-choice value="${esc(address)}"${selected.has(address.toLowerCase()) ? ' checked' : ''}${disabled ? ' disabled' : ''}><span>${esc(address)}</span></label><button type="button" class="small" data-cc-remove data-address="${esc(address)}" title="Remove saved address"${disabled ? ' disabled' : ''}>×</button></div>`).join('');
  return `<div class="cc-picker" data-cc-picker data-cc-disabled="${disabled ? 1 : 0}"${appId ? ` data-cc-app="${Number(appId)}"` : ''}>
   <input${id ? ` id="${esc(id)}"` : ''}${name ? ` name="${esc(name)}"` : ''} data-cc-value value="${esc(value)}" placeholder="name@example.com, another@example.com"${disabled ? ' disabled' : ''}>
   <details><summary>Choose saved CC addresses</summary><div class="cc-options" data-cc-options>${options || '<span class="meta">No saved addresses yet.</span>'}</div>
   <div class="cc-add"><input type="email" data-cc-add placeholder="Add email to saved list" aria-label="Email address to save"${disabled ? ' disabled' : ''}><button type="button" class="small" data-cc-save${disabled ? ' disabled' : ''}>Add &amp; select</button></div>
   <span class="meta" data-cc-message>${appId ? 'Choosing an address saves it for this draft. ' : 'Choose addresses, then click Save changes below. '}Only addresses in the CC field go on this email.</span></details></div>`;
}

// The draft shown in the work area (fetched by the list via /api/card/:id).
export async function draftView(app, job) {
  const priority = app.status === 'draft' && job.source !== 'manual' && isPriority({ posted_utc: job.posted_utc });
  const ranked = JSON.parse(app.ranking_json || '[]');
  const chosen = ranked.find(r => r.folder === app.resume_folder) ?? ranked[0] ?? { matched: [], missing: [] };
  const sections = await resumeSkillSections(chosen.path, chosen.matched ?? []);
  const lock = lockFor(app.to_email);
  const held = app.status === 'held';
  const opts = ranked.map(r => `<option value="${esc(r.folder)}" ${r.folder === app.resume_folder ? 'selected' : ''} ${lock && r.folder !== lock.resume_folder ? 'disabled' : ''}>${esc(r.name ?? resumeLabel(r.folder))} — ${r.score}% match${r === ranked[0] ? ' (best)' : ''}${lock && r.folder === lock.resume_folder ? ' (LOCKED)' : ''}</option>`).join('');
  const holdButtons = {
    same_day: [['use_today', `Use today's resume (folder ${app.todays_folder})`], ['tomorrow', 'Send tomorrow']],
    lock_edited: [['use_lock', 'Switch to locked resume']], lock_missing: [['retry', 'Retry']], job_details: [['to_draft', 'Edit the email']],
    lock_low_fit: [['retry', 'Retry']], repost: [['send_anyway', 'Not a repost — send anyway']], weekly_cap: [['next_week', 'Send next week']],
    dry_run: [['retry', 'Queue again']], blacklist: [], same_jd_edited: [['to_draft', 'Back to draft (switch the resume)']],
    delivery_unknown: [['retry', 'I checked Gmail Sent — retry']],
  }[app.hold_kind] ?? [['retry', 'Retry']];
  const dis = held ? 'disabled' : '';
  return `<div class="draft" id="app-${app.id}">
<div class="draft-head">
 <h3>${priority ? '<span class="badge hot">NEW POSTING</span> ' : ''}${jobTitle(job)}</h3>
 <div class="meta">${jobLine(job)}</div>
 ${held ? `<div class="err">HELD: ${esc(app.hold_reason)}</div>` : ''}
 ${app.status === 'failed' ? `<div class="err">Last send failed: ${esc(app.error)}</div>` : ''}
 ${draftWarnings(app, job).map(w => `<div class="warn">⚠ ${esc(w)}</div>`).join('')}
</div>
<div class="draft-body">
 <div class="cols">
  <div><label>Resume to attach</label><div class="resume-picker">
   <input class="resume-search" type="search" data-resume-filter="resume-select-${app.id}" placeholder="Search resume name or folder…" aria-label="Search resumes" autocomplete="off" ${dis}>
   <div class="meta resume-search-count" data-resume-count>${ranked.length} resume(s) · search by name or folder</div>
   <select id="resume-select-${app.id}" name="resume_folder" ${dis}>${opts}</select>
   <div class="resume-preview-row"><button type="button" class="small" onclick="previewResume(${Number(app.id)},this)">Preview resume</button><span class="meta">Opens a read-only visual preview</span></div>
   <dialog class="resume-preview-dialog" data-resume-preview-dialog aria-label="Resume preview"><div class="resume-preview-head"><strong data-resume-preview-title>Resume preview</strong><button type="button" class="small" onclick="closeResumePreview(this)">Close</button></div><iframe class="resume-preview-frame" title="Selected resume preview" sandbox></iframe></dialog></div>
   <div class="kw">${chosen.why ? `<i>Why: ${esc(chosen.why)}</i><br>` : ''}${formulaLine(chosen)}${sectionSkillsHtml(sections, chosen.matched ?? [])}${chosen.related?.length ? `<br>Partial credit: ${chosen.related.map(esc).join(', ')}` : ''}<br>
   Not found: ${(chosen.missing ?? []).map(k => `<span>${esc(k)}</span>`).join('') || '—'}${evidenceHtml(chosen)}</div>
   <div class="resume-feedback"><button type="button" class="small" onclick="recordMatchFeedback(${Number(app.id)},this)">Confirm this is the right resume</button><span class="meta" data-match-feedback-status>Optional feedback improves matching benchmarks.</span></div></div>
  <div><label>To</label><input name="to_email" value="${esc(app.to_email)}" ${dis}>
   <label>CC</label>${ccPicker({ name: 'cc_emails', value: app.cc_emails ?? ccFor(app.to_email).join(', '), disabled: held, appId: app.id })}
   <label>Subject</label><input name="subject" value="${esc(app.subject)}" ${dis}></div>
 </div>
 <label>Email body${app.body !== app.auto_body ? ' (edited by you)' : ''}</label><textarea name="body" ${dis}>${esc(app.body)}</textarea>
 <div class="jd"><h4>Job description</h4><pre>${esc(job.jd_text)}</pre></div>
</div>
<div class="draft-actions">
 ${held
    ? holdButtons.map(([d, label], i) => `<button class="${i === 0 ? 'primary' : ''}" onclick="holdAction(${app.id},'${d}',this)">${esc(label)}</button>`).join('')
    : `<button class="primary" data-act="approve" onclick="approveCard(${app.id},this)">Approve → queue <kbd>a</kbd></button>
       <button data-act="rematch" onclick="cardAction('/api/rematch/${app.id}',${app.id},this,'')">Re-match <kbd>r</kbd></button>`}
 <button data-act="skip" onclick="cardAction('/api/skip/${app.id}',${app.id},this,'Skipped','Skip this job?','skipped')">Skip <kbd>s</kbd></button>
 <span class="msg"></span>
</div></div>`;
}

// Read-only view of a sent / queued / skipped email (search results open these).
export function emailView(app, job) {
  return `<div class="panel"><h3>${esc(app.status)}</h3><div style="font-size:15px;margin-bottom:6px">${jobTitle(job)}</div><div class="meta">${jobLine(job)}</div>
<p>${app.sent_at ? `Sent ${esc(app.sent_at)} · ` : ''}${app.approved_at ? `approved ${esc(app.approved_at)} · ` : ''}to ${esc(app.to_email)} · resume ${esc(resumeLabel(app.resume_folder))} (${app.match_score ?? '?'}%)</p>
${app.error ? `<div class="err">${esc(app.error)}</div>` : ''}
${app.cc_emails ? `<label>CC</label><pre>${esc(app.cc_emails.split(',').join(', '))}</pre>` : ''}<label>Subject</label><pre>${esc(app.subject)}</pre><label>Email body</label><pre>${esc(app.body)}</pre>
<div class="jd"><h4>Job description</h4><pre>${esc(job.jd_text)}</pre></div>
${app.status === 'queued' ? `<div style="margin-top:12px"><button onclick="simple('/api/cancel/${app.id}',{},this)">Pull back from the queue</button></div>` : ''}</div>`;
}

// ── Overview ──────────────────────────────────────────────────────────────────

export function overviewPage() {
  const c = counts();
  const queue = queuedInOrder();
  const jobs = new Map(db.prepare(`SELECT id, title, company, recruiter_name, source, url FROM jobs WHERE id IN (${queue.map(r => r.job_id).join(',') || 0})`).all().map(j => [j.id, j]));
  const nextApp = queue[0];
  const t0 = ymd(new Date());
  const today = {
    scraped: n(`SELECT COUNT(*) n FROM jobs WHERE scraped_at >= ? AND source IS NOT 'manual'`, t0),
    drafted: n(`SELECT COUNT(*) n FROM applications WHERE created_at >= ?`, t0),
    expired: n(`SELECT COUNT(*) n FROM applications WHERE status = 'expired' AND updated_at >= ?`, t0),
    skipped: n(`SELECT COUNT(*) n FROM applications WHERE status = 'skipped' AND updated_at >= ?`, t0),
  };
  const capTomorrow = dailyCap(new Date(Date.now() + 86_400_000));
  const lastPoll = getState('last_poll_at', 'never'), pollOk = getState('last_poll_ok', '1') === '1';
  const editor = nextApp ? `<div id="q-editor">
   <div class="meta" id="q-title">${esc(jobs.get(nextApp.job_id)?.title ?? '')} · ${esc(resumeLabel(nextApp.resume_folder))}</div>
   <label>To</label><input id="q-to" value="${esc(nextApp.to_email)}">
   <label>CC</label>${ccPicker({ id: 'q-cc', value: nextApp.cc_emails ?? ccFor(nextApp.to_email).join(', ') })}
   <label>Subject</label><input id="q-subject" value="${esc(nextApp.subject)}">
   <label>Body</label><textarea id="q-body" style="min-height:170px">${esc(nextApp.body)}</textarea>
   <div style="display:flex;gap:8px;margin-top:10px;align-items:center"><button class="primary" onclick="saveQueued(this)">Save changes</button>
    <button onclick="simple('/api/cancel/'+QID,{},this,'Pull this email back to drafts?')">Pull back</button><span class="meta" id="q-msg"></span></div>
   <input type="hidden" id="q-id" value="${nextApp.id}"></div>` : `<p class="meta">Nothing queued. Approve drafts on the <a href="/review">Review</a> tab.</p>`;
  const upNext = queue.slice(0, 40).map((r, i) => {
    const j = jobs.get(r.job_id) ?? {};
    return `<tr><td>${i + 1}</td><td>${r.priority ? '<span class="badge hot">NEW</span> ' : ''}${esc(j.title ?? '')}<div class="meta">${esc(r.to_email)} · ${esc(resumeLabel(r.resume_folder))}</div></td>
     <td><button class="small" onclick="loadQueued(${r.id})">Edit</button></td></tr>`;
  }).join('');
  const alerts = [
    c.failed ? `<a href="/review" class="bad">✗ ${c.failed} failed send(s) — open Review → Needs fixing</a>` : '',
    c.held ? `<a href="/review" class="warn">⚠ ${c.held} held by a vendor rule</a>` : '',
    c.newPostings ? `<a href="/review">★ ${c.newPostings} new posting(s) waiting</a>` : '',
    !emailConfigured() ? `<a href="/health" class="bad">✗ Gmail not configured</a>` : '',
    !pollOk ? `<a href="/logs" class="bad">✗ Last nvoids check failed</a>` : '',
    c.q.paused ? `<span class="warn">⏸ Sending is paused</span>` : '',
    c.q.dryRun ? `<span class="warn">DRY RUN is on — nothing is really sent</span>` : '',
  ].filter(Boolean);
  const page = `<div class="grid g3 fill" style="grid-template-rows:auto minmax(0,1fr)">
 <div class="panel"><h3>Next send</h3><div class="big" data-countdown data-idle="${c.q.queued ? (c.q.paused ? 'paused' : 'waiting') : '—'}">—</div>
  <div class="meta">${c.q.queued} in the queue · total sent today ${c.q.sentToday} · nvoids cap ${c.q.dailyCapSentToday}/${c.q.cap} · tomorrow's cap ${capTomorrow}</div>
  <div class="meta">Emails still queued at midnight expire unsent (old postings).</div></div>
 <div class="panel"><h3>Needs you</h3>${alerts.length ? alerts.map(a => `<div style="padding:3px 0">${a}</div>`).join('') : '<p class="meta">All clear.</p>'}</div>
 <div class="panel"><h3>Today</h3>
  <div class="cols" style="gap:6px 14px"><div>Scraped <b>${today.scraped}</b></div><div>Drafted <b>${today.drafted}</b></div>
  <div>Sent <b>${c.q.sentToday}</b></div><div>Skipped <b>${today.skipped}</b></div><div>Expired <b>${today.expired}</b></div>
  <div>Last check <b class="${pollOk ? 'ok' : 'bad'}">${esc(String(lastPoll).slice(11, 16) || '—')}</b></div></div></div>
 <div class="panel" style="grid-column:span 2;min-height:0"><h3>Edit before it sends</h3><div class="scroll">${editor}</div></div>
 <div class="panel" style="min-height:0"><h3>Up next (${queue.length})</h3><div class="scroll"><table><tbody>${upNext || '<tr><td class="meta">Queue is empty.</td></tr>'}</tbody></table></div></div>
</div>
<script>
let QID = Number(document.getElementById('q-id')?.value || 0);
async function loadQueued(id){
  const r = await (await fetch('/api/queued/' + id)).json(); if (!r.ok) { alert(r.error); return }
  QID = id; document.getElementById('q-title').textContent = r.title + ' · ' + r.resume_folder;
  document.getElementById('q-to').value = r.to_email; document.getElementById('q-cc').value = r.cc_emails; document.getElementById('q-subject').value = r.subject; document.getElementById('q-body').value = r.body;
  syncCcChecks(document.getElementById('q-cc').closest('[data-cc-picker]'));
  document.getElementById('q-msg').textContent = '';
}
async function saveQueued(b){
  b.disabled = true;
  const j = await post('/api/edit-queued/' + QID, { to_email: document.getElementById('q-to').value, cc_emails: document.getElementById('q-cc').value, subject: document.getElementById('q-subject').value, body: document.getElementById('q-body').value });
  b.disabled = false; const m = document.getElementById('q-msg');
  m.textContent = j.ok ? 'Saved — still in line.' : j.error; m.className = j.ok ? 'meta ok' : 'meta err';
}
</script>`;
  return page;
}

// ── Sent history ──────────────────────────────────────────────────────────────

export function sentPage() {
  const rows = db.prepare(`SELECT a.*, j.title, j.url, j.recruiter_name, j.company, j.source FROM applications a JOIN jobs j ON j.id = a.job_id
                           WHERE a.status IN ('sent','failed','skipped','sending','expired','duplicate') ORDER BY COALESCE(a.sent_at, a.updated_at) DESC LIMIT 2000`).all();
  return `<div class="panel fill"><h3>Sent history (${rows.length})</h3>
<div style="display:flex;gap:10px;margin-bottom:10px;align-items:center"><input id="sf" type="search" placeholder="Filter…" style="max-width:320px" oninput="for(const tr of document.querySelectorAll('#st tbody tr'))tr.style.display=tr.textContent.toLowerCase().includes(this.value.toLowerCase())?'':'none'">
 <a href="/export/applications.csv">Download CSV</a><a href="/history">Sent_History.md</a></div>
<div class="scroll" id="st">${table([
    ['When', r => esc(r.sent_at ?? r.updated_at ?? '')], ['Status', r => `<b class="${r.status === 'sent' ? 'ok' : r.status === 'failed' ? 'bad' : 'meta'}">${esc(r.status)}</b>${r.error ? `<div class="meta">${esc(r.error)}</div>` : ''}`],
    ['Job', r => `${jobTitle(r)}<div class="meta">#${r.job_id}</div>`], ['Recruiter', r => `${esc(r.recruiter_name ?? '')}<br>${esc(r.to_email)}`],
    ['Resume', r => `${esc(resumeLabel(r.resume_folder))} <span class="meta">(${r.match_score ?? '?'}%${r.locked ? ', locked' : ''})</span>`],
    ['', r => `<a href="/app/${r.id}">open</a>`],
  ], rows)}</div></div>`;
}

// ── Vendors & locks ───────────────────────────────────────────────────────────

export function vendorsPage() {
  const folders = listResumeFiles();
  const locks = db.prepare(`SELECT * FROM vendor_locks ORDER BY domain, local`).all();
  const statuses = new Map(db.prepare(`SELECT * FROM vendor_status`).all().map(s => [s.address, s]));
  const vendors = db.prepare(`SELECT lower(to_email) addr, COUNT(*) sends, MAX(sent_at) last_sent, GROUP_CONCAT(DISTINCT resume_folder) folders
                              FROM applications WHERE status = 'sent' GROUP BY lower(to_email) ORDER BY last_sent DESC LIMIT 1000`).all();
  for (const a of statuses.keys()) if (!vendors.some(v => v.addr === a)) vendors.unshift({ addr: a, sends: 0, last_sent: '', folders: '' });
  vendors.sort((a, b) => Number(statuses.has(b.addr)) - Number(statuses.has(a.addr)));   // vendors with a status first
  const audit = db.prepare(`SELECT * FROM audit ORDER BY id DESC LIMIT 100`).all();
  // One query each instead of one per vendor row (that made this page take seconds).
  const weekly = new Map(db.prepare(`SELECT lower(to_email) addr, COUNT(*) n FROM applications WHERE status = 'sent' AND sent_at >= ? GROUP BY 1`)
    .all(ymd((() => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d })())).map(r => [r.addr, r.n]));
  const lockOf = (addr) => { const v = parseVendor(addr); return v ? (locks.find(l => l.domain === v.domain && l.local === v.local) ?? locks.find(l => l.domain === v.domain && l.local === '')) : null };
  const black = db.prepare(`SELECT * FROM vendor_blacklist ORDER BY term`).all();
  const opts = (sel) => `<option value="">— none —</option>` + Object.entries(VENDOR_STATUSES).map(([k, v]) => `<option value="${k}" ${sel === k ? 'selected' : ''}>${v}</option>`).join('');
  const withStatus = [...statuses.values()];
  const tally = Object.entries(VENDOR_STATUSES).map(([k, v]) => [v, withStatus.filter(s => s.status === k).length]).filter(([, c]) => c);
  return `<div class="grid fill" style="grid-template-columns:minmax(0,1.7fr) minmax(300px,1fr)">
<div class="panel" style="min-height:0"><h3>Vendors (${vendors.length})</h3>
 <div class="meta" style="margin-bottom:8px">${tally.length ? tally.map(([v, c]) => `${v}: <b>${c}</b>`).join(' · ') : 'Mark a vendor as RTR, Submitted, Interview, Offer… — they stay at the top.'}</div>
 <input type="search" placeholder="Filter vendors…" style="max-width:300px;margin-bottom:8px" oninput="for(const tr of document.querySelectorAll('#vt tbody tr'))tr.style.display=tr.textContent.toLowerCase().includes(this.value.toLowerCase())?'':'none'">
 <div class="scroll" id="vt">${table([
    ['Vendor', v => `<b>${esc(v.addr)}</b><div class="meta">${v.sends} sent${v.last_sent ? ` · last ${esc(v.last_sent.slice(0, 10))}` : ''}${v.folders ? ` · folders ${esc(v.folders)}` : ''} · ${weekly.get(v.addr) ?? 0} this week</div>`],
    ['Status', v => { const s = statuses.get(v.addr);
      return `${s ? `<span class="pill ${s.status}">${esc(VENDOR_STATUSES[s.status])}</span> <span class="meta">${esc(s.on_date ?? '')}</span>${s.note ? `<div class="meta">${esc(s.note)}</div>` : ''}` : ''}
       <div style="display:flex;gap:4px;margin-top:4px" data-addr="${esc(v.addr)}"><select style="width:auto;padding:3px 6px">${opts(s?.status)}</select>
       <input type="date" value="${esc(s?.on_date ?? '')}" style="width:auto;padding:3px 6px"><input placeholder="note" value="${esc(s?.note ?? '')}" style="padding:3px 6px">
       <button class="small" onclick="vsave(this)">Save</button></div>` }],
    ['Lock', v => { const l = lockOf(v.addr); return l ? `${esc(resumeLabel(l.resume_folder))}<div class="meta">${esc(lockLabel(l))}</div>` : `<button class="small" onclick="lockPrefill('${esc(parseVendor(v.addr)?.domain ?? '')}')">Lock…</button>` }],
  ], vendors)}</div></div>
<div class="grid" style="grid-template-rows:auto auto minmax(0,1fr);min-height:0">
 <div class="panel"><h3>Blacklist (${black.length})</h3>
  <div class="meta">Never email these. A domain (cdf.com), an address, or a company name as it appears in posts. Their postings are skipped and open drafts are skipped now.</div>
  <div style="display:flex;gap:6px;margin-top:8px"><input id="bl-term" placeholder="tanishasystems.com or Tanisha Systems"><button class="primary" onclick="bladd(this)">Add</button></div>
  <div style="margin-top:8px">${black.map(b => `<span class="pill" style="color:var(--bad);margin:2px">${esc(b.term)} <a href="#" style="color:inherit;text-decoration:none" onclick="blrm(${b.id},this);return false" title="Remove">✕</a></span>`).join('') || '<span class="meta">Empty.</span>'}</div></div>
 <div class="panel"><h3>Permanent lock</h3>
  <div class="meta">When a vendor submits you, lock them to that resume. A lock beats matching; if the locked resume is missing or fits under ${config.minMatchScore}%, the email is held.</div>
  <div id="lockform"><label>Domain</label><input name="domain" placeholder="cdf.com"><label>Only this recruiter (optional)</label><input name="local" placeholder="part before @">
  <div class="cols"><div><label>Resume</label><select name="resume_folder">${folders.map(f => `<option value="${esc(f.folder)}">${esc(f.name)}</option>`).join('')}</select></div>
  <div><label>Reason</label><input name="reason" placeholder="submitted me to Acme"></div></div></div>
  <div style="margin-top:10px"><button class="primary" onclick="simple('/api/locks', lockFields(), this)">Lock</button></div></div>
 <div class="panel" style="min-height:0"><h3>Locks (${locks.length}) &amp; changes</h3><div class="scroll">
  ${locks.length ? table([['Vendor', l => `<b>${esc(lockLabel(l))}</b><div class="meta">${esc(l.reason ?? '')}</div>`], ['Resume', l => esc(resumeLabel(l.resume_folder))],
    ['', l => `<button class="small" onclick="simple('/api/locks/${l.id}/delete',{},this,'Remove this lock?')">Remove</button>`]], locks) : '<p class="meta">No locks yet.</p>'}
  <h4 class="meta" style="margin:14px 0 4px">Change history</h4>
  ${audit.map(r => `<div class="meta" style="font-size:11.5px">${esc(r.ts)} · ${esc(r.action)} · ${esc(String(r.detail).slice(0, 140))}</div>`).join('') || '<p class="meta">None.</p>'}
 </div></div>
</div></div>
<script>
async function bladd(b){ const t = document.getElementById('bl-term').value; if (!t.trim()) return; b.disabled = true;
  const j = await post('/api/blacklist', { term: t }); if (j.ok) { if (j.skipped) alert(j.skipped + ' open draft(s) from them were skipped.'); location.reload() } else { alert(j.error); b.disabled = false } }
async function blrm(id, a){ if (!confirm('Remove from the blacklist?')) return; const j = await post('/api/blacklist/' + id + '/delete'); if (j.ok) location.reload(); else alert(j.error) }
function lockFields(){ const o = {}; document.querySelectorAll('#lockform [name]').forEach(e => o[e.name] = e.value); return o }
function lockPrefill(d){ document.querySelector('#lockform [name=domain]').value = d; document.querySelector('#lockform [name=domain]').focus() }
async function vsave(b){
  const box = b.parentElement; const [sel, date, note] = box.querySelectorAll('select,input');
  b.disabled = true; const j = await post('/api/vendor-status', { address: box.dataset.addr, status: sel.value || 'clear', on_date: date.value, note: note.value });
  if (j.ok) location.reload(); else { alert(j.error); b.disabled = false }
}
</script>`;
}

// ── Logs ──────────────────────────────────────────────────────────────────────

export function logsPage(view, status) {
  const sub = `<div class="subtabs"><a href="/logs" class="${view !== 'scraped' ? 'on' : ''}">Activity log</a><a href="/scraped">All scraped jobs</a>
  <span style="margin-left:auto"></span><a href="/export/events.csv">Log CSV</a><a href="/export/jobs.csv">Jobs CSV</a></div>`;
  if (view === 'scraped') {
    const rows = status === 'manual' ? db.prepare(`SELECT * FROM jobs WHERE source = 'manual' ORDER BY id DESC LIMIT 1500`).all()
      : status ? db.prepare(`SELECT * FROM jobs WHERE status = ? ORDER BY id DESC LIMIT 1500`).all(status)
      : db.prepare(`SELECT * FROM jobs ORDER BY id DESC LIMIT 1500`).all();
    const cnt = db.prepare(`SELECT status, COUNT(*) n FROM jobs GROUP BY status ORDER BY n DESC`).all();
    const filters = `<a href="/logs?view=scraped">all</a> · <a href="/logs?view=scraped&status=manual">manual</a> · ` + cnt.map(c => `<a href="/logs?view=scraped&status=${esc(c.status)}">${esc(c.status)} (${c.n})</a>`).join(' · ');
    return `<div class="panel fill">${sub}<div class="meta" style="margin-bottom:8px">${filters}</div><div class="scroll">${table([
      ['Scraped', r => esc(r.scraped_at)], ['Job', r => `${jobTitle(r)}<div class="meta">#${r.id}</div>`], ['Recruiter', r => esc(r.recruiter_email ?? '')],
      ['Status', r => `<b>${esc(r.status)}</b><div class="meta">${esc(r.status_reason ?? '')}</div>`]], rows)}</div></div>`;
  }
  const rows = db.prepare(`SELECT * FROM events ORDER BY id DESC LIMIT 1500`).all();
  return `<div class="panel fill">${sub}<div class="scroll">${table([
    ['Time', r => esc(r.ts)], ['Level', r => r.level === 'error' ? `<span class="bad">error</span>` : r.level === 'warn' ? `<span class="warn">warn</span>` : esc(r.level)],
    ['Event', r => esc(r.type)], ['Job', r => r.job_id ? `#${r.job_id}` : ''], ['Message', r => esc(r.message)]], rows)}</div></div>`;
}

// ── Scraped: every posting the bot has read, with what it decided ─────────────

const SCRAPE_GROUPS = {
  drafted:  ['Drafted / applied', `status IN ('pending_approval','queued','sent','held','sending','failed','expired','approved')`],
  filtered: ['Filtered out', `status = 'filtered_out'`],
  low:      ['Low resume fit', `status = 'low_match'`],
  noemail:  ['No email', `status = 'no_email'`],
  skipped:  ['Skipped by you', `status = 'skipped'`],
  error:    ['Errors', `status IN ('error','no_resume')`],
  waiting:  ['Not read yet', `status = 'new'`],
};
export function scrapedPage({ show = '', day = 'today', q = '' } = {}) {
  const dayWhere = day === 'all' ? '1' : day === 'hour' ? `scraped_at >= datetime('now','localtime','-1 hour')` : `scraped_at >= date('now','localtime')`;
  const base = `source IS NOT 'manual' AND ${dayWhere}`;
  const manualBase = `source = 'manual' AND ${dayWhere}`;   // JDs you pasted on the Manual tab (#1001+)
  const manualCount = n(`SELECT COUNT(*) n FROM jobs WHERE ${manualBase}`);
  const tally = Object.entries(SCRAPE_GROUPS).map(([k, [label, w]]) => [k, label, n(`SELECT COUNT(*) n FROM jobs WHERE ${base} AND ${w}`)]);
  const total = n(`SELECT COUNT(*) n FROM jobs WHERE ${base}`);
  const terms = String(q).toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
  const like = (t) => `%${t.replace(/[\\%_]/g, '\\$&')}%`;
  const where = [show === 'manual' ? manualBase : base, SCRAPE_GROUPS[show]?.[1] ?? '1',
    ...terms.map(() => `lower(coalesce(title,'') || ' ' || coalesce(company,'') || ' ' || coalesce(recruiter_email,'') || ' ' || coalesce(recruiter_name,'') || ' ' || coalesce(location_jd, location_listed, '') || ' ' || coalesce(status_reason,'') || ' ' || id) LIKE ? ESCAPE '\\'`)].join(' AND ');
  const rows = db.prepare(`SELECT j.*, a.id app_id, a.status app_status, a.resume_folder,
                                  a.match_score app_match_score, a.ranking_json app_ranking_json
                           FROM (SELECT * FROM jobs WHERE ${where} ORDER BY id DESC LIMIT 1000) j LEFT JOIN applications a ON a.job_id = j.id
                           ORDER BY j.id DESC`).all(...terms.map(like));
  const matchInfo = (r) => {
    const ranking = JSON.parse(r.app_ranking_json ?? r.ranking_json ?? '[]');
    const selected = ranking.find(x => x.folder === r.resume_folder) ?? ranking[0];
    return {
      score: r.app_match_score ?? r.match_score,
      folder: r.resume_folder ?? selected?.folder,
      missing: selected?.missing ?? [],
    };
  };
  const url = (o) => '/scraped?' + new URLSearchParams({ show, day, q, ...o }).toString();
  const chip = (on, href, label) => `<a href="${esc(href)}" class="${on ? 'on' : ''}">${label}</a>`;
  const open = (r) => !r.app_id ? '' : ['draft', 'held', 'failed'].includes(r.app_status) ? `<a href="/${r.source === 'manual' ? 'manual' : 'review'}?open=${r.app_id}">open draft</a>` : `<a href="/app/${r.app_id}">view email</a>`;
  const actionScript = rows.some(r => r.status === 'low_match') ? `<script>
async function rescoreLowMatch(id, button) {
  button.disabled = true; button.textContent = 'Scoring…';
  try {
    const response = await fetch('/api/rematch-low/' + id, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Nvoids-Bot': '1' }, body: '{}' });
    const result = await response.json();
    if (!result.ok) throw new Error(result.error || 'Could not re-score this posting');
    location.reload();
  } catch (error) {
    button.disabled = false; button.textContent = 'Re-score'; alert(error.message);
  }
}</script>` : '';
  return `<div class="panel fill">
 <div class="subtabs">${chip(day === 'hour', url({ day: 'hour' }), 'Last hour')}${chip(day === 'today', url({ day: 'today' }), 'Today')}${chip(day === 'all', url({ day: 'all' }), 'All time')}
  <form method="get" action="/scraped" style="margin-left:auto;display:flex;gap:6px"><input type="hidden" name="show" value="${esc(show)}"><input type="hidden" name="day" value="${esc(day)}">
  <input name="q" value="${esc(q)}" placeholder="Filter title, company, email, reason…" style="width:260px"><button class="small">Filter</button></form>
  <a href="/export/jobs.csv">CSV</a></div>
 <div class="subtabs" style="flex-wrap:wrap">${chip(!show, url({ show: '' }), `All <b>${total}</b>`)}${tally.map(([k, label, c]) => chip(show === k, url({ show: k }), `${label} <b>${c}</b>`)).join('')}${chip(show === 'manual', url({ show: 'manual' }), `Manual JDs <b>${manualCount}</b>`)}</div>
 <div class="scroll">${rows.length ? table([
  ['Posted', r => `${esc((r.posted_raw || '').replace(/\s+/g, ' ').trim())}<div class="meta">read ${esc((r.scraped_at || '').slice(11, 16))}</div>`],
  ['Job', r => `${jobTitle(r)}<div class="meta">#${r.id}${r.company ? ' · ' + esc(r.company) : ''}${(r.location_jd || r.location_listed) ? ' · ' + esc(r.location_jd || r.location_listed) : ''}</div>`],
  ['Recruiter', r => `${esc(r.recruiter_name ?? '')}<div class="meta">${esc(r.recruiter_email ?? '')}</div>`],
  ['Decision', r => {
    const info = matchInfo(r);
    const missing = r.status !== 'low_match' ? '' : `<div class="meta">Not found in best resume: ${info.missing.length ? info.missing.map(esc).join(', ') : r.ranking_json ? 'none among detected skills' : 'details unavailable for this older result'}</div>`;
    return `<b>${esc(r.status)}</b><div class="meta">${esc(r.status_reason ?? '')}</div>${missing}`;
  }],
  ['Resume', r => {
    const info = matchInfo(r);
    return info.folder ? `folder ${esc(info.folder)}<div class="meta">${info.score ?? '?'}%</div>` : '';
  }],
  ['', r => `${open(r)}${r.status === 'low_match' ? ` <button class="small" onclick="rescoreLowMatch(${r.id},this)">Re-score</button>` : ''}`]], rows) : '<p class="meta">Nothing here for this filter.</p>'}
 ${rows.length >= 1000 ? '<p class="meta">Showing the newest 1000. Narrow it with the filter.</p>' : ''}</div></div>${actionScript}`;
}

// ── Health ────────────────────────────────────────────────────────────────────

export function healthPage() {
  const c = counts();
  const lastPoll = getState('last_poll_at', '');
  const pollAgeMin = lastPoll ? Math.round((Date.now() - Date.parse(lastPoll.replace(' ', 'T'))) / 60000) : null;
  const resumes = listResumeFiles();
  const errors24 = n(`SELECT COUNT(*) n FROM events WHERE level = 'error' AND ts >= datetime('now','localtime','-1 day')`);
  const stuck = n(`SELECT COUNT(*) n FROM applications WHERE status = 'sending'`);
  let dbSize = '';
  try { dbSize = `${(statSync(join(config.dataDir, 'nvoids-bot.db')).size / 1e6).toFixed(1)} MB` } catch {}
  const ramp = [0, 2, 4, 6, 8].map(d => { const x = new Date(Date.now() + d * 86_400_000); return `${ymd(x).slice(5)}: ${dailyCap(x)}` }).join(' · ');
  const check = (ok, title, detail) => `<div class="check"><i class="${ok === true ? 'ok' : ok === false ? 'bad' : 'warn'}">${ok === true ? '✓' : ok === false ? '✗' : '⚠'}</i><div><b>${title}</b><span class="meta">${detail}</span></div></div>`;
  const watcherPaused = getState('watcher_paused', '0') === '1';
  return `<div class="grid g2 fill" style="align-content:start">
<div class="panel"><h3>Sending</h3>
 ${check(emailConfigured(), 'Gmail', emailConfigured() ? `${esc(config.gmailUser)} · <button class="small" onclick="verify(this)">Test login</button> <span id="vmsg"></span>` : 'GMAIL_USER / GMAIL_APP_PASSWORD missing in .env')}
 ${check(!c.q.paused, 'Sending', c.q.paused ? 'paused (header ▶ Sending to resume)' : 'on')}
 ${check(c.q.dryRun ? null : true, 'Dry run', c.q.dryRun ? 'ON — nothing is really sent (DRY_RUN=true)' : 'off — emails really go out')}
 ${check(stuck ? false : true, 'Stuck sends', stuck ? `${stuck} email(s) stuck in “sending”` : 'none')}
 ${check(true, 'Daily cap', `nvoids today ${c.q.dailyCapSentToday}/${c.q.cap} · total sent ${c.q.sentToday} · ramp ${ramp}`)}
 <div class="check"><i class="${getCcEmails().length ? 'ok' : 'warn'}">${getCcEmails().length ? '✓' : '⚠'}</i><div><b>Default CC recipients</b><span class="meta">Automatically added to drafts unless you change that draft's CC. This dashboard setting overrides CC_EMAILS in .env. Saved addresses in each CC dropdown are optional suggestions.</span><div style="display:flex;gap:6px;margin-top:6px"><input id="cc-emails" type="text" value="${esc(getCcEmails().join(', '))}" placeholder="name@example.com, another@example.com" style="flex:1;min-width:180px"><button class="small" onclick="saveCc(this)">Save default CC</button></div><span id="cc-msg" class="meta"></span></div></div>
</div>
<div class="panel"><h3>Watcher &amp; data</h3>
 ${check(watcherPaused ? null : pollAgeMin !== null && pollAgeMin < 10 && getState('last_poll_ok', '1') === '1', 'nvoids watcher', watcherPaused ? 'paused' : lastPoll ? `last check ${esc(lastPoll)} (${pollAgeMin} min ago)${getState('last_poll_ok', '1') === '1' ? '' : ' — FAILED'}` : 'never checked')}
 ${(() => { const b = breakerState(); return check(b.until > Date.now() ? false : b.failures ? null : true, 'Circuit breaker', b.until > Date.now() ? `open — ${b.failures} failed checks; retrying at ${new Date(b.until).toLocaleTimeString()}` : b.failures ? `${b.failures} failed check(s) in a row` : 'closed (nvoids reachable)') })()}
 ${check(true, 'nvoids layout', getState('nvoids_layout', '') === 'old' ? 'Old site (job_details.jsp) — handled' : getState('nvoids_layout', '') ? 'New site (j_details.jsp)' : 'Not checked yet')}
 ${check(true, 'Rescue missed postings', `<span style="display:inline-flex;gap:6px;align-items:center">read back <input id="rh" type="number" min="1" max="48" value="6" style="width:64px;padding:3px 6px"> hours <button class="small" onclick="doRescue(this)">Rescue</button> <span id="rmsg"></span></span>`)}
 ${check(resumes.length > 0, 'Resumes', resumes.length ? `${resumes.length} found: ${resumes.map(r => esc(r.name)).join(', ')}` : `none found in ${esc(config.resumesDir)}`)}
 ${check(existsSync(join(ROOT, 'resume-lanes.json')) ? true : null, 'Resume lanes', 'resume-lanes.json (default folder, margin, title lanes)')}
 ${check(errors24 ? null : true, 'Errors (24h)', `${errors24} — see Logs`)}
 ${check(true, 'Database', `${dbSize} · ${n('SELECT COUNT(*) n FROM jobs')} jobs · ${n('SELECT COUNT(*) n FROM applications')} drafts/emails`)}
 ${check(existsSync(HISTORY_PATH), 'Sent_History.md', existsSync(HISTORY_PATH) ? esc(HISTORY_PATH) : 'not created yet')}
</div></div>
<script>async function doRescue(b){ b.disabled = true; const m = document.getElementById('rmsg'); m.textContent = 'reading nvoids… (can take a few minutes)';
  const j = await post('/api/rescue', { hours: Number(document.getElementById('rh').value) }); b.disabled = false;
  m.textContent = j.ok ? j.found + ' missed posting(s), ' + j.drafted + ' new draft(s)' : j.error; m.className = j.ok ? 'ok' : 'bad' }
async function saveCc(b){ const input = document.getElementById('cc-emails'), msg = document.getElementById('cc-msg'); b.disabled = true;
  const j = await post('/api/cc', { emails: input.value }); b.disabled = false;
  if (j.ok) { input.value = j.emails.join(', '); msg.textContent = 'Saved as the default. Queued emails keep their selected CC addresses.'; msg.className = 'meta ok' }
  else { msg.textContent = j.error || 'Could not save CC recipients.'; msg.className = 'meta bad' }
}
async function verify(b){ b.disabled = true; const j = await post('/api/verify-email'); b.disabled = false; const m = document.getElementById('vmsg'); m.textContent = j.ok ? 'login OK' : j.error; m.className = j.ok ? 'ok' : 'bad' }</script>`;
}

export { CSS, CLIENT_JS };
