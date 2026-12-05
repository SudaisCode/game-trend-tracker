"""Niche logic: micro-niche tagging from titles, title-pattern detection, niche stats + opportunity score."""
import math
import re
import statistics

# Micro-niches: label -> regex on the cleaned, lower-case game title.
MICRO = {
    "Brainrot": r"brainrot|skibidi|italian|tralalero|sahur",
    "Steal a ___": r"^steal\b",
    "Garden / Farming": r"garden|\bgrow a\b|farm|plant|crop|harvest",
    "Fishing": r"\bfish|fisch|angler|\bnet a\b",
    "Pets": r"\bpets?\b|adopt",
    "Eggs / Hatching": r"\beggs?\b|hatch",
    "Animals / Zoo": r"animal|\bzoo\b|safari|wildlife",
    "Dinosaurs": r"\bdino|jurassic|raptor|t-?rex",
    "Sea / Sharks": r"shark|ocean|\bsea\b|underwater|deep sea|submarine|aquarium",
    "Disasters": r"tsunami|flood|disaster|tornado|volcano|\blava\b|meteor|earthquake|storm",
    "X Days / Nights": r"\b\d+\s+(days?|nights?)\b",
    "Horror": r"horror|scary|backrooms|haunt|ghost|monster|creature|nightmare|\bdoors\b|mimic|anomal|cursed",
    "Zombies": r"zombie|undead|infected",
    "Tycoon": r"tycoon",
    "Simulator": r"simulator|\bsim\b",
    "Idle / Incremental": r"\bidle\b|incremental|clicker|\bafk\b|tapping",
    "RNG / Luck": r"\brng\b|\bluck|\bspin\b|gacha|\broll\b|\baura",
    "Tower Defense": r"tower defen|\btd\b|defenders",
    "Obby / Parkour": r"\bobby|parkour|tower of|difficulty chart|\bjump",
    "Escape": r"escape|\brun from\b|\bflee\b",
    "Anime": r"anime|one piece|naruto|dragon ball|jujutsu|demon slayer|bleach|\bfruits?\b|\bhaki\b|\bsorcer",
    "Fighting / Battlegrounds": r"battleground|fighting|\bfight|brawl|boxing|punch|combat|\bduel|sword|blade|katana|\bslap",
    "Shooter": r"shooter|\bfps\b|\bguns?\b|sniper|rivals|arsenal|bullet|\bsnipe",
    "Military / War": r"military|\bwar\b|army|\btanks?\b|soldier|warfare",
    "Cars / Driving": r"\bcars?\b|racing|\brace\b|drift|driving|\bdrive\b|vehicle|truck|\bbus\b|dealership",
    "Bikes / Scooters": r"\bbikes?\b|motorcycle|scooter|motocross",
    "Planes / Flying": r"plane|airport|pilot|flight|\bfly\b|\bjet\b|helicopter",
    "Trains": r"\btrains?\b|railway|\bmetro\b|subway",
    "Boats / Pirates": r"\bboats?\b|\bships?\b|\bsail|pirate",
    "Soccer": r"soccer|football|\bgoal",
    "Basketball": r"basketball|hoops|\bdunk",
    "Other Sports": r"volleyball|tennis|baseball|\bgolf|hockey|bowling|\bsumo|dodgeball|wrestling",
    "Ragdoll / Physics": r"ragdoll|physics|\bfling|launch|cannon|\bfall\b",
    "Roleplay / City Life": r"\brp\b|roleplay|\bcity\b|\btown\b|\blife\b|brookhaven|berry ave",
    "School": r"school|\bclass\b|teacher|student",
    "Hospital": r"hospital|doctor|\bnurse",
    "Police / Crime": r"police|\bcops?\b|prison|\bjail|criminal|robbery|\bheist|\bbank\b|\brob\b",
    "Food / Restaurant": r"restaurant|\bcafe|kitchen|\bcook|pizza|burger|\bfood|bakery|\bchef|fries|shawarma|kiosk|sushi|smoothie",
    "Shop / Store": r"\bshop\b|\bstore\b|market|\bmall\b|\bsell\b",
    "Fashion / Dress Up": r"\bdress|fashion|outfit|\bmodel|makeup|beauty|\bstyle",
    "Hide and Seek": r"\bhide\b|\bseek\b",
    "Murder / Deduction": r"murder|mystery|killer|impost|\bsus\b|traitor",
    "Party / Minigames": r"minigame|mini games|\bparty\b|game show|\bquiz|trivia",
    "Building / Sandbox": r"\bbuild|sandbox|\bcraft|\blego|\bplots?\b",
    "Mining / Digging": r"\bmine\b|mining|\bdig\b|digging|\bdrill|\bores?\b|pickaxe",
    "Space / Aliens": r"\bspace\b|rocket|planet|galaxy|alien|\bufo|\bmoon\b|\bmars\b",
    "Fantasy / Magic": r"magic|wizard|dragon|\bspell|kingdom|knight",
    "Cats / Dogs": r"\bcats?\b|kitty|kitten|\bdogs?\b|puppy",
    "Throw / Catch loop": r"\bthrow|\bpull a\b|\bcatch|\blasso",
    "Get Tall / Strength": r"\btall\b|giant|strong|strength|muscle|lifting|\bgym\b",
    "Speed / Running": r"\bspeed|\brun\b|running|\bfast",
    "Music / Dance": r"music|rhythm|\bdance|piano|concert|guitar|\bsing",
    "Hangout / Social": r"hangout|\bvibe|\bchill|\bchat\b|camping|campfire",
    "Trading": r"\btrad(e|ing)\b",
}
_MICRO_RE = {k: re.compile(v) for k, v in MICRO.items()}

