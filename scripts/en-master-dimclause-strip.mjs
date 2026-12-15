#!/usr/bin/env node
/**
 * POINT 2 (Tarmo 2026-12-15): targeted deterministic removal of the dimension CLAUSE
 * from EN-master prose (description_en_clean / _base, + title_en_* if present) for
 * products where the prose dimension CONTRADICTS the source Product Size
 * (= reconcile'd structured dims). Faithful hits (prose dim IS in source) are KEPT.
 *
 * SSoT input: reports/en-master-fab-scan-2026-12-15.json (309 EN hits, each {id, old, new, fieldHits}).
 * Classification: OLD triple present in source number-set  -> FAITHFUL -> keep.
 *                 OLD triple NOT in source                 -> TARGET   -> strip clause.
 * Removal: high-confidence connector patterns; grammar gate FAIL-CLOSED -> SKIP + signal (no bad grammar emitted).
 * Backfill only (HARD RULE #5 hook = GEN-level durable fix, flagged as signal/follow-up).
 *
 * Usage:
 *   node scripts/en-master-dimclause-strip.mjs            # DRY: preview + counts, NO write
 *   node scripts/en-master-dimclause-strip.mjs --execute  # LIVE: stack-lock + UPDATE + undo + Telegram
 */
import { execSync } from 'node:child_process';
import fs from 'node:fs';

const EXECUTE = process.argv.includes('--execute');
const REPO = '/opt/xlmarket-github';
const SCAN = `${REPO}/reports/en-master-fab-scan-2026-12-15.json`;
const TS = new Date().toISOString().replace(/[:.]/g,'-').slice(0,19);
const UNDO = `/opt/eumotors-tasks/reports/en-master-dimclause-undo-${TS}.json`;
const PREVIEW = `${REPO}/reports/en-master-dimclause-strip-${TS.slice(0,10)}.md`;

const DB = execSync(`docker ps --format '{{.Names}}' | grep '^db-k33g' | head -1`).toString().trim();
if(!DB){ console.error('no db container'); process.exit(1); }
function psql(sql){ return execSync(`docker exec -i "${DB}" psql -U xlmarket -d xlmarket -tA -v ON_ERROR_STOP=1`,{input:sql,maxBuffer:256*1024*1024}).toString(); }

const scan = JSON.parse(fs.readFileSync(SCAN,'utf8'));
const hits = scan.hits;
const ids = [...new Set(hits.map(h=>h.id))];

// ---- pull all needed fields + source text ----
const byId = {};
for(let i=0;i<ids.length;i+=200){
  const chunk = ids.slice(i,i+200).map(x=>`'${x}'`).join(',');
  const sql = `SELECT coalesce(json_agg(json_build_object(
    'id',id,'title',title,
    'tc',metadata->>'title_en_clean','tb',metadata->>'title_en_base',
    'dc',metadata->>'description_en_clean','db',metadata->>'description_en_base',
    'sd',metadata->>'sanitized_description','srd',metadata->>'sanitized_rich_description',
    'specs',metadata->>'specs','desc',description)),'[]')
    FROM product WHERE id IN (${chunk});`;
  for(const r of JSON.parse(psql(sql))) byId[r.id]=r;
}

// ---- source number set (for faithful classification) ----
function nums(s){ if(!s) return []; const o=[]; const re=/\d+(?:[.,]\d+)?/g; let m; while((m=re.exec(s))) o.push(parseFloat(m[0].replace(',','.'))); return o; }
function approxIn(v,set,tol){ return set.some(x=>Math.abs(x-v)<=tol); }
function srcSet(r){
  const n=[].concat(nums(r.sd),nums(r.srd),nums(r.specs),nums(r.desc),nums(r.title));
  return n.concat(n.map(x=>x*10),n.map(x=>x/10),n.map(x=>+(x/2.54).toFixed(2)),n.map(x=>+(x*2.54).toFixed(2)));
}
function faithful(h,r){
  const ext=srcSet(r); const o=h.old;
  const trip=[o.high,o.wide,o.long].filter(v=>typeof v==='number');
  if(trip.length<3) return false;
  return trip.every(v=>approxIn(v,ext,Math.max(0.5,v*0.04)));
}

