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
import re
import sys
import time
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


def load_json(path: Path, default, strict: bool = False):
    if not path.exists():
        return default
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception as exc:
        if strict:
            raise RuntimeError(f"Refusing to overwrite corrupted JSON: {path} ({exc})") from exc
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


OPENINGS = [
    "Father,",
    "Heavenly Father,",
    "Lord God,",
    "Gracious Lord,",
    "Lord,",
    "Merciful Father,",
]

THEME_PRAYERS = [
    (
        r"\b(fear|afraid|anxious|anxiety|trouble|troubled|storm|terror|dismayed|tremble)\b",
        [
            "calm every anxious thought in me today and remind me that Your presence is stronger than what I face.",
            "quiet my heart where worry tries to take hold, and steady me with Your nearness.",
            "replace fear with quiet courage, trusting that nothing I walk through today is beyond Your care.",
        ],
    ),
    (
        r"\b(peace|rest|still|comfort|refuge|shelter|shadow|sleep|safe|safety)\b",
        [
            "let Your peace settle over my mind and home today, even when life feels loud and hurried.",
            "be my quiet refuge today; slow my spirit down so I can rest in Your faithfulness.",
            "guard my heart with a steadiness that circumstances cannot shake.",
        ],
    ),
    (
        r"\b(love|beloved|mercy|merciful|grace|gracious|compassion|kindness|forgive|forgiven|forgiveness)\b",
        [
            "soften my heart to receive Your mercy fully and extend that same grace to the people around me.",
            "shape the way I speak and listen today so others see Your patience and kindness through me.",
            "remind me that I do not have to earn Your love, and help me share it freely.",
        ],
    ),
    (
        r"\b(strength|strong|courage|weary|tired|weak|power|might|endure|stand|armor|armour)\b",
        [
            "give me fresh strength where I feel stretched thin, and help me lean on Your power instead of my own.",
            "carry me through the demanding moments of today with steady endurance and courage.",
            "sustain my spirit today and remind me that Your grace meets me right in my weakness.",
        ],
    ),
    (
        r"\b(wisdom|wise|understand|understanding|knowledge|guide|guidance|path|paths|light|lamp|truth|teach|counsel)\b",
        [
            "sharpen my discernment today so I can recognize what is true and take the next right step.",
            "shine Your light onto the decisions in front of me, and keep me open to Your correction.",
            "give me a teachable spirit and clear judgment in every conversation I have today.",
        ],
    ),
    (
        r"\b(praise|rejoice|joy|glad|sing|song|thanks|thank|thanksgiving|bless|hallelujah|glory)\b",
        [
            "keep my heart attentive to Your goodness today so gratitude comes naturally, even in ordinary moments.",
            "turn my focus away from complaining and toward quiet praise for all You have done.",
            "fill me with a steady joy that is rooted in who You are rather than how easy the day feels.",
        ],
    ),
    (
        r"\b(pray|prayer|seek|ask|cry|call|heard|hear|answer|knock|supplication)\b",
        [
            "draw me into honest prayer today, trusting that You hear me even when my words feel small.",
            "help me bring my burdens to You first instead of carrying them alone.",
            "teach me to seek You with patience and expectance throughout this day.",
        ],
    ),
    (
        r"\b(sin|sins|iniquity|transgression|cleanse|pure|wash|repent|heal|healed|restore|redeem|save|salvation)\b",
        [
            "search my heart gently today, cleanse what does not honor You, and restore what feels broken.",
            "lead me back toward wholeness and give me the humility to turn away from what pulls me from You.",
            "renew my mind and make my conscience tender to Your leading.",
        ],
    ),
    (
        r"\b(faith|believe|trust|hope|wait|promise|promises|faithful|everlasting|eternal)\b",
        [
            "deepen my trust in Your timing today, especially where I cannot yet see the whole picture.",
            "keep my hope anchored in Your promises when answers feel delayed.",
            "help me take You at Your word and move forward in quiet confidence.",
        ],
    ),
    (
        r"\b(law|command|commandments|obey|keep|word|scripture|statutes|righteous|righteousness|justice|just)\b",
        [
            "write Your truth on my heart so obedience flows from love rather than obligation.",
            "help me live with integrity today, aligning my choices with what honors You.",
            "keep me grounded in Your Word when the noise of the day tries to pull me off course.",
        ],
    ),
    (
        r"\b(poor|widow|orphan|neighbor|neighbour|serve|servant|hands|work|labor|labour|give|generous|bless)\b",
        [
            "open my eyes to someone who needs practical kindness today, and give me willing hands to serve.",
            "bless the work of my hands and keep my motives humble and generous.",
            "help me reflect Your care through honest effort and compassion for others.",
        ],
    ),
]

