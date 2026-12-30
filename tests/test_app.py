"""Browser tests for dist/index.html (headless Chromium through Playwright).

    python3 build.py && python3 tests/test_app.py

Needs: pip install playwright && playwright install chromium
Each test loads the built page, sets the input text and settings, runs the same code as the
Remove duplicates button, and checks the cleaned list. The two fixture lists (tests/fixtures/*.expected.txt)
are snapshots: when a rule change moves them on purpose, check the words that changed, then run
    python3 tests/test_app.py --update
"""
import asyncio
import os
import pathlib
import sys

from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PAGE = pathlib.Path(ROOT, 'dist', 'index.html').as_uri()
FIX = os.path.join(ROOT, 'tests', 'fixtures')
DEFAULTS = {'noun': True, 'adj': True, 'verb': True, 'vn': True, 'vnall': False, 'irr': False, 'prep': False,
            'abs': False, 'dictonly': True, 'eng': True, 'short': False, 'shorthead': False}

# Text word -> headword, each checked alone with the default settings
HEADWORDS = """
mná bean|ban bean|fir fear|daoine duine|tithe teach|laethanta lá|lae lá|bliana bliain|blianta bliain|mic mac|sléibhte sliabh
oibre obair|scoileanna scoil|leabhair leabhar|spéartha spéir|foirmlí foirmle|deirfiúracha deirfiúr|leanaí leanbh|páistí páiste
seachtaine seachtain|míonna mí|cathracha cathair|bailte baile|ceisteanna ceist|focail focal|teangacha teanga|tíortha tír
bóithre bóthar|doirse doras|lámha lámh|coise cos|súile súil|éin éan|caoirigh caora|uibheacha ubh|móra mór|bheag beag|óga óg
fearr maith|dearga dearg|ceannaíonn ceannaigh|cheannóidh ceannaigh|scríobhfaidh scríobh|labhraíonn labhair|d'ól ól|d'fhág fág
d'imir imir|shiúil siúil|suíonn suigh|foghlaimím foghlaim|mholfainn mol|cheannóimis ceannaigh|gcathair cathair|dteach teach
bhfuinneog fuinneog|ngluaisteán gluaisteán|mbord bord|ndoras doras|hoíche oíche|t-uisce uisce|tsráid sráid|n-ainm ainm
léine léine|airne airne|cinnte cinnte|oscailte oscailte|briste briste|líofa líofa|buartha buartha|casta casta|caite caite
déanta déanta|dílis dílis|fiáin fiáin|ait ait|ríoga ríoga|príomha príomha|múinte múinte|goirt goirt
tuairiscí tuairisc|dtuairiscí tuairisc|siopaí siopa|éadaí éadach|torthaí toradh|ríomhairí ríomhaire|báistí báisteach|dátaí dáta
coinní coinne|mianraí mianra|greadfaí greadfaí|pháirtithe páirtithe|n-oibrithe oibrithe
"""
# Dictionary headwords that do merge into another one, because the case form is far more common than the headword:
# books, skies, formulas, and the genitive of Monday
MERGED_HEADWORDS = {'leabhair': 'leabhar', 'spéartha': 'spéir', 'foirmlí': 'foirmle', 'luain': 'luan'}

failures = []


def check(name, got, want):
    ok = got == want
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'\n     got:  {got}\n     want: {want}'))
    if not ok:
        failures.append(name)


async def open_page(browser, no_decompression_stream=False):
    ctx = await browser.new_context()
    if no_decompression_stream:
        await ctx.add_init_script('delete window.DecompressionStream')
    page = await ctx.new_page()
    errors, requests = [], []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda m: errors.append(m.text) if 'Content Security Policy' in m.text else None)
    page.on('request', lambda r: requests.append(r.url))
    await page.goto(PAGE)
    await page.wait_for_function('typeof DICT !== "undefined" && DICT.ready', timeout=60000)
    await page.evaluate('localStorage.clear()')
    return page, errors, requests


async def clean(page, text, **opts):
    """Cleaned word list for text, with the default settings changed by opts."""
    o = {**DEFAULTS, **opts}
    return await page.evaluate("""([text, o]) => {
        for (const [k, v] of Object.entries(o)) document.getElementById('opt-' + k).checked = v;
        readOpts();
        document.getElementById('input').value = text;
        work();
        const t = cleanedTXT();
        return t ? t.split('\\n') : [];
    }""", [text, o])