// ---- dimension-clause removal (deterministic; specific rules BEFORE generic) ----
const DIM = String.raw`\d+(?:[.,]\d+)?\s*(?:[x×*]|by)\s*\d+(?:[.,]\d+)?\s*(?:[x×*]|by)\s*\d+(?:[.,]\d+)?\s*(?:cm|mm|m|in|inch(?:es)?|")?`;
// ORDER MATTERS: specific connectors first, generic trailing LAST.
const RULES = [
  // --- sentence-initial participial "Measuring DIM[ and weighing W], <Rest>" -> "<Rest>" (keep main clause) ---
  { re: new RegExp(String.raw`(^|[.!?]\s+)Measuring\s+${DIM}(?:\s+and\s+weigh\w+\s+[\d.,]+\s*(?:kg|lbs?|g)\b(?:\s*\([^)]*\))?)?,\s+([a-z])`, 'i'),
    repl: (m,pre,ch)=> `${pre}${ch.toUpperCase()}` },
  // --- keep-tail variants (preserve following "and <verb>" content) ---
  // "X measures DIM and weighs W" -> "X weighs W"
  { re: new RegExp(String.raw`\s+(?:that\s+)?measur(?:es|ing)\s+${DIM}\s+and\s+`, 'i'), repl: ' ' },
  { re: new RegExp(String.raw`\s+with\s+(?:overall\s+)?dimensions?\s+of\s+${DIM}\s+and\s+`, 'i'), repl: ' ' },
  // --- drop-tail: "weighs W and measures/dimensions-of DIM" ---
  { re: new RegExp(String.raw`,?\s+and\s+(?:it\s+)?(?:has\s+)?(?:overall\s+)?dimensions?\s+of\s+${DIM}`, 'i'), repl: '' },
  { re: new RegExp(String.raw`,?\s+and\s+(?:it\s+)?pack(?:s|ing)\s+(?:down\s+)?(?:in)?to\s+(?:a\s+bag\s+)?(?:measuring\s+)?${DIM}`, 'i'), repl: '' },
  { re: new RegExp(String.raw`,?\s+and\s+(?:it\s+)?measur(?:es|ing)\s+${DIM}`, 'i'), repl: '' },
  // bracketed by commas: ", measuring DIM," -> remove whole clause + both commas
  { re: new RegExp(String.raw`,\s+measur(?:es|ing)\s+${DIM},`, 'i'), repl: '' },
  { re: new RegExp(String.raw`,\s+with\s+dimensions?\s+of\s+${DIM},`, 'i'), repl: '' },
  // "with (overall) dimensions of DIM" (subordinate, trailing)
  { re: new RegExp(String.raw`\s+with\s+(?:overall\s+)?dimensions?\s+of\s+${DIM}`, 'i'), repl: '' },
  // sentence-initial "Measuring DIM, " -> drop + capitalize next word
  { re: new RegExp(String.raw`^Measuring\s+${DIM},?\s+`, 'i'), repl: '', cap: true },
  // GENERIC trailing "... measures DIM" / "... measuring DIM" (sentence tail, no "and")
  { re: new RegExp(String.raw`,?\s+(?:that\s+)?measur(?:es|ing)\s+${DIM}`, 'i'), repl: '' },
];

