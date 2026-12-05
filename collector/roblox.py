"""Roblox collector: discovers games, snapshots players every run, keeps history.

Sources (all public, no login):
  - Rolimons game list         -> discovery of ~8k games that have players
  - Roblox explore charts       -> Top Earning, Trending, Up-and-Coming, genre charts...
  - games.roblox.com/v1/games   -> live players, visits, genre + subgenre, created/updated
  - games.roblox.com/v1/games/votes, thumbnails API
"""
import concurrent.futures as cf
import datetime as dt
import os

from common import (RATE_LIMITED, chunks, day_key, get_json, hour_key, list_files, load_json, now,
                    path, prune, q, read_csv_gz, save_json, write_csv_gz)

ROLIMONS = "https://api.rolimons.com/games/v1/gamelist"
SORTS = "https://apis.roblox.com/explore-api/v1/get-sorts?sessionId=trendtracker&device=all&country=all"
UNIVERSE = "https://apis.roblox.com/universes/v1/places/{}/universe"
GAMES = "https://games.roblox.com/v1/games?universeIds={}"
VOTES = "https://games.roblox.com/v1/games/votes?universeIds={}"
THUMBS = "https://thumbnails.roblox.com/v1/games/multiget/thumbnails?universeIds={}&countPerUniverse=1&defaults=true&size=768x432&format=Webp&isCircular=false"
ICONS = "https://thumbnails.roblox.com/v1/games/icons?universeIds={}&size=150x150&format=Webp&isCircular=false"

RESOLVE_MIN_CCU = 5        # only map places that have at least this many players
RESOLVE_CAP = 800          # max new place->universe lookups per run (Roblox rate-limits this)
SEED = os.path.join(os.path.dirname(os.path.abspath(__file__)), "seed_placemap.json")
HOURLY_KEEP_DAYS = 8
CHART_KEEP_DAYS = 120
HIST_CAP = 20


def _pool_map(fn, items, workers=12):
    with cf.ThreadPoolExecutor(workers) as ex:
        return list(ex.map(fn, items))


def fetch_charts():
    charts, names = {}, {}
    token = None
    for _ in range(12):
        url = SORTS + (f"&sortsPageToken={q(token)}" if token else "")
        d = get_json(url)
        if not d:
            break
        for s in d.get("sorts", []):
            games = s.get("games") or []
            if s.get("contentType") != "Games" or not games:
                continue
            sid = s.get("sortId")
            charts[sid] = [
                {"u": g.get("universeId"), "p": g.get("rootPlaceId"), "n": g.get("name"),
                 "c": g.get("playerCount"), "uv": g.get("totalUpVotes"), "dv": g.get("totalDownVotes")}
                for g in games if g.get("universeId")
            ]
            names[sid] = s.get("sortDisplayName") or sid
        token = d.get("nextSortsPageToken")
        if not token:
            break
    return charts, names


def _push_hist(lst, value, stamp):
    if not lst or lst[-1][1] != value:
        lst.append([stamp, value])
    del lst[:-HIST_CAP]


