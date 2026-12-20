#!/usr/bin/env python3
"""Generate SelahScroll's daily Global Random Verse of the Day (votd.json).

- Pure Python 3 standard library (no pip installs needed).
- Uses America/Jamaica fixed UTC-5 (no Daylight Saving Time).
- Randomizes book, chapter, and verse across all 66 canonical books.
- Permanently tracks used verse keys in votd-history.json so nothing repeats
  until every available verse reference has been exhausted.
- Idempotent: if votd.json already has today's Jamaica dateKey (and --force is
  not passed), exits cleanly without changing anything.
"""

from __future__ import annotations

import datetime as dt
import json
import os
import random
import sys
import urllib.parse
import urllib.request
from pathlib import Path

TRANSLATION = os.environ.get("VOTD_TRANSLATION", "kjv").strip().lower() or "kjv"
ROOT = Path(__file__).resolve().parent.parent
VOTD_PATH = ROOT / "votd.json"
HISTORY_PATH = ROOT / "votd-history.json"
JM_TZ = dt.timezone(dt.timedelta(hours=-5), name="America/Jamaica")

# Exact canonical list matching BIBLE_BOOKS in SelahScroll index.html
BOOKS = [
    (1, "GEN", "Genesis", 50),
    (2, "EXO", "Exodus", 40),
    (3, "LEV", "Leviticus", 27),
    (4, "NUM", "Numbers", 36),
    (5, "DEU", "Deuteronomy", 34),
    (6, "JOS", "Joshua", 24),
    (7, "JDG", "Judges", 21),
    (8, "RUT", "Ruth", 4),
    (9, "1SA", "1 Samuel", 31),
    (10, "2SA", "2 Samuel", 24),
    (11, "1KI", "1 Kings", 22),
    (12, "2KI", "2 Kings", 25),
    (13, "1CH", "1 Chronicles", 29),
    (14, "2CH", "2 Chronicles", 36),
    (15, "EZR", "Ezra", 10),
    (16, "NEH", "Nehemiah", 13),
    (17, "EST", "Esther", 10),
    (18, "JOB", "Job", 42),
    (19, "PSA", "Psalms", 150),
    (20, "PRO", "Proverbs", 31),
    (21, "ECC", "Ecclesiastes", 12),
    (22, "SNG", "Song of Solomon", 8),
    (23, "ISA", "Isaiah", 66),
    (24, "JER", "Jeremiah", 52),
    (25, "LAM", "Lamentations", 5),
    (26, "EZK", "Ezekiel", 48),
    (27, "DAN", "Daniel", 12),
    (28, "HOS", "Hosea", 14),
    (29, "JOL", "Joel", 3),
    (30, "AMO", "Amos", 9),
    (31, "OBA", "Obadiah", 1),
    (32, "JON", "Jonah", 4),
    (33, "MIC", "Micah", 7),
    (34, "NAM", "Nahum", 3),
    (35, "HAB", "Habakkuk", 3),
    (36, "ZEP", "Zephaniah", 3),
    (37, "HAG", "Haggai", 2),
    (38, "ZEC", "Zechariah", 14),
    (39, "MAL", "Malachi", 4),
    (40, "MAT", "Matthew", 28),
    (41, "MRK", "Mark", 16),
    (42, "LUK", "Luke", 24),
    (43, "JHN", "John", 21),
    (44, "ACT", "Acts", 28),
    (45, "ROM", "Romans", 16),
    (46, "1CO", "1 Corinthians", 16),
    (47, "2CO", "2 Corinthians", 13),
    (48, "GAL", "Galatians", 6),
    (49, "EPH", "Ephesians", 6),
    (50, "PHP", "Philippians", 4),
    (51, "COL", "Colossians", 4),
    (52, "1TH", "1 Thessalonians", 5),
    (53, "2TH", "2 Thessalonians", 3),
    (54, "1TI", "1 Timothy", 6),
    (55, "2TI", "2 Timothy", 4),
    (56, "TIT", "Titus", 3),
    (57, "PHM", "Philemon", 1),
    (58, "HEB", "Hebrews", 13),
    (59, "JAS", "James", 5),
    (60, "1PE", "1 Peter", 5),
    (61, "2PE", "2 Peter", 3),
    (62, "1JN", "1 John", 5),
    (63, "2JN", "2 John", 1),
    (64, "3JN", "3 John", 1),
    (65, "JUD", "Jude", 1),
    (66, "REV", "Revelation", 22)
]

MAX_ATTEMPTS = 80


