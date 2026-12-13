"""Exercise real clicks, drags and browser downloads against the offline build."""
from pathlib import Path
import json,sys,wave
from playwright.sync_api import sync_playwright
out=Path('test-output/studio-flow')
out.mkdir(exist_ok=True,parents=True)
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

def attach(page):
    page.on('pageerror',lambda err:errors.append(str(err)))
    page.on('dialog',lambda d:(print('dialog',d.message),d.accept()))
    page.set_default_timeout(3400)
    page.wait_for_selector('[data-a=new]')
def click(a):page.locator(f'[data-a="{a}"]').first.click()
def box(s):return page.locator(s).first.bounding_box()
def shot(name):page.screenshot(path=out/(name+'.png'))
def pos(t,k):
    g=box('#grid')
    key=box(f'[data-a="hear:{k}"]')
    z=page.locator('#grid').evaluate("e=>parseFloat(getComputedStyle(e).getPropertyValue('--z'))")
    x=g['x']+z*(t+.34);y=key['y']+key['height']/2
    assert box('#roll')['y']<y<box('#roll')['y']+box('#roll')['height'],(t,k,y)
    return x,y
def drag(xy,ab):
    m.move(*xy);m.down();m.move(*ab,steps=9);m.up()
def tone(i,target=None,shotname=None):
    item=page.locator(f'[data-voice="{i}"]')
    if target is None:return item.click()
    item.hover()
    m.down();m.move(*target,steps=10)
    print('preview',page.locator('#dropHint').inner_text())
    if shotname:shot(shotname)
    m.up()
def tiles():
    return page.locator('#grid [data-n]').evaluate_all('els=>els.map(x=>[+x.dataset.tick,+x.dataset.key,x.dataset.voiceName])')
def new():
    click('new')
    page.click('[data-choice="26.1.2"]')
    if page.locator('#offline').is_visible(): page.check('#offline')
    page.click('dialog button[type=submit]')
    page.wait_for_selector('#grid')
    assert page.locator('#arrange').is_hidden()
    assert abs(box('#grid')['x']-box('#ruler')['x'])<1
    assert box('#grid')['height']>height*.57
def zoom():
    return page.locator('#grid').evaluate("e=>parseFloat(e.style.getPropertyValue('--z'))")
def submit():
    page.locator('dialog button[type=submit]').click()
def lane(r):
    page.locator(f'[data-r="{r}"] .name b').click()
def save(name):
    click('menu:0');click('saveas')
    file=out/(name+'.rsn')
    collect(file)
    return json.loads(file.read_text('utf8'))['project']
def saved_notes(q):
    return [(i,n['t'],n['k'],n['i']) for i,r in enumerate(q['tracks']) for c in r['clips'] for n in c['ns'] if c['a']<=n['t']<c['b']]
