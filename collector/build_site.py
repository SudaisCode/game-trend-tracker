"""Turns the raw history in the datastore into small JSON files for the dashboard in _site/."""
import datetime as dt
import math
import os
import shutil

from common import (SITE, ensure_dir, list_files, load_json, now, parse_iso, path, read_csv_gz,
                    save_json)
from niches import detect_patterns, micro_tags, niche_stats

HERE = os.path.dirname(os.path.abspath(__file__))
STATIC = os.path.join(HERE, "..", "site")
MIN_LIST_CCU = 10        # games shown in tables
DETAIL_MIN_CCU = 20      # games that get their own detail file
SPARK_DAYS = 14


def load_hourly(folder, idcol):
    snaps = {}
    for f in list_files(folder, ".csv.gz"):
        snaps[f[:-7]] = {r[idcol]: int(r["c"]) for r in read_csv_gz(os.path.join(folder, f))}
    return snaps


def load_daily(folder, idcol, valcols):
    days = {}
    for f in list_files(folder, ".csv.gz")[-200:]:
        days[f[:-7]] = {r[idcol]: tuple(int(float(r[c] or 0)) for c in valcols)
                        for r in read_csv_gz(os.path.join(folder, f))}
    return days


def nearest_snapshot(snaps, target, tolerance_h=3):
    best = None
    for k in snaps:
        kt = dt.datetime.strptime(k, "%Y-%m-%dT%H").replace(tzinfo=dt.timezone.utc)
        diff = abs((kt - target).total_seconds()) / 3600
        if diff <= tolerance_h and (best is None or diff < best[0]):
            best = (diff, k)
    return snaps[best[1]] if best else None


def days_back(dk, n):
    d = dt.date.fromisoformat(dk)
    return [(d - dt.timedelta(days=i)).isoformat() for i in range(n - 1, -1, -1)]


def ratio(a, b):
    return None if a is None or b is None or b <= 0 else round((a - b) / b, 4)


# ----------------------------------------------------------------------------- Roblox

