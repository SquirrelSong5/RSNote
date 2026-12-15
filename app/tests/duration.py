"""Mouse-based duration, playback and file checks for the standalone editor."""
from pathlib import Path
import os, sys, json, wave, array
if not os.environ.get('RSNOTE_TEST_CDP') or sys.argv[-1] != os.environ['RSNOTE_TEST_CDP']:
    raise SystemExit('Run via npm run e2e with an isolated hidden Electron profile')
from playwright.sync_api import sync_playwright
out=Path('test-output/length')
out.mkdir(parents=True,exist_ok=True)
review=Path('test-output/shots')
errors=[]
def collect(path):
    import time, os, shutil
    actual=Path(os.environ['RS_OUTPUT'])/('result'+path.suffix)
    for _ in range(200):
        if actual.exists():
            shutil.copyfile(actual,path)
            actual.unlink()
            return
        page.wait_for_timeout(60)
    raise Exception((path,errors))

def click(a):page.locator(f'[data-a="{a}"]').first.click()
def submit():page.locator('dialog button[type=submit]').click()
def shot(n):
    m.move(320,10)
    if width==1440:page.screenshot(path=review/(n+'.png'))
def pos(t,k):
    g=page.locator('#grid').bounding_box()
    key=page.locator(f'[data-a="hear:{k}"]').bounding_box()
    return g['x']+z*(t+.34),key['y']+key['height']/2
def stretch(t,dt):
    el=page.locator(f'[data-tick="{t}"] .durationEdge')
    box=el.bounding_box()
    x=box['x']+box['width']/2;y=box['y']+box['height']/2
    m.move(x,y);m.down();m.move(x+dt*z,y,steps=8);m.up()
def kind(k):page.locator(f'[data-kind="{k}"]').click()
def check(t,span):assert page.locator(f'.ink-track[data-tick="{t}"]').first.get_attribute('data-span')==str(span)
def export(ext,name):
    click('menu:0');click('export');page.select_option('#format',ext)
    submit()
    collect(out/(name+'.'+ext))
def save(name):
    click('menu:0');click('saveas')
    f=out/(name+'.rsn');collect(f)
    return json.loads(f.read_text('utf8'))['project']['tracks'][0]['clips']
def open_file(name):
    click('home');page.wait_for_selector('[data-a=new]');page.locator('#file').set_input_files(out/name)
    if not name.endswith('.rsn'):
        submit()
        page.click('[data-choice="26.1.2"]')
        if page.locator('#offline').is_visible(): page.check('#offline')
        submit()
    page.wait_for_selector('#grid')