_NOISE = {"update", "upd", "new", "event", "release", "released", "beta", "alpha", "x2", "2x", "x3", "3x",
          "christmas", "xmas", "winter", "halloween", "summer", "easter", "free", "admin", "day", "week",
          "part", "season", "the", "official", "classic", "v2", "remastered", "revamp", "hotfix", "fix"}
_GENERIC_END = {"x", "game", "games", "test", "testing", "experience", "place", "remake", "edition", "online",
                "demo", "hub", "lobby", "v1", "v3", "2", "3", "4", "ii", "iii"}
_STOP = {"a", "an", "the", "your", "my", "of", "in", "to", "and", "for", "with", "or", "on", "at", "be"}


def clean_title(name):
    s = re.sub(r"\[[^\]]*\]|\([^)]*\)|\{[^}]*\}|【[^】]*】", " ", name or "")
    s = s.lower().replace("&", " and ")
    s = re.sub(r"[^a-z0-9' ]+", " ", s)
    words = [w for w in s.split() if w not in _NOISE]
    return " ".join(words)


def micro_tags(name):
    c = clean_title(name)
    return [k for k, rx in _MICRO_RE.items() if rx.search(c)]


def title_pattern_keys(name):
    """Leading pattern ('steal a ___') and trailing pattern ('___ for animals')."""
    w = clean_title(name).replace(" an ", " a ").split()
    keys = []
    if len(w) >= 3:
        if w[1] in _STOP:
            keys.append(f"{w[0]} {w[1]} ___")
        elif w[0] not in _STOP:
            keys.append(f"{w[0]} {w[1]} ___")
        if w[-2] in ("for", "of", "vs"):
            keys.append(f"___ {w[-2]} {w[-1]}")
        elif w[-1] not in _STOP and w[-1] not in _GENERIC_END and w[-2] not in _STOP and not w[-1].isdigit():
            keys.append(f"___ {w[-1]}")
    return keys


def detect_patterns(games, min_games=3, min_ccu=500):
    """games: list of dicts with n, ccu, age. Returns {pattern: [uids]} for shared title formulas."""
    groups = {}
    for g in games:
        if g["ccu"] < 20:
            continue
        for k in title_pattern_keys(g["n"]):
            groups.setdefault(k, []).append(g)
    out = {}
    for k, gs in groups.items():
        # need several different studios' games, not one game's copies of itself
        if len(gs) >= min_games and sum(x["ccu"] for x in gs) >= min_ccu and len({x["cr"] for x in gs}) >= 2:
            pretty = k.replace("___", "…")
            out[pretty[0].upper() + pretty[1:]] = [x["u"] for x in gs]
    return out


def niche_stats(games, new_days=90):
    """games: dicts with ccu, ccu_d1 (24h ago, may be None), avg_d7 (7 days ago, may be None), avg_today, age."""
    alive = [g for g in games if g["ccu"] >= 10]
    total = sum(g["ccu"] for g in games)
    if not alive or total <= 0:
        return None
    ranked = sorted(games, key=lambda g: -g["ccu"])
    top = ranked[0]["ccu"]
    new_ccu = sum(g["ccu"] for g in games if g["age"] is not None and g["age"] <= new_days)
    med = statistics.median(g["ccu"] for g in alive)

    def growth(cur_key, old_key):
        pairs = [(g[cur_key], g[old_key]) for g in games if g.get(old_key) is not None]
        if len(pairs) < max(2, len(games) * 0.4):
            return None
        cur, old = sum(p[0] for p in pairs), sum(p[1] for p in pairs)
        return None if old <= 0 else round((cur - old) / old, 4)

    g1 = growth("ccu", "ccu_d1")
    g7 = growth("avg_today", "avg_d7")
    s = {
        "ccu": total, "games": len(alive), "median": round(med), "top": round(top / total, 4),
        "top10": round(sum(g["ccu"] for g in ranked[:10]) / total, 4), "new": round(new_ccu / total, 4),
        "g1": g1, "g7": g7, "leaders": [g["u"] for g in ranked[:5]],
        "newGames": sum(1 for g in alive if g["age"] is not None and g["age"] <= 30),
    }
    s["score"], s["parts"] = opportunity(s)
    return s


def _clamp(x, lo=0.0, hi=1.0):
    return max(lo, min(hi, x))


def opportunity(s):
    """0-100. Big + spread out + new games winning + typical game does OK + growing."""
    if s["games"] < 3 or s["ccu"] < 200:
        return None, None
    parts = {
        "size": _clamp((math.log10(s["ccu"]) - 2) / 4),
        "open": _clamp(1 - s["top"]),
        "fresh": _clamp(s["new"]),
        "depth": _clamp((math.log10(s["median"] + 1) - 1) / 3),
    }
    weights = {"size": .2, "open": .25, "fresh": .25, "depth": .15}
    g = s["g7"] if s["g7"] is not None else s["g1"]
    if g is not None:
        parts["growth"] = _clamp((g + 0.3) / 1.3)
        weights["growth"] = .15 if s["g7"] is not None else .08
    score = sum(parts[k] * weights[k] for k in weights) / sum(weights.values())
    return round(score * 100), {k: round(v, 2) for k, v in parts.items()}