def build_roblox(out):
    meta = load_json(path("roblox", "meta.json"), {})
    hourly = load_hourly(path("roblox", "hourly"), "u")
    daily = load_daily(path("roblox", "daily"), "u", ("avg", "peak", "visits"))
    if not hourly:
        return None
    hours = sorted(hourly)
    latest = hours[-1]
    lt = dt.datetime.strptime(latest, "%Y-%m-%dT%H").replace(tzinfo=dt.timezone.utc)
    cur = hourly[latest]
    snap_d1 = nearest_snapshot(hourly, lt - dt.timedelta(hours=24))
    d1_stamp = (lt - dt.timedelta(hours=24)).strftime("%Y-%m-%d %H:%M")
    today = latest[:10]
    spark_days = days_back(today, SPARK_DAYS)
    d7 = spark_days[-8]
    yday, yday2 = spark_days[-2], spark_days[-3]
    chart_today = load_json(path("roblox", "charts", f"{today}.json"), {"names": {}, "lists": {}})
    chart_prev = load_json(path("roblox", "charts", f"{yday}.json"), {"names": {}, "lists": {}})
    earning = {str(u): i + 1 for i, u in enumerate(chart_today["lists"].get("top-earning", []))}
    in_chart = {}
    for sid, lst in chart_today["lists"].items():
        for u in lst:
            in_chart.setdefault(str(u), []).append(sid)

    all_games, table = [], []
    for uid, m in meta.items():
        c = cur.get(uid, 0)
        created = parse_iso(m.get("ct"))
        age = (lt - created).days if created else None
        first_seen = m.get("fs", "")
        c1 = (snap_d1.get(uid, 0) if snap_d1 is not None and first_seen <= d1_stamp else None)
        a_today = (daily.get(today, {}).get(uid) or (0,))[0]
        a7 = ((daily[d7].get(uid) or (0,))[0] if d7 in daily and first_seen[:10] <= d7 else None)
        g = {"u": uid, "n": m.get("n", ""), "cr": m.get("cr") or "", "ccu": c, "ccu_d1": c1,
             "avg_today": a_today, "avg_d7": a7, "age": age}
        if c > 0:
            all_games.append(g)
        if c < MIN_LIST_CCU and uid not in in_chart:
            continue
        v, f = m.get("v") or 0, m.get("f") or 0
        uv, dv = m.get("uv"), m.get("dv")
        votes = (uv or 0) + (dv or 0)
        vpd = None
        if yday in daily and yday2 in daily and uid in daily[yday] and uid in daily[yday2]:
            vpd = daily[yday][uid][2] - daily[yday2][uid][2]
        elif age:
            vpd = round(v / max(age, 1))
        up = parse_iso(m.get("up"))
        table.append({
            "u": uid, "n": m.get("n", ""), "p": m.get("p"), "i": m.get("icon"), "th": m.get("thumb"), "cr": m.get("cr") or "",
            "crv": m.get("crv", False), "g1": m.get("g1") or "Unclassified", "g2": m.get("g2") or "Other",
            "t": micro_tags(m.get("n", "")), "c": c, "c1": c1, "a": a_today, "a7": a7, "age": age,
            "v": v, "vpd": vpd, "lr": round(uv / votes, 3) if votes else None, "votes": votes,
            "fpk": round(f / v * 1000, 2) if v else None, "er": earning.get(uid),
            "ch": in_chart.get(uid, []), "upd": (lt - up).days if up else None,
            "sp": [(daily[d].get(uid) or (0,))[0] if d in daily else None for d in spark_days],
        })
    table.sort(key=lambda g: -g["c"])
    by_id = {g["u"]: g for g in table}

    # --- niches: genre -> subgenre, micro-niches, title patterns
    full = []
    for g in all_games:
        m = meta[g["u"]]
        g.update({"g1": m.get("g1") or "Unclassified", "g2": m.get("g2") or "Other", "t": micro_tags(m.get("n", ""))})
        full.append(g)
    genres = []
    for g1 in sorted({g["g1"] for g in full}):
        members = [g for g in full if g["g1"] == g1]
        st = niche_stats(members)
        if not st:
            continue
        subs = []
        for g2 in sorted({g["g2"] for g in members}):
            s2 = niche_stats([g for g in members if g["g2"] == g2])
            if s2:
                subs.append({"name": g2, **s2})
        genres.append({"name": g1, **st, "subs": sorted(subs, key=lambda s: -s["ccu"])})
    genres.sort(key=lambda s: -s["ccu"])
    micro = []
    for tag in sorted({t for g in full for t in g["t"]}):
        st = niche_stats([g for g in full if tag in g["t"]])
        if st:
            micro.append({"name": tag, **st})
    micro.sort(key=lambda s: -s["ccu"])
    pats = []
    for name, uids in detect_patterns(full).items():
        idx = set(uids)
        st = niche_stats([g for g in full if g["u"] in idx])
        if st:
            pats.append({"name": name, **st, "uids": [u for u in uids if u in by_id],
                         "emerging": st["new"] >= 0.6})
    pats.sort(key=lambda s: -s["ccu"])
    save_json(f"{out}/roblox_niches.json", {"genres": genres, "micro": micro, "patterns": pats})

    # --- rising lists
    def growth_pct(g):
        return (g["c"] - g["c1"]) / max(g["c1"], 1)

    new_hits = [g["u"] for g in table if g["age"] is not None and g["age"] <= 90][:150]
    breakouts = sorted(
        [g for g in table if (g["c1"] is not None and g["c"] >= 300 and growth_pct(g) >= 1.0)
         or (g["a7"] is not None and g["a"] >= 300 and g["a"] >= 2 * max(g["a7"], 1))],
        key=lambda g: -growth_pct(g) if g["c1"] is not None else -(g["a"] / max(g["a7"] or 1, 1)))
    gainers = sorted([g for g in table if g["c1"] is not None and g["c"] - g["c1"] > 0],
                     key=lambda g: -(g["c"] - g["c1"]))[:100]
    losers = sorted([g for g in table if g["c1"] is not None and g["c1"] >= 500 and g["c"] < g["c1"]],
                    key=lambda g: (g["c"] - g["c1"]))[:60]
    sleepers = sorted(
        [g for g in table if 50 <= g["c"] <= 3000 and g["votes"] >= 150 and (g["lr"] or 0) >= 0.88
         and g["fpk"] and (g["age"] or 9999) <= 400],
        key=lambda g: -(g["lr"] * math.log10(g["fpk"] * 10 + 1) * math.log10(g["c"] + 10)))[:80]
    rising = {"newhits": new_hits, "breakouts": [g["u"] for g in breakouts[:100]],
              "gainers": [g["u"] for g in gainers], "losers": [g["u"] for g in losers],
              "sleepers": [g["u"] for g in sleepers],
              "upcoming": [str(u) for u in chart_today["lists"].get("up-and-coming", [])]}

    # --- charts with movement vs yesterday
    charts = {"names": chart_today["names"], "lists": {}}
    for sid, lst in chart_today["lists"].items():
        prev = {str(u): i + 1 for i, u in enumerate(chart_prev["lists"].get(sid, []))}
        charts["lists"][sid] = [{"u": str(u), "r": i + 1, "pr": prev.get(str(u)) if prev else None}
                                for i, u in enumerate(lst)]

    save_json(f"{out}/roblox_games.json", table)
    save_json(f"{out}/roblox_rising.json", rising)
    save_json(f"{out}/roblox_charts.json", charts)

    # --- search index (every game ever seen, for the idea checker / clone counter)
    save_json(f"{out}/roblox_search.json", [
        [u, m.get("n", ""), (m.get("desc") or "")[:160], cur.get(u, 0), (m.get("ct") or "")[:10],
         m.get("g1") or "", m.get("g2") or "", m.get("cr") or "", m.get("p"), m.get("v") or 0]
        for u, m in meta.items() if m.get("n")])

    # --- per-game detail files
    detail_dir = f"{out}/g"
    ensure_dir(detail_dir)
    want = {g["u"] for g in table if g["c"] >= DETAIL_MIN_CCU or g["ch"]}
    week_hours = hours[-24 * 7:]
    series = {u: [0] * len(week_hours) for u in want}
    for i, hk in enumerate(week_hours):
        for u, c in hourly[hk].items():
            if u in series:
                series[u][i] = c
    chart_days = sorted(f[:-5] for f in list_files(path("roblox", "charts"), ".json"))[-60:]
    chart_hist = {}
    for dk in chart_days:
        lists = load_json(path("roblox", "charts", f"{dk}.json"), {}).get("lists", {})
        for sid, lst in lists.items():
            for i, u in enumerate(lst):
                u = str(u)
                if u in want:
                    chart_hist.setdefault(u, {}).setdefault(sid, []).append([dk, i + 1])
    day_keys = sorted(daily)
    for u in want:
        m = meta[u]
        save_json(f"{detail_dir}/{u}.json", {
            "h": [[hk, c] for hk, c in zip(week_hours, series[u])],
            "d": [[dk, *daily[dk][u]] for dk in day_keys if u in daily[dk]],
            "names": m.get("names", []), "icons": m.get("icons", []), "thumbs": m.get("thumbs", []), "ups": m.get("ups", [])[-40:],
            "charts": chart_hist.get(u, {}), "desc": m.get("desc", ""),
            "created": m.get("ct"), "fs": m.get("fs"),
        })

    total_now = sum(cur.values())
    total_d1 = sum(snap_d1.values()) if snap_d1 else None
    return {"latest": latest, "hours": len(hours), "firstHour": hours[0], "days": len(daily),
            "players": total_now, "players_d1": total_d1, "tracked": len(cur),
            "games1k": sum(1 for c in cur.values() if c >= 1000), "chartNames": chart_today["names"]}