GENRE_FALLBACKS = {
    "law": [
        "remind me of the foundation You have laid for Your people, and help me walk in reverence and faithfulness today.",
        "teach me to honor Your holiness in the small, everyday choices before me.",
    ],
    "history": [
        "help me see Your steady hand at work across seasons—both in the victories and the difficult chapters.",
        "keep me faithful in the ordinary steps of my story, trusting that You are still guiding it.",
    ],
    "poetry": [
        "let my inner life stay honest before You today, bringing both my praise and my questions into Your presence.",
        "shape my thoughts and emotions around Your steadfast faithfulness.",
    ],
    "wisdom": [
        "give me practical wisdom for my words, habits, and decisions throughout this day.",
        "help me choose patience, humility, and good judgment in every situation I meet.",
    ],
    "prophets": [
        "keep my heart alert to Your voice today and steadfast in hope, no matter how uncertain the times feel.",
        "remind me that You remain faithful to every promise You have spoken.",
    ],
    "gospels": [
        "draw me closer to the heart and character of Jesus, and help me follow His way today.",
        "let the life and teaching of Christ shape how I treat everyone I encounter.",
    ],
    "epistles": [
        "help me live out this encouragement practically—in my home, my work, and my relationships.",
        "strengthen me to grow in maturity, patience, and genuine love for others today.",
    ],
    "revelation": [
        "lift my eyes beyond the temporary stresses of today and steady my hope in Your coming kingdom.",
        "keep me faithful and watchful, trusting that the final word belongs to You.",
    ],
}

CLOSINGS = [
    "In Jesus' name, Amen.",
    "May my life honor You today. Amen.",
    "I place this day in Your hands. Amen.",
    "Guide every step I take today. Amen.",
    "Thank You for walking with me. Amen.",
    "In Christ's name, Amen.",
]


def book_genre(book_id: int) -> str:
    if book_id <= 5:
        return "law"
    if book_id <= 17:
        return "history"
    if book_id <= 19:
        return "poetry"
    if book_id <= 22:
        return "wisdom"
    if book_id <= 39:
        return "prophets"
    if book_id <= 44:
        return "gospels"
    if book_id <= 65:
        return "epistles"
    return "revelation"


def build_prayer(book_id: int, name: str, ch: int, v_num: int, text: str) -> str:
    # Deterministic per verse so every verse gets a distinct, natural combination
    seed_rng = random.Random(f"{book_id}:{ch}:{v_num}:{text[:32]}")
    lower = text.lower()

    matched_petitions = []
    for pattern, options in THEME_PRAYERS:
        if re.search(pattern, lower):
            matched_petitions.append(seed_rng.choice(options))

    if matched_petitions:
        core = seed_rng.choice(matched_petitions)
    else:
        core = seed_rng.choice(GENRE_FALLBACKS[book_genre(book_id)])

    opening = seed_rng.choice(OPENINGS)
    closing = seed_rng.choice(CLOSINGS)
    ref_leads = [
        f"as I sit with {name} {ch}:{v_num},",
        f"through the truth of {name} {ch}:{v_num},",
        f"as {name} {ch}:{v_num} stays with me today,",
        f"in light of {name} {ch}:{v_num},",
        f"holding onto {name} {ch}:{v_num},",
    ]
    lead = seed_rng.choice(ref_leads)
    return f"{opening} {lead} {core} {closing}"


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
            time.sleep(0.5)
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
                "prayer": build_prayer(book_id, name, ch, v_num, v_text),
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
        history = load_json(HISTORY_PATH, {"version": 1, "cycle": 1, "used": []}, strict=True)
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

    atomic_write_json(HISTORY_PATH, history_doc)
    atomic_write_json(VOTD_PATH, votd_doc)
    print(f"Published {today_key}: {votd_doc['reference']} ({votd_doc['translation'].upper()})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