function cleanup(s){
  return s
    .replace(/\s{2,}/g,' ')
    .replace(/\s+([,.;:])/g,'$1')
    .replace(/,\s*,/g,',')
    .replace(/\.\s*\./g,'.')
    .replace(/,\s*\./g,'.')
    .replace(/\(\s+/g,'(')
    .replace(/\s+\)/g,')')
    .trim();
}
// SSoT artefact detector — used as the gate for BOTH paths AND the final QA re-scan.
function artefacts(a){
  const out=[];
  if(new RegExp(DIM,'i').test(a)) out.push('dim-left');
  if(/\b(?:and|with|of|plus)\s*(?:[.,;:]|$)/i.test(a)) out.push('dangling');
  if(/(?:^|[.!?]\s+)(?:The|This|It|Its|A|An|Each|These|Those)\s+[\w-]+(?:\s+[\w-]+){0,3}\s+and\s+(?:weigh|measur|ha\b|is\b|are\b|pack|fold|come|offer|hold)/i.test(a)) out.push('stranded-noun');
  // orphaned measure-verb ONLY when immediately followed by punct/end (NOT "measuring scoops"/"tape measures")
  if(/\b(?:measures|measuring)\s*(?:[.,;:]|$)/i.test(a)) out.push('orphan-measure');
  if(/\bdimensions?\s+of\s*(?:[.,;:]|$)/i.test(a)) out.push('orphan-dim');
  if(/[,.;:]\s*[,.;:]/.test(a)) out.push('double-punct');
  if(/\.\s+[a-z]/.test(a)) out.push('lower-start');
  if(/^[a-z]/.test(a)) out.push('field-lower');
  if(/\s{2,}/.test(a)) out.push('double-space');
  if(!/[.!?]"?\)?$/.test(a.trim())) out.push('no-terminal');
  return out;
}
function gateOK(before, after){
  if(after===before) return false;
  if(after.length < before.length*0.30) return false;   // over-removed
  return artefacts(after).length === 0;
}
function applyRules(text){
  for(const rule of RULES){
    if(rule.re.test(text)){
      let out = text.replace(rule.re, rule.repl);
      if(rule.cap) out = out.replace(/^\s*([a-z])/, (x,c)=>c.toUpperCase());
      out = cleanup(out);
      out = out.replace(/^\s*([a-z])/, (x,c)=>c.toUpperCase());
      return cleanup(out);
    }
  }
  return null;
}
// split into sentences — ONLY at a terminator followed by whitespace + capital/quote/digit-start,
// so decimal points ("47.2") and mid-number periods are NOT treated as sentence boundaries.
function sentences(t){
  const parts = t.split(/(?<=[.!?]["')\]]?)\s+(?=[A-Z"'(])/);
  return parts.length ? parts : [t];
}
function stripField(text){
  if(!text) return { ok:false, out:text, reason:'empty' };
  // 1) try clause-level removal
  const clause = applyRules(text);
  if(clause && gateOK(text, clause)) return { ok:true, out:clause, reason:'clause' };
  // 2) fallback: remove the WHOLE sentence that contains the dim
  const sents = sentences(text);
  const dimRe = new RegExp(DIM,'i');
  const kept = sents.filter(s=>!dimRe.test(s));
  if(kept.length === sents.length) return { ok:false, out:text, reason:'no-dim-sentence' };
  if(kept.length === 0) return { ok:false, out:text, reason:'would-empty' };
  let out = cleanup(kept.join(' '));
  out = out.replace(/^\s*([a-z])/, (x,c)=>c.toUpperCase());
  // final safety: SAME artefact gate as clause path (SSoT)
  if(out.length < text.length*0.3) return { ok:false, out:text, reason:'sent-over-removed' };
  const art = artefacts(out);
  if(art.length) return { ok:false, out:text, reason:'sent-'+art.join(',') };
  return { ok:true, out, reason:'sentence' };
}

// ---- process ----
let faithfulN=0, targetN=0, stagedN=0, signalN=0, sentSamples=0;
const staged=[]; const signal=[]; const samples=[]; const methodTally={};
for(const h of hits){
  const r = byId[h.id]; if(!r){ signal.push({id:h.id,reason:'missing-product'}); signalN++; continue; }
  if(faithful(h,r)){ faithfulN++; continue; }
  targetN++;
  // affected fields from fieldHits
  const fields = [...new Set(h.fieldHits.map(f=>f.field))];
  const edits = {}; let allClean=true; const reasons=[]; const methods=new Set();
  for(const f of fields){
    const res = stripField(r[f]);
    if(res.ok){ edits[f]=res.out; methods.add(res.reason); } else { allClean=false; reasons.push(`${f}:${res.reason}`); }
  }
  if(allClean && Object.keys(edits).length){
    const method=[...methods].join('+');
    staged.push({ id:h.id, old:h.old, new:h.new, fields:Object.keys(edits), edits, method, before:Object.fromEntries(fields.map(f=>[f,r[f]])) });
    stagedN++;
    methodTally[method]=(methodTally[method]||0)+1;
    if(samples.length<16 || (method.includes('sentence') && sentSamples<6)){
      const f=Object.keys(edits)[0];
      samples.push({id:h.id, field:f, method, before:r[f], after:edits[f]});
      if(method.includes('sentence')) sentSamples++;
    }
  } else {
    signal.push({id:h.id, reason:reasons.join(',')||'no-field', old:h.old, fields}); signalN++;
  }
}

// ---- independent QA re-scan over ALL staged 'after' values (belt + suspenders) ----
// Uses the SAME artefacts() SSoT the gate uses → by construction staged edits are clean.
const qaBad=[];
for(const st of staged){
  for(const f of st.fields){
    const a = st.edits[f];
    const issues = artefacts(a);
    if(issues.length) qaBad.push({id:st.id, f, issues, after:a});
  }
}
console.log(`QA re-scan: ${qaBad.length} staged edits with artefacts (MUST be 0 before execute)`);
if(qaBad.length){ for(const q of qaBad.slice(0,20)) console.log(`  ${q.id}[${q.f}] ${q.issues.join(',')}`); }

// ---- preview report ----
let md = `# EN-master mõõdu-klausli strip (punkt 2) — ${TS}\n\n`;
md += `- Fab-skänn sisend: ${hits.length} EN tabamust (0 ET).\n`;
md += `- FAITHFUL (prose-mõõt allikas olemas → KEEP, signaal): **${faithfulN}**\n`;
md += `- TARGET (prose-mõõt vastuolus allikaga → strip): **${targetN}**\n`;
md += `  - staged (puhas klausli-eemaldus, värav OK): **${stagedN}**\n`;
md += `  - signal (fail-closed: väravat ei läbinud, EI toimetata): **${signalN}**\n\n`;
md += `- meetod: ${JSON.stringify(methodTally)}\n\n`;
md += `## Näidised (before → after)\n\n`;
for(const s of samples){
  md += `**${s.id}** [${s.field}] _(${s.method})_\n\n`;
  md += `- enne: ${s.before}\n`;
  md += `- pärast: ${s.after}\n\n`;
}
md += `## Signal-nimekiri (${signal.length}) — fail-closed, vajab GEN-tasandi parandust / käsitsi\n\n`;
for(const s of signal.slice(0,60)) md += `- ${s.id} — ${s.reason}\n`;
fs.writeFileSync(PREVIEW, md);
console.log(`faithful=${faithfulN} target=${targetN} staged=${stagedN} signal=${signalN}`);
console.log(`preview → ${PREVIEW}`);

if(!EXECUTE){
  console.log('\nDRY — ei kirjuta. Üle vaadata preview, siis --execute.');
  process.exit(0);
}

// ---- EXECUTE: hard safety — never write if QA found any artefact ----
if(qaBad.length){
  console.error(`ABORT: ${qaBad.length} staged edits failed QA re-scan — EI kirjuta midagi (fail-closed).`);
  process.exit(1);
}
// ---- EXECUTE: stack-lock + UPDATE + undo ----
const { acquireStackLock } = await import(`${REPO}/scripts/lib/stack-lock.mjs`);
const release = await acquireStackLock({ holder:'en-master-dimclause-strip', waitMs: Number(process.env.XL_DBWRITE_WAIT_MS)||60_000 });
try{
  const undoRows = [];
  let done=0;
  for(const st of staged){
    // build jsonb_set chain for each edited field (base64 to avoid shell/JSON mangling)
    const sets = st.fields.map(f=>{
      const key = f==='tc'?'title_en_clean':f==='tb'?'title_en_base':f==='dc'?'description_en_clean':'description_en_base';
      const b64 = Buffer.from(st.edits[f],'utf8').toString('base64');
      return `, '{${key}}', to_jsonb(convert_from(decode('${b64}','base64'),'UTF8'))`;
    }).join('');
    const sql = `UPDATE product SET metadata = jsonb_set(jsonb_set(metadata${sets.replace(/^, /,', ')}` +
      '' + `)${''}, '{dimclause_stripped}', 'true'::jsonb) WHERE id='${st.id}';`;
    // simpler: nest jsonb_set calls
    let expr='metadata';
    for(const f of st.fields){
      const key = f==='tc'?'title_en_clean':f==='tb'?'title_en_base':f==='dc'?'description_en_clean':'description_en_base';
      const b64=Buffer.from(st.edits[f],'utf8').toString('base64');
      expr=`jsonb_set(${expr}, '{${key}}', to_jsonb(convert_from(decode('${b64}','base64'),'UTF8')))`;
    }
    expr=`jsonb_set(${expr}, '{dimclause_stripped}', 'true'::jsonb)`;
    const out = psql(`UPDATE product SET metadata=${expr} WHERE id='${st.id}'; `).trim();
    undoRows.push({ id:st.id, before:st.before, fields:st.fields });
    done++;
  }
  fs.writeFileSync(UNDO, JSON.stringify({ ts:TS, count:done, rows:undoRows }, null, 2));
  console.log(`\nEXECUTE: ${done} toodet toimetatud. undo → ${UNDO}`);
  // Telegram (no secrets)
  try{
    const { sendTelegram } = await import(`${REPO}/scripts/lib/spend-guard.mjs`);
    await sendTelegram(`✂️ EN-master mõõdu-klausel: ${done} toodet (dc/db) puhastatud vigasest mõõdust (allikaga vastuolus). ${faithfulN} faithful jäi. ${signalN} signal (fail-closed). undo olemas.`);
  }catch(e){ console.error('telegram skip:', e.message); }
} finally {
  release();
}
