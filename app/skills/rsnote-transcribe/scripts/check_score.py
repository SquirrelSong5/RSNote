"""Read-only RSNote trigger diagnostics. Python 3.9+, no third-party packages."""
import argparse
from collections import Counter
import json
from pathlib import Path
import subprocess


def read_cli(command, project, *args):
    result = subprocess.run(
        ["rsnote", command, str(project), *args, "--json"],
        capture_output=True, encoding="utf-8", errors="replace",
    )
    if result.returncode:
        raise ValueError(result.stderr.strip() or result.stdout.strip() or "rsnote failed")
    return json.loads(result.stdout)


def intervals(ticks):
    times = sorted(set(ticks))
    return [(a, b, b - a) for a, b in zip(times, times[1:])]


def summarize(info, hits, lead):
    # --audible applies mute/solo, but zero-velocity triggers are silent in a build.
    hits = [h for h in hits if h["a"] > 0]
    by_track = Counter(h["r"] + 1 for h in hits)
    by_tick = Counter(h["t"] for h in hits)
    keys = Counter((h["t"], h["i"], h["k"]) for h in hits)
    gaps = intervals(by_tick)
    peak = max(by_tick.values(), default=0)
    tracks = info["tracks"]
    aux = sum(by_track[t["index"]] for t in tracks if t.get("aux"))
    out = {
        "revision": info["revision"],
        "bpm": info["bpm"],
        "audible_hits": len(hits),
        "tracks": [
            {"track": t["index"], "name": t["name"], "hits": by_track[t["index"]]}
            for t in tracks
        ],
        "aux_flagged_hits": aux,
        "aux_percent": round(100 * aux / len(hits), 2) if hits else None,
        "peak_simultaneous": peak,
        "peak_ticks_sample": sorted(t for t, n in by_tick.items() if n == peak)[:6],
        "largest_internal_gaps_start_end_ticks": sorted(gaps, key=lambda p: -p[2])[:6],
        "same_voice_key_groups": sum(n > 1 for n in keys.values()),
        "same_voice_key_sample": [
            {"tick": t, "voice_index": i, "k": k, "count": count}
            for (t, i, k), count in keys.items() if count > 1
        ][:6],
    }
    if lead is not None:
        ticks = [h["t"] for h in hits if h["r"] + 1 == lead]
        steps = intervals(ticks)
        out["lead"] = {
            "track": lead,
            "hits": len(ticks),
            "polyphonic_ticks_sample": sorted(t for t, n in Counter(ticks).items() if n > 1)[:6],
            "one_tick_pairs_sample": [[a, b] for a, b, d in steps if d == 1][:6],
            "common_intervals_ticks_count": Counter(d for a, b, d in steps).most_common(6),
        }
    return out


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", type=Path)
    parser.add_argument("--start", type=int, default=0, help="first tick, inclusive")
    parser.add_argument("--end", type=int, help="last tick, exclusive")
    parser.add_argument("--lead", type=int, help="1-based melody track")
    args = parser.parse_args()
    if args.start < 0 or (args.end is not None and args.end <= args.start):
        parser.error("require 0 <= start < end")
    project = args.project.resolve()
    bounds = ["--start", str(args.start)]
    if args.end is not None:
        bounds.extend(["--end", str(args.end)])
    try:
        info = read_cli("inspect", project)
        if args.lead is not None and not 1 <= args.lead <= len(info["tracks"]):
            parser.error("lead must be a valid 1-based track index")
        hits = read_cli("triggers", project, "--audible", "--revision", info["revision"], *bounds)
        if read_cli("inspect", project)["revision"] != info["revision"]:
            parser.error("project changed during analysis; inspect the saved revision again")
        out = summarize(info, hits, args.lead)
        out["range_start_end"] = [args.start, args.end]
        print(json.dumps(out, indent=2))
    except (OSError, ValueError, KeyError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