def jamaica_date_key(now_utc: dt.datetime | None = None) -> str:
    now = now_utc or dt.datetime.now(dt.timezone.utc)
    return now.astimezone(JM_TZ).strftime("%Y-%m-%d")


def load_json(path: Path, default):
    if not path.exists():
        return default
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return default


def atomic_write_json(path: Path, payload) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    tmp.replace(path)


def fetch_chapter(book_code: str, chapter: int) -> list[dict]:
    url = (
        f"https://bible-api.com/data/"
        f"{urllib.parse.quote(TRANSLATION)}/"
        f"{urllib.parse.quote(book_code)}/{chapter}"
    )
    req = urllib.request.Request(
        url,
        headers={"User-Agent": "SelahScroll-Daily-VOTD/1.0"},
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        if resp.status != 200:
            raise RuntimeError(f"HTTP {resp.status} for {url}")
        data = json.loads(resp.read().decode("utf-8"))
    verses = data.get("verses")
    if not isinstance(verses, list) or not verses:
        raise RuntimeError(f"Empty verse list for {book_code} {chapter}")
    return verses


def clean_text(raw: str) -> str:
    return " ".join(str(raw or "").split()).strip()


def is_valid_verse_text(text: str) -> bool:
    return bool(text and len(text) >= 4)


def pick_random_verse(used_set: set[str]) -> dict:
    rng = random.SystemRandom()
    all_chapters = [
        (book_id, code, name, ch)
        for (book_id, code, name, total_ch) in BOOKS
        for ch in range(1, total_ch + 1)
    ]

    for attempt in range(MAX_ATTEMPTS):
        book_id, code, name, ch = rng.choice(all_chapters)
        try:
            verses = fetch_chapter(code, ch)
        except Exception as exc:
            print(f"[attempt {attempt + 1}] Skipping {code} {ch}: {exc}", file=sys.stderr)
            continue

        candidates = []
        for v in verses:
            v_num = v.get("verse")
            if not isinstance(v_num, int) or v_num < 1:
                continue
            v_text = clean_text(v.get("text", ""))
            if not is_valid_verse_text(v_text):
                continue
            ref_key = f"{book_id}:{ch}:{v_num}"
            if ref_key not in used_set:
                candidates.append((v_num, v_text, ref_key))

        if candidates:
            v_num, v_text, ref_key = rng.choice(candidates)
            return {
                "bookId": book_id,
                "bookCode": code,
                "bookName": name,
                "chapter": ch,
                "verse": v_num,
                "reference": f"{name} {ch}:{v_num}",
                "text": v_text,
                "translation": TRANSLATION,
                "refKey": ref_key,
                "prayer": (
                    f"Lord, anchor my heart in {name} {ch}:{v_num} today. "
                    f"Help me receive Your Word and walk in faith, wisdom, and peace. Amen."
                ),
            }

    raise RuntimeError(
        f"Could not find an unused valid verse after {MAX_ATTEMPTS} chapter attempts."
    )


def main() -> int:
    force = "--force" in sys.argv
    today_key = jamaica_date_key()

    existing = load_json(VOTD_PATH, {})
    if (
        not force
        and isinstance(existing, dict)
        and existing.get("dateKey") == today_key
        and is_valid_verse_text(existing.get("text", ""))
    ):
        print(f"votd.json already published for {today_key}: {existing.get('reference')}")
        return 0

    history = load_json(HISTORY_PATH, {"version": 1, "cycle": 1, "used": []})
    if not isinstance(history, dict):
        history = {"version": 1, "cycle": 1, "used": []}
    used_list = [str(k) for k in history.get("used", []) if isinstance(k, str)]
    used_set = set(used_list)

    if len(used_set) >= 31100:
        print("All canonical verses exhausted — starting new no-repeat cycle.")
        used_list = []
        used_set = set()
        history["cycle"] = int(history.get("cycle", 1)) + 1

    picked = pick_random_verse(used_set)
    ref_key = picked.pop("refKey")
    used_list.append(ref_key)

    votd_doc = {
        "dateKey": today_key,
        "timezone": "America/Jamaica",
        "publishedAt": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        **picked,
    }

    history_doc = {
        "version": 1,
        "cycle": int(history.get("cycle", 1)),
        "totalUsed": len(used_list),
        "lastDateKey": today_key,
        "lastReference": votd_doc["reference"],
        "used": used_list,
    }

    atomic_write_json(VOTD_PATH, votd_doc)
    atomic_write_json(HISTORY_PATH, history_doc)
    print(f"Published {today_key}: {votd_doc['reference']} ({votd_doc['translation'].upper()})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
