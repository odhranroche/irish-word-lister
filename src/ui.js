// =====================================================================  input: words from any text
const KEEP_SINGLE = new Set(['a', 'á', 'é', 'i', 'í', 'ó']);
// Months, days and seasons are written with a capital but are ordinary vocabulary, never names
const CALENDAR = new Set(['eanáir', 'feabhra', 'márta', 'aibreán', 'aibreáin', 'bealtaine', 'meitheamh', 'meithimh', 'iúil', 'lúnasa', 'fómhar',
  'fómhair', 'samhain', 'samhna', 'nollaig', 'nollag', 'luan', 'luain', 'máirt', 'céadaoin', 'déardaoin', 'aoine', 'satharn', 'sathairn',
  'domhnach', 'domhnaigh', 'meán', 'cáisc', 'cásca', 'gaeilge', 'béarla', 'gaeltacht', 'gaeltachta']);
let ALL = [], NAMES = [], SHORT = [];   // NAMES: words left out as names, English words or acronyms (r.kind)
let namesKept = new Set();             // left-out words the user put back
// The first letter after a lower-case mutation is the real initial: nGaillimh, mBaile, gCorcaigh, hÉireann, tSionainn, d'Éirinn
const capital = (t) => /^(?:t-?|n-?|h-?|m(?=B)|g(?=C)|b(?=P)|d(?=T)|bh(?=F)|[dbm]['’])?\p{Lu}/u.test(t);
const _ib = new Map();
function irishBase(w) {
  if (!DICT.ready) return false;
  if (!_ib.has(w)) _ib.set(w, bases(w).some(([b]) => DICT.forms.has(b)));
  return _ib.get(w);
}
// Longest word kept. Irish words run to about 30 letters; anything longer is not a word, and a huge token would
// make the similarity checks slow enough to freeze the page.
const MAX_WORD = 40;
// What separates the two sides of a bilingual list: teach - house, teach = house, teach (house), teach,house in a CSV, or a tab.
// Quotation marks separate too, as an Irish text may quote English.
// A comma and a space only counts in a short line (teach, house), as it is also ordinary punctuation.
const SIDES = /[\t=;:|()[\]–—"“”«»]|(?:^|\s)-+(?=\s|$)|,(?!\s)|\s{3,}/;
const SHORT_LINE = 6;
// Irish uses an apostrophe only after a first d, b, m or s (d'ól, m'athair, s'againne); anything else is English (it's, he's, Tom's)
const englishApostrophe = (w) => w.includes("'") && !/^[dbms]'\p{L}{2,}$/u.test(w);
// English phrases inside an Irish sentence (At the Hawk's Well): words in a row that are English, may be English (at, art) or are
// unknown and written without fadas, when at least two of them can only be English. Gives true for each word of such a phrase.
// An Irish word at either end is not part of it (…Hawk's Well sa bhliain), unless it has a capital (At…).
function englishPhrases(words, asWritten) {
  const out = words.map(() => false);
  for (let k = 0; k < words.length; k++) {
    let sure = 0, j = k;
    for (; j < words.length; j++) {
      const w = words[j], irish = known(w) || irishBase(w);
      if (englishApostrophe(w) || (ENGLISH.has(w) && !irish)) sure++;
      else if (!ENGLISH.has(w) && (irish || !/^[a-z-]+$/.test(w))) break;
    }
    let from = k, to = j;
    const edge = (n) => known(words[n]) && !capital(asWritten[n]);
    while (from < to && edge(from)) from++;
    while (to > from && edge(to - 1)) to--;
    if (sure >= 2) out.fill(true, from, to);
    k = j;
  }
  return out;
}
function extract(text) {
  // NFC joins letters typed as a base letter plus a combining accent (a + ´ → á), common in text from macOS.
  // Invisible format characters (zero-width spaces, direction overrides, byte-order marks) are dropped.
  text = text.normalize('NFC').replace(/[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g, '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    // a run of 200+ characters without a space is not text (and would make the patterns below slow)
    .replace(/\S{200,}/g, ' ')
    // web links and e-mail addresses
    .replace(/(?:https?:\/\/|www\.)\S+|[^\s@]+@[^\s@]+\.[^\s@]+/gi, ' ')
    // optional letters in brackets: c(h)uid → cuid, Ceist(eanna) → Ceist
    .replace(/(\p{L}+)\(\p{L}+\)(\p{L}*)/gu, (m, a, c) => a + c);
  const rows = new Map();
  // sentences, lines, table cells, list markers. No lookbehind here: Safari before 16.4 can't read it, and the page would never start
  // The full stop after an initial doesn't end a sentence (W. B. Yeats)
  for (const sent of text.replace(/(\p{L}*)([.!?:;])\s+/gu, (m, w, p) => (p === '.' && /^\p{Lu}$/u.test(w) ? m.replace(/\s+/, ' ') : w + p + '\n')).split(/\n+|\s[\/|]\s|\)\s/)) {
    const ctx = sent.trim().replace(/\s+/g, ' ').slice(0, 220);
    const toks = [], side = [];         // side: which part of the line each word is in
    const short = sent.trim().split(/\s+/).length <= SHORT_LINE;
    let end = 0;
    for (const m of sent.matchAll(/\p{L}+(?:['’-]\p{L}+)*/gu)) {
      // an ending written as an example ('-áil', -áin) is not a word
      if (m.index > 0 && sent[m.index - 1] === '-' && !/\p{L}/u.test(sent[m.index - 2] || '')) continue;
      if (m[0].length > MAX_WORD) continue;
      const gap = sent.slice(end, m.index);
      side.push((side[side.length - 1] || 0) + (toks.length && (SIDES.test(gap) || (short && /,\s/.test(gap))) ? 1 : 0));
      end = m.index + m[0].length;
      toks.push(m[0]);
    }
    const norms = toks.map(norm);
    // Is this sentence, or this side of a bilingual list, English? Count words that are only English against words the
    // dictionary knows as Irish (words that are both, like is, an, go, count for neither). Decides homographs like
    // 'the' (te lenited).
    const en = [], ga = [];
    norms.forEach((w, k) => {
      const s = side[k];
      if (ENGLISH.has(w)) { if (!known(w)) en[s] = (en[s] || 0) + 1; return; }
      if (known(w) || irishBase(w)) ga[s] = (ga[s] || 0) + 1;              // mutated Irish (bhí, mhaith) counts as Irish too
    });
    const phrase = englishPhrases(norms, toks);
    const english = (k) => phrase[k] || (en[side[k]] > 0 && en[side[k]] >= 2 * (ga[side[k]] || 0));
    // places of more than one word: Baile Átha Cliath, Béal Feirste, Co. an Chláir
    const place = new Set();
    for (let k = 0; k < toks.length; k++) {
      if (!capital(toks[k])) continue;
      for (const p of PLACE_PHRASES) {
        if (k + p.length > toks.length) continue;
        const hit = p.every((pw, j) => norms[k + j] === pw || bases(norms[k + j]).some(([b]) => b === pw));
        if (hit) for (let j = 0; j < p.length; j++) if (capital(toks[k + j])) place.add(k + j);
      }
    }
    // Surnames: Ó Briain, Ní Dhónaill, Mac Cárthaigh, Mac an Ghoill. Many are also ordinary genitives, so the word before decides.
    // At the start of a sentence Ó and Ní are rather 'from' and 'is not', and a people is not a surname (Ní Gaeilgeoir mé).
    for (let k = 1; k < toks.length; k++) {
      if (!capital(toks[k]) || toks[k] === toks[k].toUpperCase()) continue;
      const j = toks[k - 1] === 'an' ? k - 2 : k - 1, before = toks[j] || '';
      if (/^(?:Mac|Mhic|Nic|Mag|Nig)$/.test(before) || (j === k - 1 && j > 0 && (/^(?:Ó|Uí)$/.test(before)
        || (before === 'Ní' && !forms(norms[k]).some((f) => CASING.has(f) && !CASING.get(f).has(f)))))) place.add(k);
    }
    toks.forEach((t, k) => {
      const w = norms[k];
      if (!w || (w.length === 1 && !KEEP_SINGLE.has(w))) return;
      let r = rows.get(w);
      if (!r) rows.set(w, r = { w, disp: t, ctx, count: 0, enCount: 0, lower: false, mid: false, place: 0, caps: true });
      r.count++;
      if (english(k)) r.enCount++;
      const cap = capital(t);
      if (!cap) r.lower = true;
      else if (k > 0 && t !== t.toUpperCase()) r.mid = true;      // capitalised in mid-sentence
      if (t !== t.toUpperCase() || letters(t) < 2) r.caps = false;  // every occurrence in capitals: a heading or acronym
      if (place.has(k)) r.place++;
    });
  }
  return [...rows.values()];
}
const forms = (w) => [w, ...bases(w).map(([b]) => b)];
const listedName = (f) => PROPER.has(f) || PLACES.has(f) || FIRST_NAMES.has(f);
// A name on the lists, or a form of one that BuNaMo files as a noun (Pheadair: Peadar, Gaillimhe: Gaillimh)
function isName(f) {
  if (listedName(f)) return true;
  const ls = (DICT.forms.get(f) || []).map(([i]) => DICT.lemmas[i].lemma);
  return ls.length > 0 && ls.every((l) => /^\p{Lu}/u.test(l) && listedName(l.toLowerCase()));
}
// Why a word is left out of the list, or '' to keep it
function leftOut(r) {
  const fs = forms(r.w);
  const irish = fs.some(known);
  if (r.caps && !irish && letters(r.w) <= 5) return 'acronym';               // TEG, TD
  if (OPT.eng && englishApostrophe(r.w)) return 'english';
  // An English word is left out when no reading of it is Irish, or when it only ever appears in English sentences.
  // So 'the' in an English sentence is English, but 'oíche the' keeps the Irish word te.
  // A word only ever written with a capital, and capitalised mid-sentence, is a name even if it is also English (Marcus, Liberation).
  const capName = !r.lower && r.mid && !irish;
  if (OPT.eng && /^[a-z]+$/.test(r.w) && ENGLISH.has(r.w) && !capName && !fs.some(isName)
    && (!irish || r.enCount === r.count)) return 'english';
  // …and so is a rarer word that no list knows, when it is only used in English (thorn, playwright)
  if (OPT.eng && !irish && !capName && r.enCount === r.count && /^[a-z-]+$/.test(r.w) && !fs.some(isName)) return 'english';
  if (r.place === r.count) return 'name';               // only ever part of a longer name, even if it is a common word (Sinn Féin)
  if (fs.some((f) => CALENDAR.has(f) || FUNC.has(f))) return '';
  // A known name or place written in lower case (transcripts, subtitles) is still a name, unless some reading
  // of it is an ordinary Irish word (colm 'scar', ciara, máire are left alone in lower case only if the dictionary knows them)
  if (r.lower) {
    // BuNaMo files some names as nouns with a capital (Seán, Gaillimh): those don't count as ordinary words
    const common = fs.some((f) => FUNC.has(f) || (DICT.forms.get(f) || []).some(([i]) => !/^\p{Lu}/u.test(DICT.lemmas[i].lemma)));
    const named = fs.some(isName);
    return named && !common ? 'name' : '';
  }
  if (r.place || fs.some(isName)) return 'name';
  // Not a known name. A word the dictionary has, in any form, is a word with a capital (an tAire Oideachais, na Daltaí); only an
  // unknown word is taken for a name. A name kept by mistake is easy to see and remove, a word left out by mistake is not.
  if (!r.mid || irish) return '';
  return 'name';
}
function readOpts() {
  OPT = {
    noun: $('opt-noun').checked, adj: $('opt-adj').checked, abs: $('opt-abs').checked, verb: $('opt-verb').checked,
    irr: $('opt-irr').checked, vn: $('opt-vn').checked, vnall: $('opt-vnall').checked, prep: $('opt-prep').checked,
    dictonly: $('opt-dictonly').checked, short: $('opt-short').checked, shorthead: $('opt-shorthead').checked,
    eng: $('opt-eng').checked, th: Number($('opt-th').value),
  };
}
let SEP = Object.create(null);         // word kept separate in step 3 -> {from: the headword it left, dec: {pair id: earlier choice}}
const noChoices = () => ({ DEC: Object.create(null), removed: new Set(), SEP: Object.create(null), DROPPED: new Set(), namesKept: new Set() });
function setChoices(c) {
  ({ DEC, removed, SEP, DROPPED, namesKept } = c);
  store.set('decisions', DEC); store.set('removed', [...removed]); store.set('sep', SEP);
  store.set('dropped', [...DROPPED]); store.set('namesKept', [...namesKept]);
}
// Choices belong to one document. If the words now loaded are mostly different from the last document's
// (under 80% overlap), pair decisions, removals and kept names start clean, so nothing carries over.
// Small edits to the same text keep them.
function checkDocument(words) {
  if (!words.length) return;
  const prev = store.get('docWords', null);
  if (prev) {
    const a = new Set(prev), b = new Set(words);
    let both = 0; for (const w of b) if (a.has(w)) both++;
    const overlap = both / (a.size + b.size - both);
    if (overlap < 0.8) setChoices(noChoices());
  }
  store.set('docWords', words);
}
function prepare() {
  readOpts();
  ALL = extract($('input').value);
  checkDocument(ALL.map((r) => r.w));
  NAMES = [];
  if (DICT.ready) for (const r of ALL) { r.kind = leftOut(r); r.name = r.kind === 'name'; if (r.kind) NAMES.push(r); }
  SHORT = OPT.short ? ALL.filter((r) => !r.kind && letters(r.w) <= 2) : [];
  const out = new Set([...NAMES.filter((r) => !namesKept.has(r.w)), ...SHORT]);
  W = ALL.filter((r) => !out.has(r));
  idx = new Map(W.map((x, i) => [x.w, i]));
}
const KINDS = [['name', 'Names'], ['english', 'English'], ['acronym', 'Acronyms']];
function showFound() {
  const f = $('found');
  const empty = !$('input').value.trim();
  $('clear').hidden = empty;
  if (empty) { f.hidden = true; $('run').disabled = $('s2').disabled = $('s3').disabled = true; $('s1-sub').textContent = ''; return; }
  prepare();
  $('s2').disabled = $('s3').disabled = !ran || !W.length;
  f.hidden = false; f.textContent = '';
  f.append(el('p', null, el('b', null, W.length.toLocaleString()), ' words', SHORT.length ? el('span', { class: 'lbl' }, ` · ${SHORT.length} short words left out`) : null));
  if (NAMES.length) {
    f.append(el('p', { class: 'lbl' }, 'Left out. Click any to keep:'));
    const chips = el('div', { class: 'chips', lang: 'ga' });
    for (const [kind, title] of KINDS) {
      const rs = NAMES.filter((r) => r.kind === kind).sort((a, b) => a.w.localeCompare(b.w, 'ga'));
      if (!rs.length) continue;
      chips.append(el('span', { class: 'chipgroup' }, title));
      for (const r of rs) {
        chips.append(el('button', { class: 'chip', 'aria-pressed': String(namesKept.has(r.w)),
          onclick: () => { if (namesKept.has(r.w)) namesKept.delete(r.w); else namesKept.add(r.w); saveNames(); } }, kind === 'name' ? r.disp : r.w));
      }
    }
    f.append(chips);
  }
  $('run').disabled = !DICT.ready || !W.length;
  $('s1-sub').textContent = `${W.length.toLocaleString()} words`;
}
function saveNames() { store.set('namesKept', [...namesKept]); changed(); showFound(); }
let saveT = null;
function save() {
  clearTimeout(saveT);
  saveT = setTimeout(() => { readOpts(); store.set('input', $('input').value); store.set('opts', OPT); }, 300);
}
const OPT_KEYS = ['noun', 'adj', 'abs', 'verb', 'irr', 'vn', 'vnall', 'prep', 'dictonly', 'short', 'shorthead', 'eng'];
function restore() {
  $('input').value = store.get('input', '');
  const o = store.get('opts', null);
  if (o) {
    for (const k of OPT_KEYS) if (k in o) $('opt-' + k).checked = !!o[k];
    if (o.th) { $('opt-th').value = o.th; $('th-out').value = Number(o.th).toFixed(2); }
  }
  DEC = Object.assign(Object.create(null), store.get('decisions', {}));
  removed = new Set(store.get('removed', []));
  SEP = Object.assign(Object.create(null), store.get('sep', {}));
  DROPPED = new Set(store.get('dropped', []));
  namesKept = new Set(store.get('namesKept', []));
}

// =====================================================================  steps
let ran = false;
let stale = false;       // the text, a kept word or a setting changed after the last run: the results no longer match it
function changed() {
  if (!ran) return;
  stale = true; $('s2-sub').textContent = $('s3-sub').textContent = '';
}
// The step buttons: results that are out of date are worked out again first
function visit(n) { if (n > 1 && stale) run(n); else go(n); }
function go(n) {
  clearTimeout(lazyT);
  for (const k of [1, 2, 3]) {
    $('p' + k).hidden = k !== n;
    const b = $('s' + k);
    if (k === n) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
    b.classList.toggle('done', ran && k < n && (k !== 2 || SUGG.every((s) => DEC[s.id])));      // no tick when pairs were skipped
  }
  if (n === 2) renderCard();
  if (n === 3) renderResult();
  $('lede').hidden = n > 1;
  // the button that was pressed is now hidden: move the keyboard focus to the step instead of losing it
  const at = document.activeElement;
  if (!at || at === document.body || at.closest('[hidden]')) $('p' + n).focus({ preventScroll: true });
  window.scrollTo({ top: 0 });
}
// The work is synchronous, so the spinner is shown and painted first, then the work runs
let busy = false;
async function run(target) {
  if (busy) return;
  busy = true;
  const b = $('run'), spin = b.querySelector('.spin');
  b.disabled = true; b.setAttribute('aria-busy', 'true'); spin.hidden = false; $('run-t').textContent = 'Removing duplicates…';
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 30)));
  try { work(target); } finally {
    busy = false; b.removeAttribute('aria-busy'); spin.hidden = true; $('run-t').textContent = 'Remove duplicates';
    b.disabled = !DICT.ready || !W.length;
  }
}
function work(target) {
  clearTimeout(window._ft);
  showFound(); save();
  if (!$('input').value.trim() || !W.length) return;
  analyse(); applyDecisions();
  stale = false;
  pos = SUGG.findIndex((s) => !DEC[s.id]); if (pos < 0) pos = SUGG.length;
  ran = true;
  $('s2').disabled = false; $('s3').disabled = false;
  updateSubs();
  go(target || (SUGG.length && pos < SUGG.length ? 2 : 3));
}
function refresh() { analyse(); applyDecisions(); updateSubs(); }
function updateSubs() {
  const done = SUGG.filter((s) => DEC[s.id]).length;
  $('s2-sub').textContent = SUGG.length ? `${done} of ${SUGG.length} done` : 'None';
  $('s3-sub').textContent = `${groupsNow().length.toLocaleString()} words`;
}

// =====================================================================  step 2: suggestions
function el(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v; else if (k.startsWith('on')) e[k] = v; else e.setAttribute(k, v);
  }
  for (const k of kids) if (k != null) e.append(k.nodeType ? k : document.createTextNode(String(k)));
  return e;
}
function defaultHead(s) {
  const la = lemmaOnly(s.a), lb = lemmaOnly(s.b);
  if (la !== lb) return la ? s.a : s.b;
  const ca = idx.has(s.a) ? W[idx.get(s.a)].count : 0, cb = idx.has(s.b) ? W[idx.get(s.b)].count : 0;
  if (ca !== cb) return ca > cb ? s.a : s.b;
  return s.a.length <= s.b.length ? s.a : s.b;
}
// Some pairs offer a dictionary word that is nowhere in the text (éisc: iasc or éasc). The word it is, or undefined
const absent = (s) => [s.a, s.b].find((w) => !idx.has(w) && !textForms(w).length);
function renderCard() {
  const total = SUGG.length;
  $('p2-count').textContent = (total ? `${Math.min(pos + 1, total)} of ${total}` : '')
    + (SUGG_CUT ? `${total ? ' · ' : ''}Too many similar words to compare them all; some pairs were skipped` : '');
  $('p2-fill').style.width = total ? (100 * SUGG.filter((s) => DEC[s.id]).length / total) + '%' : '0';
  const stage = $('stage'), at = document.activeElement;
  const slot = [...stage.querySelectorAll('button')].indexOf(at);      // the card is redrawn: keep the focus on the same button
  const refocus = () => {
    const bs = stage.querySelectorAll('button');
    if (slot >= 0) bs[Math.min(slot, bs.length - 1)].focus({ preventScroll: true });
    else if (pos >= total && (at === $('k-next') || at === $('skip'))) bs[0].focus({ preventScroll: true });
    else if (pos === 0 && at === $('k-prev')) $('k-next').focus({ preventScroll: true });
  };
  $('k-prev').disabled = pos === 0;
  $('k-next').hidden = $('skip').hidden = pos >= total;
  stage.textContent = '';
  if (pos >= total) {
    const done = total ? 'All pairs checked' : 'No pairs to check';
    $('p2-live').textContent = done;
    stage.append(el('div', { class: 'finish' }, el('h3', null, done),
      el('button', { class: 'btn primary big', onclick: () => go(3) }, 'See results')));
    refocus();
    return;
  }
  const s = SUGG[pos], d = DEC[s.id];
  $('p2-live').textContent = `Pair ${pos + 1} of ${total}: ${disp(s.a)}, ${disp(s.b)}`;
  const best = defaultHead(s), out = absent(s);
  const word = (w, key) => {
    const n = idx.has(w) ? W[idx.get(w)] : null;
    const rows = n ? [n] : textForms(w);                 // chairde, when the text doesn't have cairde itself
    const count = rows.reduce((a, r) => a + r.count, 0);
    const as = n ? '' : ' as ' + rows.slice(0, 3).map((r) => r.w).join(', ') + (rows.length > 3 ? '…' : '');
    const sel = d && ((d.d === 'merge' && d.head === w) || (d.d === 'keep' && out && w !== out));
    return el('button', { class: 'choice' + (sel ? ' sel' : ''), title: `Keep ${disp(w)} (${key})`, onclick: () => choose('merge', w) },
      el('span', { class: 'top' }, el('span', null, `Keep this · ${key}`), (!d && w === best) || sel ? el('span', { class: 'tag' }, sel ? 'Kept' : 'Suggested') : null),
      el('span', { class: 'w', lang: 'ga' }, disp(w)),
      el('span', { class: 'info' }, [describe(w) || (n ? 'not in the dictionary' : 'dictionary form'), count ? `${count}× in text${as}` : 'not in your text'].join(' · ')),
      count && rows[0].ctx ? el('span', { class: 'ctx', lang: 'ga' }, rows[0].ctx) : null);
  };
  const opt = (dd, label, key, extra) => el('button', { class: 'choice small' + (d && d.d === dd ? ' sel' : ''), title: `${label} (${key})`, onclick: () => choose(dd) }, label, extra || null);
  // Keep neither removes both words and every form merged into them: say how many, and which
  const gone = neitherWords(s);
  const note = gone.length > 2 ? el('span', { class: 'note', title: gone.map(disp).join(', ') }, `· removes ${gone.length} words`) : null;
  stage.append(el('div', { class: 'choices', id: 'card' },
    word(s.a, '1'), word(s.b, '2'), out ? null : opt('keep', 'Keep both', 'B'), out ? null : opt('none', 'Keep neither', 'N', note),
    el('p', { class: 'why' }, s.reasons.join('; '))));
  refocus();
}
// Input words that Keep neither removes for pair s: the two words and the forms merged into either of them
function neitherWords(s) {
  const roots = new Set([s.a, s.b].map(nodeOfWord).filter((n) => n != null).map(find));
  const out = [];
  for (let i = 0; i < W.length; i++) if (roots.has(find(i))) out.push(W[i].w);
  for (const w of [s.a, s.b]) if (!out.includes(w) && idx.has(w)) out.push(w);
  return out.sort((a, b) => a.localeCompare(b, 'ga'));
}
function choose(d, headWord) {
  if (pos >= SUGG.length) return;
  const s = SUGG[pos], out = absent(s);
  if (out) {                             // only one of the two is in the text: it stays as it is, or gets this headword and no other
    if (d === 'none') return;
    if (headWord !== out) d = 'keep';
    else for (const x of SUGG) if (x !== s && absent(x) && [x.a, x.b].some((w) => w !== out && (w === s.a || w === s.b))) DEC[x.id] = { d: 'keep' };
  }
  DEC[s.id] = d === 'merge' ? { d, head: headWord } : { d };
  store.set('decisions', DEC);
  refresh();
  pos++; renderCard();
}
function step(n) { pos = Math.max(0, Math.min(SUGG.length, pos + n)); renderCard(); }

// =====================================================================  step 3: results
function results() {
  const gs = groupsNow();
  const keptAs = new Map();             // merged input word -> {h, why}
  for (const g of gs) for (const i of g.members) keptAs.set(W[i].w, { h: g.h, why: why[i] || '' });
  const gone = groupsNow(true).filter((g) => g.gone);
  return { gs, keptAs, gone };
}
const wordsOf = (gs) => gs.flatMap((g) => [...(g.inList ? [g.h] : []), ...g.members.map((i) => W[i].w)]);   // only words of the text
const plainWhy = (r) => (r === 'your choice' ? 'you chose this' : r || '');
function renderResult() {
  const { gs, keptAs, gone } = results();
  const goneWords = new Set(wordsOf(gone)), byHand = new Set(wordsOf(gone.filter((g) => g.byHand)));
  setCounts(gs.length);
  const nShort = goneWords.size - byHand.size;           // left out by the 1–2 letter headword setting
  $('short-note').hidden = !nShort;
  $('short-note').textContent = nShort === 1 ? '1 word left out: its headword has 1–2 letters (Settings)' : `${nShort} words left out: their headword has 1–2 letters (Settings)`;
  const sorted = (a) => a.sort((x, y) => x.localeCompare(y, 'ga'));
  const outL = $('out-list'), top = outL.scrollTop; outL.textContent = '';
  for (const h of sorted(gs.map((g) => g.h))) {
    outL.append(el('div', { class: 'm' }, el('span', idx.has(h) ? null : { class: 'dict' }, disp(h)),
      el('button', { onclick: (ev) => dropWord(h, true, ev.currentTarget.parentElement), title: `Remove ${disp(h)}`, 'aria-label': `Remove ${disp(h)}` })));
  }
  outL.scrollTop = top;
  const inL = $('in-list'); inL.textContent = '';
  for (const r of [...W].sort((a, b) => a.w.localeCompare(b.w, 'ga'))) {
    const k = keptAs.get(r.w), g = goneWords.has(r.w);
    inL.append(el('div', k || g ? { class: 'gone', title: g ? (byHand.has(r.w) ? 'removed' : 'left out') : `→ ${disp(k.h)}` } : null, disp(r.w)));
  }
  $('in-h').textContent = `Your words (${W.length.toLocaleString()})`;
  const q = fold(norm($('q').value || ''));
  const hit = (w) => !q || fold(w).includes(q);
  const rm = $('rm-list'); rm.textContent = '';
  const rows = [...keptAs.entries()].filter(([w, k]) => hit(w) || hit(k.h))
    .sort((a, b) => a[1].h.localeCompare(b[1].h, 'ga') || a[0].localeCompare(b[0], 'ga'));
  for (const [w, k] of rows) {
    rm.append(el('div', { class: 'm', title: plainWhy(k.why) }, el('span', null, disp(w)), el('span', { class: 'muted' }, '→'), el('b', null, disp(k.h)),
      el('button', { onclick: () => keepSeparate(w), class: 'split', title: `Keep ${disp(w)} separate`, 'aria-label': `Keep ${disp(w)} separate` })));
  }
  if (!rows.length) rm.append(el('div', { class: 'muted' }, q ? 'No match' : 'Nothing merged'));
  $('rm-h').textContent = `Merged (${keptAs.size.toLocaleString()})`;
  const sep = [...removed].filter((w) => isSeparate(w, keptAs)).sort((a, b) => a.localeCompare(b, 'ga'));
  $('sep-box').hidden = !sep.length;
  $('sep-h').textContent = `Kept separate (${sep.length})`;
  const sepL = $('sep-list'); sepL.textContent = '';
  for (const w of sep) {
    const from = SEP[w] && SEP[w].from;
    sepL.append(el('div', { class: 'm' }, el('span', null, disp(w)), from ? el('span', { class: 'muted' }, `≠ ${disp(from)}`) : null,
      el('button', { onclick: () => undoSeparate(w), class: 'undo', title: 'Merge again', 'aria-label': `Merge ${disp(w)}${from ? ' into ' + disp(from) : ''} again` })));
  }
  $('ex-box').hidden = !byHand.size;
  const ex = $('ex-list'); ex.textContent = '';
  for (const s of SUGG.filter((s) => DEC[s.id] && DEC[s.id].d === 'none')) {
    const n = neitherWords(s).length - 2;
    ex.append(el('div', { class: 'm', title: neitherWords(s).map(disp).join(', ') }, el('span', null, `${disp(s.a)}, ${disp(s.b)}`),
      n > 0 ? el('span', { class: 'muted' }, `+${n} form${n > 1 ? 's' : ''}`) : null,
      el('button', { onclick: () => { delete DEC[s.id]; store.set('decisions', DEC); refresh(); renderResult(); }, class: 'undo', title: 'Restore', 'aria-label': `Restore ${disp(s.a)} and ${disp(s.b)}` })));
  }
  for (const g of gone.filter((g) => DROPPED.has(g.h)).sort((a, b) => a.h.localeCompare(b.h, 'ga'))) {
    ex.append(el('div', { class: 'm' }, el('span', null, disp(g.h)),
      el('button', { onclick: () => dropWord(g.h, false), class: 'undo', title: 'Restore', 'aria-label': `Restore ${disp(g.h)}` })));
  }
  $('ex-h').textContent = `Removed (${byHand.size})`;
}
function setCounts(n) {
  const pct = W.length ? Math.round(100 * (1 - n / W.length)) : 0;
  $('r-out').textContent = `${n.toLocaleString()} words`;
  $('r-from').textContent = `from ${W.length.toLocaleString()} · ${pct}% smaller`;
  $('out-h').textContent = `Cleaned list (${n.toLocaleString()})`;
  $('s3-sub').textContent = `${n.toLocaleString()} words`;
}
// The final manual step: take a headword (and its forms) out of the cleaned list.
// Removing a word changes no merges, so there is nothing to re-analyse: the row goes at once and the counts update;
// the other lists are redrawn once the clicking pauses.
let lazyT = null;
function dropWord(h, drop, row) {
  if (drop) DROPPED.add(h); else DROPPED.delete(h);
  try { store.set('dropped', [...DROPPED]); } catch (e) {}
  clearTimeout(lazyT);
  if (drop && row) {
    row.remove();
    setCounts($('out-list').childElementCount);
    lazyT = setTimeout(renderResult, 800);
  } else renderResult();
}
// Take a word out of the headword it was merged into. The rules leave it alone from now on, a merge chosen in step 2 becomes
// keep both, and the pair counts as checked. SEP remembers what changed, for the undo button.
function keepSeparate(w) {
  const from = (results().keptAs.get(w) || {}).h, dec = {};
  for (const s of SUGG) {
    const d = DEC[s.id];
    if (d && d.d === 'merge' && d.head !== w && (s.a === w || s.b === w)) { dec[s.id] = d; DEC[s.id] = { d: 'keep' }; }
  }
  removed.add(w); refresh();
  const pair = SUGG.find((s) => (s.a === w && s.b === from) || (s.b === w && s.a === from));
  if (pair && !DEC[pair.id]) { dec[pair.id] = null; DEC[pair.id] = { d: 'keep' }; }
  SEP[w] = { from, dec };
  setChoices({ DEC, removed, SEP, DROPPED, namesKept });
  updateSubs(); renderResult();
}
function undoSeparate(w) {
  for (const [id, d] of Object.entries((SEP[w] || {}).dec || {})) {
    if (!DEC[id] || DEC[id].d !== 'keep') continue;      // decided again since
    if (d) DEC[id] = d; else delete DEC[id];
  }
  removed.delete(w); delete SEP[w];
  setChoices({ DEC, removed, SEP, DROPPED, namesKept });
  refresh(); renderResult();
}
// Still on its own? A merge chosen in step 2 afterwards overrules keep separate
function isSeparate(w, keptAs) {
  if (!idx.has(w) || keptAs.has(w)) return false;
  const from = SEP[w] && nodeOfWord(SEP[w].from);
  return from == null || find(from) !== find(idx.get(w));
}
// A cell starting with = + - @ or a tab could run as a formula in a spreadsheet: a leading ' makes it plain text
function csvCell(v) {
  v = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(v)) v = "'" + v;
  return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
}
function reportCSV() {
  const { keptAs, gone } = results();
  const goneWords = new Set(wordsOf(gone)), byHand = new Set(wordsOf(gone.filter((g) => g.byHand)));
  const rows = [['word', 'count', 'kept_as', 'reason', 'example']];
  for (const r of [...W].sort((a, b) => a.w.localeCompare(b.w, 'ga'))) {
    const k = keptAs.get(r.w);
    rows.push([r.disp, r.count, goneWords.has(r.w) ? '' : disp(k ? k.h : r.w),
      byHand.has(r.w) ? 'removed by you' : goneWords.has(r.w) ? 'left out: headword of 1–2 letters' : (k ? plainWhy(k.why) : ''), r.ctx]);
  }
  const why2 = { name: 'left out: name', english: 'left out: English', acronym: 'left out: acronym' };
  for (const r of ALL) if (!idx.has(r.w)) rows.push([r.disp, r.count, '', why2[r.kind] || 'left out: 1–2 letters', r.ctx]);
  return rows.map((r) => r.map(csvCell).join(',')).join('\n');
}
// The cleaned list with what a learner may want to know about each word, most frequent first
const GENDER = { m: 'masculine', f: 'feminine' };
function grammar(h) {                  // [part of speech, gender] from the dictionary; '' when it doesn't say
  if (idx.has(h) && W[idx.get(h)].name) return ['name', ''];
  const shown = disp(h);
  // BuNaMo has only the prepositions among the function words: its other entries with those spellings are unrelated words
  const ls = (DICT.forms.get(h) || []).filter(([, t]) => t === 'lemma').map(([i]) => DICT.lemmas[i])
    .filter((l) => l.lemma.toLowerCase() === shown.toLowerCase() && (l.lemma === shown || CASING.get(h).size === 1) && (!FUNC.has(h) || l.pos === 'p'));
  const list = (a) => [...new Set(a)].filter(Boolean).join(' / ');
  return [list(ls.map((l) => POSN[l.pos])), list(ls.map((l) => GENDER[l.gender]))];
}
function detailsCSV() {
  const rows = groupsNow().map((g) => {
    const ws = [...(g.inList ? [idx.get(g.h)] : []), ...g.members].sort((a, b) => a - b).map((i) => W[i]);
    const forms = ws.map((r) => (!r.lower && r.mid ? r.disp : disp(r.w))).join(' ');
    return [disp(g.h), g.count, ...grammar(g.h), forms, ws[0].ctx];
  }).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ga'));
  return [['word', 'count', 'part_of_speech', 'gender', 'forms_in_text', 'example'], ...rows].map((r) => r.map(csvCell).join(',')).join('\n');
}
function cleanedTXT() { return groupsNow().map((g) => disp(g.h)).sort((a, b) => a.localeCompare(b, 'ga')).join('\n'); }
async function saveFile(name, text, type) {
  const msg = $('dl-msg');
  try {
    const dl = window.claude && window.claude.use ? await window.claude.use('downloads') : null;
    if (dl) { await dl.save({ filename: name, data: text }); msg.textContent = 'Saved ' + name; return; }
  } catch (e) { msg.textContent = 'Not saved.'; return; }
  const a = el('a', { href: URL.createObjectURL(new Blob(['﻿' + text], { type })), download: name });
  document.body.append(a); a.click(); a.remove();
  msg.textContent = 'Downloaded ' + name;
}

// =====================================================================  start again
let before = null;                     // the text and choices that Start again cleared, for Undo
function setText(text, choices) {
  $('input').value = text; store.set('input', text); store.set('docWords', null);
  setChoices(choices);
  ran = stale = false; $('s2-sub').textContent = $('s3-sub').textContent = '';
  showFound(); go(1);
}
function startAgain() {
  before = { text: $('input').value, choices: { DEC, removed, SEP, DROPPED, namesKept } };
  setText('', noChoices());
  $('status').textContent = 'Text and choices cleared.'; $('undo').hidden = false;
  $('input').focus({ preventScroll: true });
}
function undoStart() {
  setText(before.text, before.choices); forgetStart();
  $('run').focus({ preventScroll: true });
}
function forgetStart() {               // new text: nothing to undo any more
  if (!before) return;
  before = null; $('undo').hidden = true; $('status').textContent = '';
}

// =====================================================================  wiring
for (const k of [1, 2, 3]) $('s' + k).onclick = () => visit(k);
$('clear').onclick = $('again').onclick = startAgain;
$('undo').onclick = undoStart;
$('input').addEventListener('input', () => { forgetStart(); changed(); save(); clearTimeout(window._ft); window._ft = setTimeout(showFound, 250); });
// Read a text file safely: size limit, binary check, UTF-8 (or UTF-16 with a BOM), else Windows-1252 with a note
const MAX_FILE = 20 * 1024 * 1024;
async function loadFile(f) {
  if (!f) return;
  const st = $('status');
  if (f.size > MAX_FILE) { st.textContent = `${f.name} is too large (${(f.size / 1048576).toFixed(1)} MB). The limit is 20 MB.`; return; }
  try {
    const buf = new Uint8Array(await f.arrayBuffer());
    let text, note = '';
    if (buf[0] === 0xff && buf[1] === 0xfe) text = new TextDecoder('utf-16le').decode(buf);
    else if (buf[0] === 0xfe && buf[1] === 0xff) text = new TextDecoder('utf-16be').decode(buf);
    else {
      const nul = buf.subarray(0, 4096).filter((b) => b === 0).length;
      if (nul > 8) { st.textContent = `${f.name} is not a plain text file. For Word or PDF files, copy the text and paste it here.`; return; }
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); }
      catch (e) { text = new TextDecoder('windows-1252').decode(buf); note = ' is not UTF-8: read as Windows-1252, so check the fadas'; }
    }
    forgetStart(); changed();
    $('input').value = text.replace(/^\uFEFF/, '');
    st.textContent = note ? f.name + note : (DICT.ready ? '' : st.textContent);
    save(); showFound();
  } catch (e) {
    st.textContent = `Could not read ${f.name}: ${e.message || e}`;
  }
}
$('file').onchange = (e) => loadFile(e.target.files[0]);
const drop = $('drop');
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); loadFile(e.dataTransfer.files[0]); });
for (const k of OPT_KEYS) $('opt-' + k).onchange = () => { changed(); save(); showFound(); };
$('opt-th').oninput = () => { $('th-out').value = Number($('opt-th').value).toFixed(2); changed(); save(); };
$('run').onclick = () => run();
$('skip').onclick = () => go(3);
$('k-prev').onclick = () => step(-1);
$('k-next').onclick = () => step(1);
$('q').oninput = renderResult;
$('dl-txt').onclick = () => saveFile('cleaned-list.txt', cleanedTXT(), 'text/plain');
$('dl-details').onclick = () => saveFile('word-list-details.csv', detailsCSV(), 'text/csv');
$('dl-csv').onclick = () => saveFile('word-report.csv', reportCSV(), 'text/csv');
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText(cleanedTXT()); $('dl-msg').textContent = 'Copied'; }
  catch (e) { $('dl-msg').textContent = 'Copy isn’t available here; use Download.'; }
};
window.addEventListener('keydown', (e) => {
  if ($('p2').hidden || e.metaKey || e.ctrlKey || e.altKey) return;
  if (['INPUT', 'TEXTAREA'].includes(document.activeElement && document.activeElement.tagName)) return;
  const k = e.key;
  if (k === 'ArrowRight') step(1);
  else if (k === 'ArrowLeft') step(-1);
  else if (k === '1' && pos < SUGG.length) choose('merge', SUGG[pos].a);
  else if (k === '2' && pos < SUGG.length) choose('merge', SUGG[pos].b);
  else if (k === 'b' || k === 'B') choose('keep');
  else if (k === 'n' || k === 'N') choose('none');
  else return;
  e.preventDefault();
});
restore();
loadDict().then(() => {
  $('status').textContent = '';
  showFound();
}).catch((e) => { $('status').textContent = `The dictionary could not load: ${e.message}. Try a current version of Chrome, Edge, Firefox or Safari.`; });