def run():
    new()
    m.click(*pos(1,6))
    assert [1,6,'竖琴'] in tiles()
    m.click(*pos(1,6),button='right')
    assert not tiles()
    click('brush')
    tone(2)
    assert not tiles()
    m.click(*pos(2,12))
    click('libraryBack')
    assert '长笛' in page.locator('.voice').inner_text()
    for t,k in [(6,14),(10,15),(14,12),(18,10),(22,9),(26,11),(30,12)]:m.click(*pos(t,k))
    assert [v[2] for v in tiles()]==['长笛']*8,tiles()
    click('instrument:0')
    tone(3,pos(20,13),'drag-grid')
    assert [20,13,'吉他'] in tiles(),tiles()
    tone(5,pos(10,15))
    assert len(tiles())==9 and [10,15,'钟琴'] in tiles()
    click('undo');assert [10,15,'长笛'] in tiles()
    click('redo');assert [10,15,'钟琴'] in tiles()
    click('hear:12')
    click('instrument:0');tone(0,pos(35,12));click('libraryBack')
    assert [35,12,'竖琴'] in tiles(),tiles()
    click('instrument:0');tone(4);click('applyTone');submit()
    assert all(v[2]=='贝斯' for v in tiles())
    click('undo')
    assert [35,12,'竖琴'] in tiles()
    initial=zoom();click('more');assert zoom()>initial
    click('less');assert abs(zoom()-initial)<.3
    click('add')
    page.locator('[data-sound="4"]').click()
    submit()
    assert '贝斯' in page.locator('[data-a="brush"]').inner_text()
    assert not tiles()
    m.click(*pos(10,12))
    assert [10,12,'贝斯'] in tiles()
    lane(0)
    m.click(*pos(52,12))
    assert [52,12,'长笛'] in tiles()
    assert len(tiles())==11
    click('arrange')
    assert page.locator('[data-r="0"] .clip').count()==2
    page.locator('[data-r="0"] .clip').last.dblclick()
    assert len(tiles())==11
    click('pointer')
    drag(pos(0,17),pos(54,8))
    assert page.locator('.tile.chosen').count()==11
    page.keyboard.press('Escape')
    click('back');click('play');page.wait_for_timeout(460);click('play')
    assert page.locator('#clock').inner_text()!='00:00.0'
    project=save('placed');actual=saved_notes(project)
    print('saved',actual)
    expected=[(0,t,k,2) for t,k in [(2,12),(6,14),(14,12),(18,10),(22,9),(26,11),(30,12),(52,12)]]+[(0,10,15,5),(0,20,13,3),(0,35,12,0),(1,10,12,4)]
    assert sorted(actual)==sorted(expected),actual
    click('home')
    page.locator('#file').set_input_files(out/'placed.rsn')
    page.wait_for_selector('#studio')
    assert saved_notes(save('reopened'))==actual
    for ext in ['wav','mid','nbs']:
        click('export');page.select_option('#format',ext)
        submit()
        file=out/('song.'+ext);collect(file);assert file.stat().st_size>60
        if ext=='wav':
            with wave.open(str(file)) as w:
                assert any(w.readframes(w.getnframes()))
    print('round trip, playback and export passed')