async def ev(page, script):
    """The value of a page script. An error becomes the value, so one broken check doesn't stop the rest."""
    try:
        return await page.evaluate(script)
    except Exception as e:
        return 'error: ' + str(e).split('\n')[0]


async def after_edit(page, script):
    """The value of a page script that types and clicks, with helpers to wait for any re-run it starts."""
    return await ev(page, """async () => {
        const type = (t) => { $('input').value = t; $('input').dispatchEvent(new Event('input')); };
        const settle = async () => { do await new Promise((r) => setTimeout(r, 60)); while (busy); };
        const text = (id) => $(id).innerText.replace(/\\s+/g, ' ').trim();
        const merged = () => Object.fromEntries([...results().keptAs].map(([w, k]) => [w, k.h]));
        """ + script + """
    }""")


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        page, errors, requests = await open_page(browser)

        # dictionary
        n = await page.evaluate('[DICT.lemmas.length, DICT.forms.size]')
        check('dictionary loads', n, [42769, 171221])

        # rules
        check('noun, adjective and verb forms', await clean(page, 'bróga bróg báid bád móra mór mholann moladh mol scoile scoil'),
              ['bád', 'bróg', 'mol', 'mór', 'scoil'])
        check('t- prefix and bracketed letters', await clean(page, 'tAthair athair c(h)uid'), ['athair', 'cuid'])
        check('certain mutation with unknown base', await clean(page, 'ghnáthlá'), ['gnáthlá'])
        check('irregular verbs before the dictionary', await clean(page, 'rinne chonaic fuair', irr=True), ['déan', 'faigh', 'feic'])
        check('hyphenated intensifier, standard spelling', await clean(page, 'Bhí an-aiféal orm.'), ['aiféala', 'bí', 'orm'])
        check("s' and emphatic -nne", await clean(page, "an teach s'againne", prep=True), ['ag', 'an', 'teach'])
        check('verbal noun chain', await clean(page, 'chumadh', vnall=True), ['cum'])

        # English and names
        check('English "the" is not Irish te', await clean(page, 'the'), [])
        check('Irish "the" (lenited te) is kept', await clean(page, 'Bhí oíche the ann.'), ['ann', 'bí', 'oíche', 'te'])
        check('English apostrophe words', await clean(page, "It's Tom's house. Tá teach ann."), ['ann', 'tá', 'teach'])
        check('lower-case names', await clean(page, 'chuaigh seán agus máire go gaillimh'), ['agus', 'chuaigh', 'go'])

        pairs = [x.split() for line in HEADWORDS.split('\n') for x in line.split('|') if x]
        wrong = [(w, h, got) for w, h in pairs if (got := await clean(page, w)) != [h]]
        check('common words get the right headword', wrong, [])
        check('a dictionary headword is not replaced by another word', await ev(page, """() => {
            const out = {};
            for (const w of new Set(DICT.lemmas.map((l) => l.lemma))) {
                if (!/^\\p{Ll}+$/u.test(w)) continue;
                W = [{ w, disp: w, ctx: '', count: 1 }]; idx = new Map([[w, 0]]);
                analyse();
                const h = headOf(find(0));
                if (h !== w) out[w] = h;
            }
            return out;
        }"""), MERGED_HEADWORDS)
        check('dhó is to him, not a form of dóigh', await clean(page, 'Is dóigh liom é. Thug sé dhó é.'), ['dó', 'dóigh', 'é', 'is', 'liom', 'sé', 'thug'])

        # capitals
        check('days, months, languages and peoples keep their capital',
              await clean(page, 'Is Éireannach mé. Labhraím Gaeilge gach Aoine agus Dé Luain i mí Eanáir.'),
              ['agus', 'Aoine', 'dé', 'Eanáir', 'Éireannach', 'gach', 'Gaeilge', 'i', 'is', 'labhair', 'Luan', 'mé', 'mí'])
        check('Francach (French) keeps its capital', await clean(page, 'Tá an Francach anseo.'), ['an', 'anseo', 'Francach', 'tá'])
        check('francach (rat) does not gain one', await clean(page, 'Tá francach anseo.'), ['anseo', 'francach', 'tá'])
        check('an ordinary word in a title does not gain a capital', await clean(page, 'Tá an Siopa Mór anseo.'), ['an', 'anseo', 'mór', 'siopa', 'tá'])

        # verbal nouns merge when the verb is in the text in any form, not only as the bare headword
        for name, text, want in (
                ('ghlac and glacadh are one word', 'Ghlac sé leis. Tá sé ag glacadh leis.', ['ag', 'glac', 'leis', 'sé', 'tá']),
                ('buailfidh and bualadh are one word', 'Buailfidh sé é. Tá sé ag bualadh.', ['ag', 'buail', 'é', 'sé', 'tá']),
                ('bualadh stays without the verb', 'Tá bualadh ann.', ['ann', 'bualadh', 'tá']),
                ('glanadh is not proof of glan', 'Tá glanadh ann.', ['ann', 'glanadh', 'tá'])):
            check(name, await clean(page, text), want)
        check('dúirt and rá are one word, with irregular verbs on', await clean(page, 'Dúirt sé é. Tá sé ag rá.', irr=True), ['abair', 'ag', 'bí', 'é', 'sé'])

        # a verbal adjective goes to its verb, not to the verbal noun it is also the genitive of
        for name, text, want in (
                ('bunaithe, scartha and díorthaithe go to the verb', 'Tá sé bunaithe, scartha agus díorthaithe.', ['agus', 'bunaigh', 'díorthaigh', 'scar', 'sé', 'tá']),
                ('…but to the verbal noun when that is in the text', 'Tháinig athrú. Bhí an saol athraithe.', ['an', 'athrú', 'bí', 'saol', 'tháinig']),
                ('…and cruinnithe is still the plural of cruinniú', 'Bhí cruinnithe ann.', ['ann', 'bí', 'cruinniú'])):
            check(name, await clean(page, text), want)

        # step 2 asks only when there is something to ask
        async def asked(text):
            await clean(page, text)
            return await ev(page, 'SUGG.map((s) => s.id).sort()')
        check('two different dictionary words are not asked about', await asked('teach teacht náisiún náisiúnta cead céad conas cónaí aoine aon'), [])
        check('…unless the dictionary says one can be a form of the other', await asked('cara cairde fada faide'), ['cairde|cara', 'fada|faide'])
        check('a word the dictionary does not have is still compared', await asked('garpháiste garpháistí'), ['garpháiste|garpháistí'])

        # English inside an Irish text
        for name, text, want in (
                ('an English quotation is left out', 'Dúirt sé gur "paint-stained art student" é.', ['dúirt', 'é', 'gur', 'sé']),
                ('an Irish quotation is kept', 'Dúirt sé “tá an fear ag an doras” léi.', ['ag', 'an', 'doras', 'dúirt', 'fear', 'léi', 'sé', 'tá']),
                ('an English title is left out', "Scríobh sé At the Hawk's Well sa bhliain sin.", ['bliain', 'sa', 'scríobh', 'sé', 'sin']),
                ('Irish words around an English title are kept', 'Bhí sé as an Irish Literary Theatre ar fad.', ['an', 'ar', 'as', 'bí', 'fad', 'sé']),
                ('an English phrase without quotation marks is left out', 'Bhí sé ag caint faoi the troubling of my life inné.', ['ag', 'bí', 'caint', 'faoi', 'inné', 'sé']),
                ('a rare English word in an English sentence is left out', 'My arms are like the twisted thorn.', []),
                ('an unknown word in an Irish sentence is kept', 'Tá an constructor sin ann.', ['an', 'ann', 'constructor', 'sin', 'tá'])):
            check(name, await clean(page, text), want)
        check('with the English setting off, everything is kept', await clean(page, 'My twisted thorn.', eng=False), ['my', 'thorn', 'twisted'])

        # words with a capital: names, or ordinary words in a title
        async def names(text):
            await clean(page, text)
            return await ev(page, "NAMES.filter((r) => r.kind === 'name').map((r) => r.w).sort((a, b) => a.localeCompare(b, 'ga'))")
        check('plurals and genitives in a title are not names', await names('Labhair an tAire Oideachais leis na Daltaí agus na Múinteoirí faoi Stair na nDaoine.'), [])
        check('no plural or genitive the dictionary knows is taken for a name, unless it is one', await ev(page, """() => [...DICT.forms]
            .filter(([f, a]) => /^\\p{Ll}{3,}$/u.test(f) && a.every(([i, t]) => t !== 'lemma' && DICT.lemmas[i].pos === 'n'))
            .map(([f]) => f).filter((w) => leftOut({ w, disp: w, count: 1, enCount: 0, lower: false, mid: true, place: false, caps: false }) === 'name').sort()"""),
              ['alban', 'anglaise', 'briain', 'conáin', 'corcaí', 'darach', 'diarmada', 'dónaill', 'fraince', 'gaill', 'gaillimhe', 'garman', 'michíl',
               'muirne', 'peadair', 'ríona', 'rúis', 'seáin', 'taidhg', 'treasa', 'árann'])
        check('surnames after Ó, Ní, Mac and Mac an', await names('Bhí Seán Ó Briain, Máire Ní Dhónaill, Micheál Mac Cárthaigh agus Liam Mac an Ghoill ann.'),
              ['briain', 'cárthaigh', 'dhónaill', 'ghoill', 'liam', 'máire', 'micheál', 'seán'])
        check('a surname after initials', await names('Scríobh W. B. Yeats dán do T. Werner Laurie inné.'), ['laurie', 'werner', 'yeats'])
        check('well-known names of several words', await names('Chuaigh mé ó Dhroichead Átha go hInis Córthaidh, Cionn tSáile, Caisleán an Bharraigh agus an Cheathrú Rua le Sinn Féin.'),
              ['átha', 'bharraigh', 'caisleán', 'cheathrú', 'cionn', 'córthaidh', 'dhroichead', 'féin', 'hinis', 'rua', 'sinn', 'tsáile'])
        check('the same words are kept when they are not names', await names('Tá droichead, caisleán agus inis ann. Is sinn a rinne é.'), [])
        check('Ní before a noun is not a surname', await names('Ní Dochtúir é. Dúirt sé “Ní Gaeilgeoir mé” inné.'), [])
        check('first names that are also rare words', await names('Labhair Treasa le hAodh agus Pilib inné.'), ['haodh', 'pilib', 'treasa'])
        check('names in the genitive and vocative', await names('Bhí carr Pheadair, teach Bhriain agus mála Sheáin ann. Tá muintir na Gaillimhe anseo, a Dhiarmaid.'), ['bhriain', 'dhiarmaid', 'gaillimhe', 'pheadair', 'sheáin'])
        check('Ciara is still a name', await names('Labhair Ciara liom.'), ['ciara'])
        check('saoirse is still a word', await clean(page, 'Tá an tSaoirse tábhachtach.'), ['an', 'saoirse', 'tá', 'tábhachtach'])

        # places after an urú, and bilingual word lists
        check('place names after an urú are left out',
              await clean(page, 'Tá mé i mBaile Átha Cliath, i mBéal Feirste, i bPort Láirge, i dTiobraid Árann agus i gCill Dara.'), ['agus', 'i', 'mé', 'tá'])
        for name, text in (('dashes', 'teach - house\nfear – man\nbean — woman'), ('tabs', 'teach\thouse\nfear\tman\nbean\twoman'),
                           ('equals signs', 'teach = house\nfear = man\nbean = woman'), ('CSV', 'teach,house\n"fear","man"\nbean,woman'),
                           ('commas', 'teach, house\nfear, man\nbean, woman'), ('brackets', 'teach (house)\nfear (man)\nbean (woman)')):
            check(f'bilingual list with {name} keeps the Irish words', await clean(page, text), ['bean', 'fear', 'teach'])
        check('an English sentence with commas is still left out', await clean(page, 'He is, as far as they can see, an old man - or so they say.'), [])
        check('euro is Irish too', await clean(page, 'Tá céad euro agam.'), ['agam', 'céad', 'euro', 'tá'])
        check('euro in an English sentence is left out', await clean(page, 'They paid ten euro for the house.'), [])

        # results follow the text, the kept words and the settings
        start = "type('bróga bróg báid bád móra mór'); await settle(); await run(); go(3); $('s1').click();"
        check('results are redone after the text changes', await after_edit(page, start + """
            type('zebra úll oráistí ' + $('input').value); $('s3').click(); await settle();
            return [$('p3').hidden, merged(), cleanedTXT().includes('úll')]"""),
              [False, {'bróga': 'bróg', 'báid': 'bád', 'móra': 'mór', 'oráistí': 'oráiste'}, True])
        check('results are redone after a left-out word is kept', await after_edit(page, """
            type('Tá Aoife anseo. bróga bróg báid bád'); await new Promise((r) => setTimeout(r, 300)); await run(); go(3); $('s1').click();
            document.querySelector('.chip').click(); $('s3').click(); await settle();
            return [merged(), cleanedTXT().includes('Aoife')]"""), [{'bróga': 'bróg', 'báid': 'bád'}, True])
        check('results are redone after a setting changes', await after_edit(page, start + """
            $('opt-noun').click(); $('s3').click(); await settle(); const m = merged(); $('opt-noun').click(); return m"""), {'móra': 'mór'})
        check('results stay closed when the text is emptied', await after_edit(page, start + """
            type(''); await new Promise((r) => setTimeout(r, 300)); $('s3').click(); await settle();
            return [$('s2').disabled, $('s3').disabled, $('p1').hidden]"""), [True, True, False])
        check('nothing is redone when nothing changed', await after_edit(page, start + """
            const same = W; $('s3').click(); await settle(); return [W === same, $('p3').hidden]"""), [True, False])

        # removed words
        await clean(page, 'báid')
        check('Removed counts the words of the text', await ev(page, "() => { dropWord('bád', true); return $('ex-h').textContent; }"), 'Removed (1)')
        await clean(page, 'bíonn sé anseo ag an teach', irr=True, shorthead=True)
        check('short headwords are not counted as removed by hand', await ev(page, "() => { go(3); return [$('ex-box').hidden, $('short-note').textContent]; }"),
              [True, '4 words left out: their headword has 1–2 letters (Settings)'])
        check('the report says a setting left them out', await ev(page, "reportCSV().split('\\n').filter((r) => r.startsWith('bíonn'))"),
              ['bíonn,1,,left out: headword of 1–2 letters,bíonn sé anseo ag an teach'])
        await clean(page, 'Agus tá Gaeilge agam.')
        check('the report shows words as the cleaned list does', await ev(page, """() => {
            return reportCSV().split('\\n').slice(1).map((r) => r.split(',')[2]); }"""),
              ['agam', 'agus', 'Gaeilge', 'tá'])

        # keep separate can be undone, and a later choice wins
        await clean(page, 'bád báid mór')
        check('keep separate', await ev(page, "() => { go(3); keepSeparate('báid'); return [cleanedTXT().split('\\n'), $('sep-box').hidden, $('s2-sub').textContent]; }"),
              [['bád', 'báid', 'mór'], False, '1 of 1 done'])
        check('…and back again', await ev(page, "() => { $('sep-list').querySelector('button').click(); return [cleanedTXT().split('\\n'), $('sep-box').hidden]; }"),
              [['bád', 'mór'], True])
        check('merging a pair later overrules keep separate', await ev(page, """() => {
            keepSeparate('báid'); go(2); pos = 0; choose('merge', 'bád'); go(3); return [cleanedTXT().split('\\n'), $('sep-box').hidden]; }"""), [['bád', 'mór'], True])
        await clean(page, 'cara cairde mór')
        check('keep separate undoes your own merge, and gives it back', await ev(page, """() => {
            pos = SUGG.findIndex((s) => s.id === 'cairde|cara'); choose('merge', 'cara'); go(3); const a = cleanedTXT();
            keepSeparate('cairde'); const b = cleanedTXT(); $('sep-list').querySelector('button').click(); return [a, b, cleanedTXT()].map((t) => t.split('\\n')); }"""),
              [['cara', 'mór'], ['cairde', 'cara', 'mór'], ['cara', 'mór']])

        # pair cards
        await clean(page, 'Tháinig mo chairde. Is cara maith é.')
        check('a card names the form that is in the text', await ev(page, "[...document.querySelectorAll('#card .choice')].slice(0, 2).map((c) => [c.querySelector('.info').textContent.split(' · ').pop(), c.querySelector('.ctx').textContent])"),
              [['1× in text as chairde', 'Tháinig mo chairde.'], ['1× in text', 'Is cara maith é.']])
        check('keyboard focus stays in step 2', await ev(page, """() => {
            $('input').value = 'cara cairde cur cuir'; work(); const seen = [];
            for (let i = 0; i < SUGG.length; i++) { const b = [...document.querySelectorAll('#card button')].find((x) => x.textContent === 'Keep both'); b.focus(); b.click(); seen.push(document.activeElement.textContent); }
            return seen; }"""), ['Keep both', 'See results'])
        check('a new pair is announced', await ev(page, "() => { pos = 0; renderCard(); return [$('p2-live').getAttribute('role'), $('p2-live').textContent]; }"),
              ['status', 'Pair 1 of 2: cairde, cara'])

        # a form of two dictionary words, neither of them in the text: éisc is of iasc (fish) or éasc (flaw)
        await clean(page, 'Cheannaigh mé éisc.')
        check('an unclear plural is asked about', await ev(page, "[SUGG.map((s) => s.id).sort(), cleanedTXT().split('\\n')]"), [['iasc|éisc', 'éasc|éisc'], ['ceannaigh', 'éisc', 'mé']])
        check('its card has only the two words', await ev(page, """() => {
            pos = SUGG.findIndex((s) => s.id === 'iasc|éisc'); renderCard();
            return [...document.querySelectorAll('#card button')].map((b) => [b.querySelector('.w').textContent, b.querySelector('.info').textContent.split(' · ').pop(), !!b.querySelector('.tag')]); }"""),
              [['iasc', 'not in your text', True], ['éisc', '1× in text', False]])
        check('choosing the headword settles the other pair too', await ev(page, "() => { choose('merge', 'iasc'); return [cleanedTXT().split('\\n'), $('s2-sub').textContent]; }"),
              [['ceannaigh', 'iasc', 'mé'], '2 of 2 done'])
        await clean(page, 'Cheannaigh mé éisc agus arán.')
        check('keeping the form for one pair still lets the other decide', await ev(page, """() => {
            const at = (id) => { pos = SUGG.findIndex((s) => s.id === id); }; DEC = Object.create(null); refresh();
            at('éasc|éisc'); choose('merge', 'éisc'); const a = cleanedTXT().includes('éisc'); at('iasc|éisc'); choose('merge', 'iasc'); return [a, cleanedTXT().split('\\n')]; }"""),
              [True, ['agus', 'arán', 'ceannaigh', 'iasc', 'mé']])

        # interface
        await clean(page, 'bád báid cara cairde')
        check('keep separate and remove have different icons', await ev(page, """() => {
            go(3); const icon = (q) => getComputedStyle(document.querySelector(q), '::before').maskImage; return icon('#out-list button') !== icon('#rm-list button'); }"""), True)
        check('the introduction shows only in step 1', await ev(page, "[1, 2, 3].map((n) => { go(n); return getComputedStyle($('lede')).display !== 'none'; })"), [True, False, False])
        check('skip to results', await ev(page, "() => { pos = 0; go(2); $('skip').click(); return [$('p2').hidden, $('p3').hidden]; }"), [True, False])
        check('step 2 has a tick only when every pair is checked', await ev(page, """() => {
            const tick = () => $('s2').classList.contains('done'); const skipped = tick(); SUGG.forEach((s) => { DEC[s.id] = { d: 'keep' }; }); go(3); return [skipped, tick()]; }"""), [False, True])
        check('Previous, Skip to results and Next fit on one row of a phone', await ev(page, """() => {
            const f = document.createElement('iframe'); f.style.width = '375px'; f.srcdoc = '<style>' + document.querySelector('style').textContent + '</style>' + document.querySelector('.nav').outerHTML.replace(/ hidden(="")?/g, '');
            document.body.append(f); return new Promise((ok) => { f.onload = () => { const y = [...f.contentDocument.querySelectorAll('.nav > *')].map((e) => { const r = e.getBoundingClientRect(); return Math.round((r.top + r.bottom) / 2); }); f.remove(); ok(y.length === 3 && Math.max(...y) - Math.min(...y) < 4); }; }); }"""), True)
        check('start again clears the text and choices', await after_edit(page, """
            type('bád báid mór Aoife'); await settle(); await run(); go(3); dropWord('mór', true); $('again').click(); await settle();
            return [$('p1').hidden, $('input').value, DROPPED.size, $('s3').disabled, store.get('input'), $('undo').hidden]"""), [False, '', 0, True, '', False])
        check('…and undo brings them back', await after_edit(page, """
            $('undo').click(); await settle(); $('run').click(); await settle(); await settle(); return [$('undo').hidden, cleanedTXT()]"""), [True, 'bád'])

        # list with details
        await clean(page, 'Tá bróga agus bróg agam. Is breá liom Gaeilge. Tá an bhróg mór.')
        details = (await ev(page, 'detailsCSV()')).split('\n')
        check('details: columns', details[0], 'word,count,part_of_speech,gender,forms_in_text,example')
        check('details: a noun with its forms', [r for r in details if r.startswith('bróg,')], ['bróg,3,noun,feminine,bróga bróg bhróg,Tá bróga agus bróg agam.'])
        check('details: capital and gender', [r for r in details if r.startswith('Gaeilge,')], ['Gaeilge,1,noun,feminine,Gaeilge,Is breá liom Gaeilge.'])
        check('details: function words have no part of speech', [r.split(',')[2] for r in details if r.startswith(('agus,', 'an,'))], ['', ''])
        check('details: most frequent first', [int(r.split(',')[1]) for r in details[1:]], sorted((int(r.split(',')[1]) for r in details[1:]), reverse=True))

        # choices belong to one document
        await clean(page, 'bád báid')
        await page.evaluate("dropWord('bád', true)")
        check('removal applies to the same text', await clean(page, 'bád báid'), [])
        check('removal does not carry to new text', await clean(page, 'bád bróg'), ['bád', 'bróg'])

        # hostile or unusual text
        out = await clean(page, '<script>window.pwned=1</script><img src=x onerror="window.pwned=2"> bád')
        await page.evaluate('go(3)')
        check('markup in the text never runs', ['bád' in out, await page.evaluate('window.pwned || 0'),
              await page.evaluate("document.querySelectorAll('#p3 img, #p3 script, #found img').length")], [True, 0, 0])
        check("words like 'constructor' are plain words", await clean(page, 'constructor hconstructor', prep=True), ['constructor', 'hconstructor'])
        check('accents typed as combining marks', await clean(page, 'ba\u0301id ba\u0301d b\u200bád'), ['bád'])
        check('tokens over 40 letters are ignored', await clean(page, 'a' * 100000 + ' bád'), ['bád'])

        # CSV safety
        check('CSV formula cells are escaped', await page.evaluate("[csvCell('=1+1'), csvCell('a,b'), csvCell('bád')]"),
              ["'=1+1", '"a,b"', 'bád'])

        # fixtures (snapshots)
        for name in ('cursai-oibre', 'an-teaghlach'):
            text = open(os.path.join(FIX, name + '.txt'), encoding='utf-8').read()
            got, path = await clean(page, text), os.path.join(FIX, name + '.expected.txt')
            if '--update' in sys.argv[1:]:
                with open(path, 'w', encoding='utf-8', newline='\n') as f:
                    f.write('\n'.join(got) + '\n')
            want = open(path, encoding='utf-8').read().split() if os.path.exists(path) else []
            check(f'{name}: words missing from the list', sorted(set(want) - set(got)), [])
            check(f'{name}: words added to the list', sorted(set(got) - set(want)), [])

        # publishing
        footer = await ev(page, "document.querySelector('footer').innerText")
        check('the page credits its sources', [x for x in ('BuNaMo', 'Foras na Gaeilge', 'ODbL', 'wordfreq', 'Robyn Speer', 'CC BY-SA 4.0') if x not in footer], [])
        code = ''.join(open(os.path.join(ROOT, 'src', f), encoding='utf-8').read() for f in ('engine.js', 'ui.js'))
        check('no syntax that Safari before 16.4 cannot read (the page would never start)',
              [x for x in ('(?<=', '(?<!', '.at(', '||=', '&&=', '??=', 'Object.hasOwn', 'structuredClone', '.findLast', '.replaceAll(', 'static {') if x in code], [])

        # build
        check('the build has the same line endings on every system', b'\r' in open(os.path.join(ROOT, 'dist', 'index.html'), 'rb').read(), False)

        check('no page errors', errors, [])
        check('no network requests', [r for r in requests if not r.startswith(('file:', 'data:', 'blob:'))], [])

        # dictionary fallback for browsers without DecompressionStream
        page2, errors2, _ = await open_page(browser, no_decompression_stream=True)
        check('fallback inflater gives the same dictionary', await page2.evaluate('[DICT.lemmas.length, DICT.forms.size]'), n)
        check('no page errors (fallback)', errors2, [])
        await browser.close()

    print(f'\n{len(failures)} failed' if failures else '\nall passed')
    sys.exit(1 if failures else 0)


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')     # the Windows console may not have every character
    asyncio.run(main())
