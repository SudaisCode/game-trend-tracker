"""Steam collector: official charts + store lists, live player counts, tags.

Sources (public, no key):
  - ISteamChartsService/GetMostPlayedGames   -> top 100 by daily peak
  - store search (topsellers, popularnew)      -> Top Sellers, New & Trending
  - featuredcategories                         -> New Releases
  - ISteamUserStats/GetNumberOfCurrentPlayers  -> live players per game
  - store appdetails + SteamSpy appdetails     -> name, genres, release date, tags, reviews
"""
import concurrent.futures as cf
import datetime as dt
import html
import re
import threading
import time

from common import (day_key, get_json, get_text, hour_key, list_files, load_json, now, path,
                    prune, read_csv_gz, save_json, write_csv_gz)

MOST_PLAYED = "https://api.steampowered.com/ISteamChartsService/GetMostPlayedGames/v1/"
SEARCH = "https://store.steampowered.com/search/results/?filter={}&infinite=1&count=100&start=0&cc=us&l=english"
FEATURED = "https://store.steampowered.com/api/featuredcategories?cc=us&l=english"
PLAYERS = "https://api.steampowered.com/ISteamUserStats/GetNumberOfCurrentPlayers/v1/?appid={}"
APPDETAILS = "https://store.steampowered.com/api/appdetails?appids={}&cc=us&l=english&filters=basic,genres,release_date,price_overview"
SPY = "https://steamspy.com/api.php?request=appdetails&appid={}"

META_CAP = 110            # store appdetails per run (store rate limit ~200 / 5 min)
SPY_CAP = 150             # SteamSpy allows ~1 request / second
HOURLY_KEEP_DAYS = 8
KEEP_TRACKING_MIN = 100   # keep polling an app while it has at least this many players


def parse_search(text):
    """Returns list of (appid, name, release) from a store search 'infinite' JSON payload."""
    out = []
    try:
        import json
        h = json.loads(text).get("results_html", "")
    except Exception:
        return out
    for block in h.split("<a href=")[1:]:
        m = re.search(r'data-ds-appid="(\d+)"', block)
        if not m:
            continue
        name = re.search(r'<span class="title">(.*?)</span>', block, re.S)
        rel = re.search(r'search_released[^>]*>\s*(.*?)\s*<', block, re.S)
        out.append((int(m.group(1)), html.unescape(name.group(1)) if name else "",
                    html.unescape(rel.group(1)).strip() if rel else ""))
    return out


