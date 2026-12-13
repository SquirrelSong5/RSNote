"""Offline RSNote companion. Read a project or propose a non-destructive edit."""
import argparse, json, pathlib, sys
def main():
    p = argparse.ArgumentParser(description="RSNote · 读取工程或生成可试听的修改建议")
    p.add_argument("project",type=pathlib.Path,help=".rsn 工程")
    p.add_argument("--track",type=int,help="音轨序号，从 1 开始")
    p.add_argument("--start",type=int,default=0,help="起始红石刻（含）")
    p.add_argument("--end",type=int,help="结束红石刻（不含）")
    p.add_argument("--shift",type=int,default=0,help="起音偏移刻数")
    p.add_argument("--voice",choices="harp pling flute guitar bass bell chime basedrum snare hat banjo bit cow_bell didgeridoo iron_xylophone xylophone trumpet trumpet_exposed trumpet_weathered trumpet_oxidized".split())
    p.add_argument("--out",type=pathlib.Path,help="新建 .rsnp 建议文件，不更改原工程")
    a=p.parse_args()
    data=json.loads(a.project.read_text("utf-8-sig"))
    if data.get("format")!="RSNote-prototype-1":p.error("需要 .rsn 工程")
    q=data["project"]
    if not q.get("revision") or data.get("schema",1)!=1:p.error("不支持的工程版本")
    if a.start<0 or a.end is not None and a.end<=a.start:p.error("范围应为非负、左闭右开")
    if abs(a.shift)>36000:p.error("偏移超过 36000 刻")
    def notes(t):
        return [n for c in t["clips"] for n in c["ns"] if c["a"]<=n["t"]<c["b"] and a.start<=n["t"] and (a.end is None or n["t"]<a.end)]
    tracks=q["tracks"]
    if a.track is not None and not 1<=a.track<=len(tracks):p.error("音轨不存在")
    if a.out is None:
        if a.shift or a.voice:p.error("生成修改需要 --out")
        view={"project":q["name"],"revision":q["revision"],"range":data.get("view",{}).get("range"),"tracks":[{"index":i,"name":t["name"],"notes":len(notes(t))} for i,t in enumerate(tracks,1)]}
        if a.track:view["notes"]=notes(tracks[a.track-1])
        print(json.dumps(view,ensure_ascii=False,indent=2))
        return
    if not a.track or not (a.shift or a.voice) or a.out.suffix.lower()!=".rsnp":p.error("请设置 --track、--shift 或 --voice，以及新的 .rsnp 文件")
    ns=notes(tracks[a.track-1])
    if not ns:p.error("指定范围内没有音符")
    if min(n["t"] for n in ns)+a.shift<0:p.error("起音超出工程起点")
    patch={"format":"RSNote-proposal-1","revision":q["revision"],"track":a.track-1,"ids":[n["id"] for n in ns],"shift":a.shift,"voice":a.voice}
    with a.out.open("x",encoding="utf8") as f:json.dump(patch,f,ensure_ascii=False)
    print(f"生成 {len(ns)} 个音符的修改建议。请在原工程中导入 {a.out.name}")
if __name__=="__main__":
    try:main()
    except (ValueError,OSError,KeyError,TypeError,AttributeError) as e:sys.exit(str(e))