def run():
    global z
    click('new')
    page.click('[data-choice="26.1.2"]')
    if page.locator('#offline').is_visible(): page.check('#offline')
    page.click('dialog button[type=submit]')
    page.wait_for_selector('#grid')
    z=page.locator('#grid').evaluate("el=>parseFloat(el.style.getPropertyValue('--z'))")
    click('brush');page.locator('[data-voice="2"]').click()
    m.click(*pos(2,12))
    export('wav','single')
    stretch(2,11);check(2,12)
    click('undo');check(2,1);click('redo');check(2,12)
    m.click(*pos(2,12));click('duration')
    assert '6 次' in page.locator('#triggerDetails .disclosure-toggle').inner_text()
    kind('fade');page.locator('#triggerDetails .disclosure-toggle').click()
    assert page.locator('.planList div').count()==6
    page.locator('.planList div').last.wait_for(state='visible')
    assert '14%' in page.locator('.planList div').last.inner_text()
    page.locator('#audition').click();page.wait_for_timeout(220);page.locator('#audition').click()
    page.wait_for_selector('#toast',state='hidden')
    shot('渐弱触发明细')
    submit();check(2,12)
    cs=save('fade')
    assert len(cs[0]['ns'])==1 and cs[0]['ns'][0]['tail']==dict(kind='fade',ticks=12)
    export('wav','fade');export('mid','fade');export('nbs','fade')
    with wave.open(str(out/'fade.wav')) as w:
        a=array.array('h',w.readframes(w.getnframes()));rate=w.getframerate()
        peaks=[max(map(abs,a[t*rate//10:(t+1)*rate//10])) for t in range(2,14,2)]
        print('WAV peaks:',peaks)
        # Synth tails overlap. Compare the mix with six scaled copies of the same
        # isolated hit instead of assuming the combined peak falls at every onset.
        with wave.open(str(out/'single.wav')) as single:
            assert single.getframerate()==rate and single.getnchannels()==w.getnchannels()==1
            hit=array.array('h',single.readframes(single.getnframes()))
        assert max(map(abs,hit))>100 and not any(hit[:2*rate//10])
        expected=[0.0]*len(a)
        for j in range(6):
            delay=j*rate//5
            gain=.14**(j/5)
            for i,x in enumerate(hit[:len(a)-delay]):
                expected[delay+i]+=gain*x
        error=max(abs(x-y) for x,y in zip(a,expected))
        print('fade WAV maximum sample error:',error)
        # 16-bit truncation of the single hit (sum of gains < 3) and mixed output.
        assert error<=4
    for ext in ['mid','nbs']:
        open_file('fade.'+ext)
        ns=save('check')[0]['ns']
        assert [n['t'] for n in ns]==list(range(2,14,2))
        assert all(a['a']>b['a'] for a,b in zip(ns,ns[1:]))
    open_file('fade.rsn');check(2,12)
    click('arrange')
    rule=page.locator('#ruler').bounding_box()
    m.click(rule['x']+7*z,rule['y']+13)
    page.locator('.clip').first.click();click('split')
    assert page.locator('.clip').count()==2
    export('wav','split')
    split=save('cut')
    assert [(n['t'],round(n['a'],6)) for n in split[1]['ns'] if n['t']>=7]==[(2+2*j,round(.5*.14**(j/5),6)) for j in (3,4,5)]
    with wave.open(str(out/'split.wav')) as w:
        b=array.array('h',w.readframes(w.getnframes()))
        assert len(a)==len(b) and w.getframerate()==rate
        # Independent Web Audio renders can round a sample differently by one 16-bit LSB.
        differences=[abs(x-y) for x,y in zip(a,b) if x!=y]
        print('split WAV mismatching samples / largest 16-bit difference',len(differences),max(differences,default=0))
        assert max(differences,default=0)<=1
    click('undo');click('write');check(2,12)
    m.click(*pos(2,12));page.keyboard.press('d');kind('repeat')
    page.fill('#interval','3');page.fill('#ticks','15')
    assert '5 次' in page.locator('#triggerDetails .disclosure-toggle').inner_text()
    submit();check(2,15)
    click('duration');kind('natural');submit();check(2,1)
    click('undo');check(2,15)
    stretch(2,-14);check(2,1)
    m.click(*pos(10,12));stretch(2,20);check(2,8);check(10,1)
    m.click(*pos(10,12),button='right');check(2,8)
    click('home');click('sample');page.wait_for_selector('#grid')
    z=page.locator('#grid').evaluate("el=>parseFloat(el.style.getPropertyValue('--z'))")
    check(0,5);check(6,1);check(9,5)
    page.wait_for_selector('#toast',state='hidden')
    shot('琴格延音')
    click('brush');shot('乐器色谱')
    labels=[v['label'] for v in json.loads(Path('domain/voices.json').read_text('utf8'))]
    assert sorted(page.locator('.tone small').all_text_contents())==sorted(labels)
    assert page.locator('.tone .cube img').evaluate_all('xs=>xs.length===60 && xs.every(x=>x.complete&&x.naturalWidth===16)')
    paths=page.locator('.tone path:first-child').evaluate_all('els=>els.filter(e=>e.parentNode.classList.contains("instrumentMark")).map(e=>e.getAttribute("d"))')
    colors=page.locator('.tone .instrumentMark').evaluate_all('els=>els.map(e=>e.getAttribute("stroke"))')
    assert len(set(paths))==len(set(colors))==20
    def tile_color(t):
        return page.locator(f'.ink-track[data-tick="{t}"]').first.evaluate("e=>e.style.getPropertyValue('--tone')")
    track_color=page.locator('.lane.focused').evaluate("e=>getComputedStyle(e).getPropertyValue('--tc').trim()")
    assert track_color and tile_color(0)==track_color and tile_color(6)==track_color
    assert page.locator('[data-voice="2"]').get_attribute('data-tip').find('黏土块')>=0
    page.keyboard.press('Escape');click('arrange');click('fit');shot('彩色编排')
    assert page.locator('[data-r="0"] .clip path').count()==4
    page.locator('[data-a^="groupplus:"]').first.click()
    page.locator('#popup [data-a^="inGroup:"]').click()
    assert sorted(page.locator('.bank .instrumentMark').evaluate_all('els=>els.map(e=>e.getAttribute("stroke"))'))==sorted(colors)
    assert page.locator('.bank small').all_text_contents()==labels
    assert page.locator('.bank .cube').count()==20
    shot('添加音轨')
    page.keyboard.press('Escape')
    click('home')
    page.wait_for_selector('[data-a=new]')
    if page.locator('[data-a=sample]').count():
        click('sample');page.wait_for_selector('#grid')
        click('arrange');shot('原创示例多轨')
    print(width,'passed',errors)
    assert not errors
with sync_playwright() as pw:
    browser=pw.chromium.connect_over_cdp(sys.argv[-1])
    width,height=map(int,sys.argv[1:3])
    page=browser.contexts[0].pages[0];page.set_viewport_size(dict(width=width,height=height))
    page.set_default_timeout(5300)
    page.on('pageerror',lambda err:errors.append(str(err)))
    page.wait_for_selector('[data-a=new]')
    m=page.mouse
    try:run()
    except:
        page.screenshot(path=out/'fail.png')
        print(errors);raise
    finally:print("done")