def collect():
    t = now()
    stamp = t.strftime("%Y-%m-%d %H:%M")
    apps = load_json(path("steam", "apps.json"), {})
    lists = {}

    mp = (get_json(MOST_PLAYED) or {}).get("response", {}).get("ranks", [])
    lists["mostplayed"] = [{"a": r["appid"], "r": r["rank"], "lw": r.get("last_week_rank"),
                            "pk": r.get("peak_in_game")} for r in mp]
    for key, flt in (("topsellers", "topsellers"), ("popularnew", "popularnew")):
        rows = parse_search(get_text(SEARCH.format(flt)) or "")
        lists[key] = [a for a, _, _ in rows]
        for a, name, rel in rows:
            m = apps.setdefault(str(a), {"fs": stamp})
            m.setdefault("n", name)
            if rel and not m.get("rel"):
                m["rel"] = rel
    feat = get_json(FEATURED) or {}
    lists["newreleases"] = [i["id"] for i in (feat.get("new_releases") or {}).get("items", []) if i.get("id")]
    print(f"  steam lists: " + ", ".join(f"{k}={len(v)}" for k, v in lists.items()))

    tracked = {str(r["a"]) for r in lists["mostplayed"]}
    for k in ("topsellers", "popularnew", "newreleases"):
        tracked |= {str(a) for a in lists[k]}
    tracked |= {a for a, m in apps.items() if (m.get("pl") or 0) >= KEEP_TRACKING_MIN}
    for a in tracked:
        apps.setdefault(a, {"fs": stamp})

    def players(appid):
        d = get_json(PLAYERS.format(appid), tries=3, timeout=15)
        return appid, ((d or {}).get("response") or {}).get("player_count")

    with cf.ThreadPoolExecutor(10) as ex:
        live = {a: c for a, c in ex.map(players, sorted(tracked)) if c is not None}
    for a, c in live.items():
        apps[a]["pl"] = c
    print(f"  steam players: {len(live)} games, {sum(live.values()):,} players")

    # metadata backfill (two slow, rate-limited sources in parallel threads)
    need_meta = [a for a in tracked if "genres" not in apps[a]][:META_CAP]
    week_ago = (t - dt.timedelta(days=7)).strftime("%Y-%m-%d")
    recent = (t - dt.timedelta(days=120)).strftime("%Y-%m-%d")
    need_spy = sorted(
        (a for a in tracked if apps[a].get("spy", "") < (day_key(t) if apps[a].get("relIso", "") >= recent else week_ago)),
        key=lambda a: -(live.get(a) or 0))[:SPY_CAP]
    lock = threading.Lock()

    def meta_worker():
        for a in need_meta:
            d = (get_json(APPDETAILS.format(a), tries=2) or {}).get(a) or {}
            if d.get("success"):
                x = d["data"]
                rel = (x.get("release_date") or {}).get("date", "")
                with lock:
                    m = apps[a]
                    m.update({"n": x.get("name") or m.get("n", ""), "type": x.get("type"),
                              "free": bool(x.get("is_free")),
                              "price": ((x.get("price_overview") or {}).get("final") or 0) / 100,
                              "genres": [g["description"] for g in x.get("genres") or []],
                              "img": x.get("header_image"), "desc": (x.get("short_description") or "")[:300],
                              "rel": rel or m.get("rel", ""), "relIso": to_iso(rel)})
            else:
                with lock:
                    apps[a].setdefault("genres", [])
            time.sleep(1.4)

    def spy_worker():
        for a in need_spy:
            d = get_json(SPY.format(a), tries=2, timeout=20) or {}
            if d.get("name"):
                tags = d.get("tags") or {}
                if isinstance(tags, dict):
                    tags = [k for k, _ in sorted(tags.items(), key=lambda kv: -kv[1])][:6]
                else:
                    tags = []
                with lock:
                    m = apps[a]
                    m.update({"tags": tags, "pos": d.get("positive", 0), "neg": d.get("negative", 0),
                              "own": d.get("owners", ""), "spy": day_key(t)})
                    m.setdefault("n", d.get("name"))
            time.sleep(1.05)

    th = [threading.Thread(target=meta_worker), threading.Thread(target=spy_worker)]
    [x.start() for x in th]
    [x.join() for x in th]
    print(f"  steam meta +{len(need_meta)}, tags/reviews +{len(need_spy)}")

    hk, dk = hour_key(t), day_key(t)
    write_csv_gz(path("steam", "hourly", f"{hk}.csv.gz"), ["a", "c"], [[a, c] for a, c in live.items()])
    save_json(path("steam", "lists", f"{dk}.json"), lists)
    rebuild_daily(dk, apps)
    prune(path("steam", "hourly"), ".csv.gz", hour_key(t - dt.timedelta(days=HOURLY_KEEP_DAYS)))
    prune(path("steam", "lists"), ".json", day_key(t - dt.timedelta(days=120)))
    save_json(path("steam", "apps.json"), apps)


def to_iso(s):
    for fmt in ("%b %d, %Y", "%d %b, %Y", "%b %Y", "%B %d, %Y"):
        try:
            return dt.datetime.strptime(s.strip(), fmt).strftime("%Y-%m-%d")
        except Exception:
            pass
    return ""


def rebuild_daily(dk, apps):
    folder = path("steam", "hourly")
    total, peak, n = {}, {}, 0
    for f in list_files(folder, ".csv.gz"):
        if not f.startswith(dk):
            continue
        n += 1
        for r in read_csv_gz(f"{folder}/{f}"):
            c = int(r["c"])
            total[r["a"]] = total.get(r["a"], 0) + c
            peak[r["a"]] = max(peak.get(r["a"], 0), c)
    rows = [[a, round(total[a] / n), peak[a], (apps.get(a) or {}).get("pos", 0) + (apps.get(a) or {}).get("neg", 0)]
            for a in total]
    write_csv_gz(path("steam", "daily", f"{dk}.csv.gz"), ["a", "avg", "peak", "reviews"], rows)