# ----------------------------------------------------------------------------- Steam

def build_steam(out):
    apps = load_json(path("steam", "apps.json"), {})
    hourly = load_hourly(path("steam", "hourly"), "a")
    daily = load_daily(path("steam", "daily"), "a", ("avg", "peak", "reviews"))
    if not hourly:
        return None
    hours = sorted(hourly)
    latest = hours[-1]
    lt = dt.datetime.strptime(latest, "%Y-%m-%dT%H").replace(tzinfo=dt.timezone.utc)
    cur = hourly[latest]
    snap_d1 = nearest_snapshot(hourly, lt - dt.timedelta(hours=24))
    d1_stamp = (lt - dt.timedelta(hours=24)).strftime("%Y-%m-%d %H:%M")
    today = latest[:10]
    spark_days = days_back(today, SPARK_DAYS)
    d7 = spark_days[-8]
    lists = load_json(path("steam", "lists", f"{today}.json"), {})

    rows, niche_rows = {}, []
    on_lists = {str(r["a"]) for r in lists.get("mostplayed", [])}
    for k in ("topsellers", "popularnew", "newreleases"):
        on_lists |= {str(a) for a in lists.get(k, [])}
    for a, m in apps.items():
        if a not in cur and a not in on_lists:
            continue
        c = cur.get(a)
        rel = m.get("relIso") or ""
        age = (lt.date() - dt.date.fromisoformat(rel)).days if rel else None
        fs = m.get("fs", "")
        c1 = snap_d1.get(a) if snap_d1 is not None and fs <= d1_stamp else None
        a_today = (daily.get(today, {}).get(a) or (0,))[0]
        a7 = (daily[d7].get(a) or (None,))[0] if d7 in daily and fs[:10] <= d7 else None
        pos, neg = m.get("pos") or 0, m.get("neg") or 0
        rows[a] = {"a": a, "n": m.get("n", ""), "img": m.get("img"), "c": c, "c1": c1, "av": a_today,
                   "a7": a7, "age": age, "rel": m.get("rel", ""), "tags": m.get("tags", []),
                   "genres": m.get("genres", []), "free": m.get("free"), "price": m.get("price"),
                   "rev": pos + neg, "pr": round(pos / (pos + neg), 3) if pos + neg else None,
                   "own": m.get("own", ""),
                   "sp": [(daily[d].get(a) or (0,))[0] if d in daily else None for d in spark_days]}
        if c is None:
            continue
        niche_rows.append({"u": a, "n": m.get("n", ""), "cr": "", "ccu": c, "ccu_d1": c1, "avg_today": a_today,
                           "avg_d7": a7, "age": age, "tags": m.get("tags", []), "genres": m.get("genres", [])})

    def niche_list(key):
        out_l = []
        for name in sorted({x for r in niche_rows for x in r[key]}):
            st = niche_stats([r for r in niche_rows if name in r[key]], new_days=180)
            if st:
                out_l.append({"name": name, **st})
        return sorted(out_l, key=lambda s: -s["ccu"])

    rising = sorted([r for r in rows.values() if r["c1"] is not None and (r["c"] or 0) >= 500 and r["c"] > r["c1"]],
                    key=lambda r: -(r["c"] - r["c1"]) / max(r["c1"], 1))[:80]
    newrising = sorted([r for r in rows.values() if r["age"] is not None and 0 <= r["age"] <= 120],
                       key=lambda r: -(r["c"] or 0))[:80]
    save_json(f"{out}/steam.json", {
        "apps": rows,
        "lists": {"mostplayed": lists.get("mostplayed", []), "topsellers": lists.get("topsellers", []),
                  "popularnew": lists.get("popularnew", []), "newreleases": lists.get("newreleases", []),
                  "rising": [r["a"] for r in rising], "newrising": [r["a"] for r in newrising]},
        "tags": niche_list("tags"), "genres": niche_list("genres"),
    })
    return {"latest": latest, "hours": len(hours), "players": sum(cur.values()), "tracked": len(cur)}


def main():
    out = SITE
    if os.path.exists(out):
        shutil.rmtree(out)
    shutil.copytree(STATIC, out)
    data_out = f"{out}/data"
    ensure_dir(data_out)
    info = {"built": now().strftime("%Y-%m-%dT%H:%M:%SZ")}
    info["roblox"] = build_roblox(data_out)
    info["steam"] = build_steam(data_out)
    save_json(f"{data_out}/info.json", info, pretty=True)
    print("  site built:", {k: (v.get("latest") if isinstance(v, dict) else v) for k, v in info.items()})


if __name__ == "__main__":
    main()
