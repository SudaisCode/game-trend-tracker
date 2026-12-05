"""Shared helpers: HTTP with retries, file I/O, time keys. Standard library only."""
import csv
import datetime as dt
import gzip
import io
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request

UA = "game-trend-tracker/1.0 (personal research tool)"
DATA = os.environ.get("TRACKER_DATA", "datastore")
SITE = os.environ.get("TRACKER_SITE", "_site")
RATE_LIMITED = {"count": 0}   # how many HTTP 429s we hit this run


def now():
    return dt.datetime.now(dt.timezone.utc)


def hour_key(t):
    return t.strftime("%Y-%m-%dT%H")


def day_key(t):
    return t.strftime("%Y-%m-%d")


def parse_iso(s):
    if not s:
        return None
    try:
        s = s.replace("Z", "+00:00")
        if "." in s:
            head, tail = s.split(".", 1)
            frac = "".join(ch for ch in tail if ch.isdigit())[:6]
            rest = tail[len("".join(ch for ch in tail if ch.isdigit())):]
            s = f"{head}.{frac.ljust(6, '0')}{rest}"
        d = dt.datetime.fromisoformat(s)
        return d if d.tzinfo else d.replace(tzinfo=dt.timezone.utc)
    except Exception:
        return None


def _request(url, timeout):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json,text/html"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode("utf-8", errors="replace")


def get_text(url, tries=4, timeout=30, backoff=1.5):
    last = None
    for attempt in range(tries):
        try:
            return _request(url, timeout)
        except urllib.error.HTTPError as e:
            last = e
            if e.code in (400, 403, 404):
                return None
            if e.code == 429:
                RATE_LIMITED["count"] += 1
                time.sleep(4 * (attempt + 1))
            time.sleep(backoff * (2 ** attempt))
        except Exception as e:  # timeouts, resets
            last = e
            time.sleep(backoff * (attempt + 1))
    print(f"  ! failed {url[:110]} -> {last}")
    return None


def get_json(url, **kw):
    text = get_text(url, **kw)
    if text is None:
        return None
    try:
        return json.loads(text)
    except Exception:
        return None


def path(*parts):
    return os.path.join(DATA, *parts)


def ensure_dir(p):
    os.makedirs(p, exist_ok=True)


def load_json(p, default):
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


def save_json(p, obj, pretty=False):
    ensure_dir(os.path.dirname(p) or ".")
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        if pretty:
            json.dump(obj, f, ensure_ascii=False, indent=1)
        else:
            json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, p)


def write_csv_gz(p, header, rows):
    ensure_dir(os.path.dirname(p))
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(header)
    w.writerows(rows)
    with gzip.open(p, "wt", encoding="utf-8") as f:
        f.write(buf.getvalue())


def read_csv_gz(p):
    try:
        with gzip.open(p, "rt", encoding="utf-8") as f:
            return list(csv.DictReader(f))
    except Exception:
        return []


def list_files(folder, suffix):
    try:
        return sorted(f for f in os.listdir(folder) if f.endswith(suffix))
    except FileNotFoundError:
        return []


def prune(folder, suffix, keep_after_key):
    """Delete files whose name (minus suffix) sorts before keep_after_key."""
    for f in list_files(folder, suffix):
        if f[: -len(suffix)] < keep_after_key:
            os.remove(os.path.join(folder, f))


def chunks(seq, n):
    seq = list(seq)
    for i in range(0, len(seq), n):
        yield seq[i:i + n]


def q(s):
    return urllib.parse.quote(str(s))