def more():
    click('home');page.wait_for_selector('#recent button')
    page.reload()
    page.locator('#recent button').first.click()
    page.wait_for_selector('#studio')
    assert page.locator('.lane').count()==2
    print('recovered recent project')
    click('home');new();click('instrument:0');tone(3);click('applyTone')
    for t in [2,3,4,6]:m.click(*pos(t,12))
    assert [n[0] for n in tiles()]==[2,3,4,6],tiles()
    click('notevoice');page.locator('[data-sound="2"]').click();page.locator('dialog button[type="submit"]').click()
    assert [6,12,'长笛'] in tiles()
    m.click(*pos(9,14));assert [9,14,'吉他'] in tiles()
    drag(pos(9,14),pos(10,13))
    assert [10,13,'吉他'] in tiles(),tiles()
    page.keyboard.press('Delete');assert len(tiles())==4
    click('undo');assert len(tiles())==5
    page.keyboard.press('Escape')
    z=zoom();click('arrange');page.locator('.clip').first.click();page.keyboard.press('Control+d')
    assert page.locator('.clip').count()==2
    first=box('.clip')
    drag((first['x']+38,first['y']+18),(first['x']+38+z,first['y']+18))
    # Moving into another clip must leave both untouched.
    assert box('.clip')['x']==first['x']
    rule=box('#ruler')
    def ruler(t):return (rule['x']+t*z,rule['y']+18)
    m.click(*ruler(5));m.click(first['x']+2*z,first['y']+15)
    page.keyboard.press('s');assert page.locator('.clip').count()==3
    click('undo')
    last=page.locator('.clip').last.bounding_box()
    drag((last['x']+last['width']-2,last['y']+15),(last['x']+last['width']-2-3*z,last['y']+15))
    assert len(saved_notes(save('short')))<10
    last=page.locator('.clip').last.bounding_box()
    drag((last['x']+last['width']-2,last['y']+15),(last['x']+last['width']-2+3*z,last['y']+15))
    assert len(saved_notes(save('restored')))==10
    print('adjacent notes, selected-only timbre, drag, delete, undo, duplicate, split, overlap prevention and trim recovery OK')
    m.click(*ruler(3),button='right')
    page.get_by_text('添加标记',exact=True).click()
    page.fill('#text','换乐器')
    page.locator('dialog button[type=submit]').click()
    assert page.locator('.flag').inner_text()=='换乐器'
    click('home')
    page.wait_for_selector('[data-a=new]')
    if page.locator('[data-a=sample]').count():
        click('sample');page.wait_for_selector('#ruler',timeout=8000)
        rule=box('#ruler')
        lane(1);z=zoom()
        page.select_option('#ghost','0')
        assert page.locator('.tile.ghost').count()>0
        click('solo:0');click('solo:1')
        drag((rule['x']+16*z,rule['y']+13),(rule['x']+115*z,rule['y']+13))
        page.keyboard.press('l');click('selectrange')
        page.check('[data-range-track="1"]')
        submit()
        print(page.locator('.detail').inner_text())
        assert '17' in page.locator('.detail').inner_text()
        baseline=saved_notes(save('prior'));assert len(baseline)==405
        click('trial');click('early')
        click('play');page.wait_for_timeout(460)
        clock=page.locator('#clock').inner_text()
        click('before');page.wait_for_timeout(300);click('after')
        assert page.locator('#clock').inner_text()!=clock
        click('play');click('discard');assert saved_notes(save('discarded'))==baseline
        click('trial');click('early');click('accept')
        changed=saved_notes(save('adopted'))
        assert len(changed)==405
        diff=[(a,b) for a,b in zip(baseline,changed) if a!=b]
        assert len(diff)==17 and all(b==(1,a[1]-1,a[2],a[3]) for a,b in diff)
        click('undo');assert saved_notes(save('undone'))==baseline
        print('sample: 17 / 405 changed, discard and undo restored all; audition controls OK')
        click('home')
    for fmt in ['mid','nbs','wav']:
        with page.expect_file_chooser() as fc:click('import')
        fc.value.set_files(out/('song.'+fmt))
        if fmt!='wav':page.locator('dialog button[type=submit]').click()
        page.click('[data-choice="26.1.2"]')
        if page.locator('#offline').is_visible(): page.check('#offline')
        page.click('dialog button[type=submit]')
        page.wait_for_selector('#studio')
        if fmt!='wav':assert len(saved_notes(save('re-'+fmt)))==12
        else:
            assert page.locator('#refwave').is_visible()
            click('mode:mix');click('mode:ref');click('mode:rs')
        click('home')
    print('re-imports OK')
    click('sample')
    page.wait_for_selector('#grid')
    assert len(tiles())>=20
    page.select_option('#ghost','1')
    assert page.locator('.tile.ghost').count()>0
    click('play');page.wait_for_timeout(360);click('play')
    click('arrange');click('fit')
    assert page.locator('.clip').count()==31
    click('write');click('brush');tone(3)
    m.click(*pos(13,14));click('libraryBack')
    assert [13,14,'吉他'] in tiles()
    assert '竖琴' in page.locator('[data-a="brush"]').inner_text()
    assert len(saved_notes(save('sample')))==406
    shot('sample')
    print('eight-track sample and temporary brush passed')

with sync_playwright() as pw:
    browser=pw.chromium.connect_over_cdp(sys.argv[-1])
    width=int(sys.argv[1]) if len(sys.argv)>1 else 1440
    height=int(sys.argv[2]) if len(sys.argv)>2 else 900
    page=browser.contexts[0].pages[0];page.set_viewport_size(dict(width=width,height=height))
    m=page.mouse;attach(page)
    try:
        run()
        if 'more' in sys.argv:more()
        assert not errors,errors
    except:
        shot('failure')
        print(errors)
        raise
    finally:print("done")
