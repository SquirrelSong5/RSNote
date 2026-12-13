"""Build the private sound, block and demo pack from local files only."""
import argparse, base64, json, zipfile, os, sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
game = Path(os.environ.get("APPDATA", Path.home())) / ".minecraft"
if sys.platform == "darwin":
    game = Path.home() / "Library/Application Support/minecraft"
parser = argparse.ArgumentParser()
parser.add_argument("--game", type=Path, default=game)
parser.add_argument("--jar", type=Path)
parser.add_argument("--index", default="30")
parser.add_argument("--demo", type=Path, default=None)
parser.add_argument("--out", type=Path, default=root/".local"/"media.json")
args = parser.parse_args()
assets = args.game/"assets"
index = json.loads((assets/"indexes"/(args.index+".json")).read_text("utf8"))["objects"]

def asset(key):
    digest = index["minecraft/"+key]["hash"]
    return (assets/"objects"/digest[:2]/digest).read_bytes()

def encode(data):
    return base64.b64encode(data).decode("ascii")

sounds = json.loads(asset("sounds.json"))
voices = json.loads((root/"domain/voices.json").read_text("utf8"))
media = dict(bank={}, blocks=[], notes=[], lyrics=[])
with zipfile.ZipFile(args.jar or next(args.game.glob("versions/26.1.2*/*.jar"))) as jar:
    print(jar.filename)
    def texture(key):
        return "data:image/png;base64,"+encode(jar.read("assets/minecraft/textures/block/"+key+".png"))
    for voice in voices:
        key, block = voice["id"], voice["block"]
        sample = sounds["block.note_block."+key]["sounds"][0]
        if isinstance(sample, dict):
            sample = sample["name"]
        media["bank"][key] = encode(asset("sounds/"+sample+".ogg"))
        side = block+"_side" if block in ("pumpkin","hay_block","bone_block") else block
        top = block+"_top" if side != block else block
        media["blocks"].append([texture(side),texture(top)])
if args.demo:
    data = json.loads(args.demo.read_text("utf8"))
    for key in ("notes","lyrics","ref","peaks","rate","duration"):
        media[key] = data[key]
    assert len(media["notes"]) == 6694
args.out.parent.mkdir(parents=True, exist_ok=True)
args.out.write_text(json.dumps(media,separators=(",",":")), "utf8")
print(args.out, len(media["blocks"]), len(media["bank"]),len(media["notes"]))