def collect():
    t = now()
    stamp = t.strftime("%Y-%m-%d %H:%M")
    meta = load_json(path("roblox", "meta.json"), {})
    placemap = {**load_json(SEED, {}), **load_json(path("roblox", "placemap.json"), {})}

    # 1) discovery via Rolimons
    rl = get_json(ROLIMONS, timeout=60) or {}
    place_ccu = {}
    for pid, row in (rl.get("games") or {}).items():
        try:
            place_ccu[pid] = int(row[1])
        except Exception:
            pass
    print(f"  rolimons: {len(place_ccu)} places")

    # 2) official charts
    charts, chart_names = fetch_charts()
    for rows in charts.values():
        for g in rows:
            if g["p"]:
                placemap[str(g["p"])] = g["u"]
    print(f"  charts: {len(charts)} lists")

    # 3) resolve unknown places -> universe ids
    unknown = [p for p, c in sorted(place_ccu.items(), key=lambda kv: -kv[1])
               if p not in placemap and c >= RESOLVE_MIN_CCU][:RESOLVE_CAP]

    start_429 = RATE_LIMITED["count"]

    def resolve(pid):
        if RATE_LIMITED["count"] - start_429 > 10:   # Roblox says slow down: finish next run
            return pid, None
        d = get_json(UNIVERSE.format(pid), tries=2, timeout=15, backoff=3)
        return pid, (d or {}).get("universeId")

    for pid, uid in _pool_map(resolve, unknown, 4):
        if uid:
            placemap[pid] = uid
    print(f"  place lookups: {len(unknown)} tried, map size {len(placemap)}")

    # 4) live players: Rolimons gives every game in one request; games API (fresher) wins where we call it
    by_place = {}
    for p, c in place_ccu.items():
        u = placemap.get(p)
        if u:
            by_place[str(u)] = max(c, by_place.get(str(u), 0))
    chart_uids = {str(g["u"]) for rows in charts.values() for g in rows}
    cutoff = (t - dt.timedelta(days=3)).strftime("%Y-%m-%d %H:%M")
    known = set(by_place) | chart_uids | {u for u, m in meta.items() if m.get("ls", "") >= cutoff}

    # details (name, genre, visits, updated...) for: new games, chart games, top 600, and a rotating 1/6 of the rest
    top = {u for u, _ in sorted(by_place.items(), key=lambda kv: -kv[1])[:600]}
    slot = t.hour % 6
    detail = [u for u in known if u not in meta][:1500]
    detail += [u for u in known if u in meta and (u in chart_uids or u in top or int(u) % 6 == slot)]
    detail = sorted(set(detail), key=int)

    def fetch_games(batch):
        d = get_json(GAMES.format(",".join(batch)), tries=4, backoff=2)
        return (d or {}).get("data", [])

    ccu = {u: c for u, c in by_place.items() if u in meta or u in set(detail)}
    fresh = 0
    for rows in _pool_map(fetch_games, list(chunks(detail, 50)), 3):
        for g in rows:
            uid = str(g["id"])
            m = meta.get(uid) or {"fs": stamp, "names": [], "icons": [], "ups": []}
            playing = int(g.get("playing") or 0)
            ccu[uid] = playing
            fresh += 1
            name = g.get("name") or ""
            _push_hist(m.setdefault("names", []), name, stamp)
            up = g.get("updated") or ""
            ups = m.setdefault("ups", [])
            if up and (not ups or ups[-1] != up):
                ups.append(up)
                del ups[:-40]
            creator = g.get("creator") or {}
            m.update({
                "n": name, "p": g.get("rootPlaceId"), "cr": creator.get("name"),
                "crv": bool(creator.get("hasVerifiedBadge")), "ct": g.get("created"), "up": up,
                "g1": g.get("genre_l1") or "", "g2": g.get("genre_l2") or "",
                "v": g.get("visits") or 0, "f": g.get("favoritedCount") or 0,
                "mp": g.get("maxPlayers"), "price": g.get("price"),
                "desc": (g.get("description") or "")[:400],
            })
            meta[uid] = m
    ccu = {u: c for u, c in ccu.items() if u in meta}
    for u, c in ccu.items():
        meta[u]["ccu"] = c
        if c > 0:
            meta[u]["ls"] = stamp
    print(f"  players for {len(ccu)} games ({fresh} with fresh details), {sum(ccu.values()):,} players")

    # chart vote counts are free, use them
    for rows in charts.values():
        for g in rows:
            m = meta.get(str(g["u"]))
            if m and g.get("uv") is not None:
                m["uv"], m["dv"] = g["uv"], g["dv"]

    # 5) votes every 3 hours (or when missing)
    need_votes = [u for u in ccu if ccu[u] >= 10 and ("uv" not in meta[u] or int(u) % 6 == slot)][:2000]

    def fetch_votes(batch):
        d = get_json(VOTES.format(",".join(batch)), tries=3)
        return (d or {}).get("data", [])

    for rows in _pool_map(fetch_votes, list(chunks(need_votes, 50)), 3):
        for v in rows:
            m = meta.get(str(v["id"]))
            if m:
                m["uv"], m["dv"] = v.get("upVotes", 0), v.get("downVotes", 0)

    # 6) icons once a day (or when missing) -> also detects icon changes
    need_icons = [u for u in ccu if ccu[u] >= 10 and (not meta[u].get("icon") or (int(u) % 24 == t.hour))][:2000]

    def fetch_icons(batch):
        d = get_json(ICONS.format(",".join(batch)), tries=3)
        return (d or {}).get("data", [])

    for rows in _pool_map(fetch_icons, list(chunks(need_icons, 50)), 3):
        for ic in rows:
            m = meta.get(str(ic.get("targetId")))
            url = ic.get("imageUrl")
            if m and url:
                m["icon"] = url
                _push_hist(m.setdefault("icons", []), url, stamp)

    # 6b) wide thumbnails (used as niche tiles) once a day per game; also tracks thumbnail changes
    need_thumbs = sorted((u for u in ccu if ccu[u] >= 50 and (not meta[u].get("thumb") or int(u) % 24 == t.hour)),
                         key=lambda u: -ccu[u])[:1500]

    def fetch_thumbs(batch):
        d = get_json(THUMBS.format(",".join(batch)), tries=3)
        return (d or {}).get("data", [])

    for rows in _pool_map(fetch_thumbs, list(chunks(need_thumbs, 50)), 3):
        for th in rows:
            m = meta.get(str(th.get("universeId")))
            imgs = th.get("thumbnails") or []
            url = imgs[0].get("imageUrl") if imgs else None
            if m and url:
                m["thumb"] = url
                _push_hist(m.setdefault("thumbs", []), url, stamp)

    # 7) save snapshot + history
    hk, dk = hour_key(t), day_key(t)
    write_csv_gz(path("roblox", "hourly", f"{hk}.csv.gz"), ["u", "c"],
                 [[u, c] for u, c in ccu.items() if c > 0])
    save_json(path("roblox", "charts", f"{dk}.json"),
              {"names": chart_names, "lists": {k: [g["u"] for g in v] for k, v in charts.items()}})
    rebuild_daily(dk, meta)
    prune(path("roblox", "hourly"), ".csv.gz", hour_key(t - dt.timedelta(days=HOURLY_KEEP_DAYS)))
    prune(path("roblox", "charts"), ".json", day_key(t - dt.timedelta(days=CHART_KEEP_DAYS)))

    save_json(path("roblox", "meta.json"), meta)
    save_json(path("roblox", "placemap.json"), placemap)


def rebuild_daily(dk, meta):
    """Daily file = average + peak players per game from today's hourly snapshots."""
    folder = path("roblox", "hourly")
    total, peak, n = {}, {}, 0
    for f in list_files(folder, ".csv.gz"):
        if not f.startswith(dk):
            continue
        n += 1
        for r in read_csv_gz(f"{folder}/{f}"):
            c = int(r["c"])
            total[r["u"]] = total.get(r["u"], 0) + c
            peak[r["u"]] = max(peak.get(r["u"], 0), c)
    rows = [[u, round(total[u] / n), peak[u], (meta.get(u) or {}).get("v", 0)] for u in total]
    write_csv_gz(path("roblox", "daily", f"{dk}.csv.gz"), ["u", "avg", "peak", "visits"], rows)
