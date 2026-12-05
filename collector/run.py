"""Entry point: collect Roblox + Steam, then build the dashboard. One failing source never stops the rest."""
import sys
import time
import traceback

import build_site
import roblox
import steam


def step(name, fn):
    t = time.time()
    print(f"== {name}")
    try:
        fn()
        print(f"   done in {time.time() - t:.0f}s")
        return True
    except Exception:
        traceback.print_exc()
        print(f"   {name} FAILED (continuing)")
        return False


if __name__ == "__main__":
    only = sys.argv[1:] or ["roblox", "steam", "build"]
    ok = True
    if "roblox" in only:
        ok &= step("Roblox", roblox.collect)
    if "steam" in only:
        ok &= step("Steam", steam.collect)
    if "build" in only:
        ok &= step("Build site", build_site.main)
    sys.exit(0)
