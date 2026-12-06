import re
from typing import List

# Word-to-PDF SAMBox Arabic glyph split/substitution fixes observed in FortiGate 7.6(1).pdf
ARABIC_GLYPH_FIXES = [
    (r"اللىي", "اللي"),
    (r"الىلي", "اللي"),
    (r"بيخلىي", "بيخلي"),
    (r"يخلىي", "يخلي"),
    (r"خلىي", "خلي"),
    (r"يعنني", "يعني"),
    (r"بيعت\s+ي", "بيعني"),
    (r"يعت\s+ي", "يعني"),
    (r"دلوقت\s+ي", "دلوقتي"),
    (r"الحقيق\s+ي", "الحقيقي"),
    (r"تات\s+ي", "تاني"),
    (r"الي\s+افيك", "الترافيك"),
    (r"الإني\s+نت", "الإنترنت"),
    (r"اإلني\s+نت", "الإنترنت"),
    (r"إني\s+نت", "إنترنت"),
    (r"الي\s+كير", "التركيز"),
    (r"شبكتير", "شبكتين"),
    (r"(?<=\s)بير(?=\s)", "بين"),
    (r"بيمسري", "بيمشي"),
    (r"يمسري", "يمشي"),
    (r"يفلي(?=\s)", "يفلتر"),
    (r"يي\s+جم", "يترجم"),
    (r"طبيغي", "طبيعي"),
    (r"الطبيغي", "الطبيعي"),
    (r"نعتيرها", "نعتبرها"),
    (r"ب\s*ير\s*جع", "بيرجع"),
    (r"مُ\s+عينة", "معينة"),
    (r"مُ\s+عين", "معين"),
    (r"مُ\s+عير", "معين"),
    (r"م\s+عير", "معين"),
    (r"مُ\s+همة", "مهمة"),
    (r"مُ\s+هم", "مهم"),
    (r"مُ\s+شكلة", "مشكلة"),
    (r"مُ\s+طبقة", "مطبقة"),
    (r"مُ\s+رتبط", "مرتبط"),
    (r"مُ\s+ستخدمة", "مستخدمة"),
    (r"بُ\s+عاد", "بعاد"),
    (r"فن(?=[A-Za-z])", "في "),
]

COMPILED_GLYPH_FIXES = [(re.compile(pat), repl) for pat, repl in ARABIC_GLYPH_FIXES]

# Header at the start of pages: "Mohamed Sami \n\n <page_num>"
HEADER_RE = re.compile(r"^\s*Mohamed\s+Sami\s*(?:\n+\s*\d+\s*)?", re.IGNORECASE)

# Sub-heading symbol in the PDF ( / \uf076)
SUBHEADING_CHARS = ("", "\uf076")
BULLET_CHARS = ("", "\uf0b7", "", "\uf0a7", "•")

# Arabic diacritics / tatweel for search normalization
ARABIC_DIACRITICS_RE = re.compile(r"[\u064B-\u065F\u0670\u0640]")
TOKEN_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.\-/]*|[\u0600-\u06FF]+")

STOPWORDS = {
    # English
    "the", "is", "are", "was", "were", "be", "been", "being", "in", "on", "at",
    "to", "for", "of", "with", "by", "from", "and", "or", "not", "this", "that",
    "these", "those", "it", "its", "as", "an", "a", "how", "what", "when", "where",
    "why", "which", "who", "can", "could", "should", "would", "do", "does", "did",
    "if", "then", "than", "into", "about", "any",
    # Arabic (MSA + Egyptian common function words)
    "في", "من", "الى", "إلى", "على", "عن", "مع", "هو", "هي", "هم", "ده", "دي",
    "دول", "اللي", "ان", "أن", "إن", "كان", "كانت", "تكون", "يكون", "ما", "مش",
    "لا", "لو", "او", "أو", "كل", "اي", "أي", "بس", "عشان", "علشان", "ازاي",
    "إزاي", "ايه", "إيه", "ليه", "امتى", "فين", "هل", "قد", "تم", "بعد", "قبل",
    "جوه", "بره", "زي", "كده", "جدا",
}


def clean_page_text(raw_text: str) -> str:
    """Clean a single page's extracted text while preserving headings and CLI syntax."""
    if not raw_text:
        return ""

    text = raw_text.replace("\r\n", "\n").replace("\r", "\n")
    text = HEADER_RE.sub("", text, count=1)

    lines = []
    for line in text.split("\n"):
        stripped = line.strip()
        if not stripped:
            lines.append("")
            continue

        # Convert sub-heading glyph  into explicit marker
        is_sub = False
        for ch in SUBHEADING_CHARS:
            if stripped.startswith(ch):
                heading_title = stripped.lstrip("".join(SUBHEADING_CHARS)).strip()
                if heading_title:
                    lines.append(f"### {heading_title}")
                    is_sub = True
                break
        if is_sub:
            continue

        # Convert private-use bullet glyphs into standard markdown bullets
        replaced_bullet = False
        for b in BULLET_CHARS:
            if stripped.startswith(b):
                bullet_body = stripped.lstrip("".join(BULLET_CHARS)).strip()
                lines.append(f"- {bullet_body}" if bullet_body else "")
                replaced_bullet = True
                break
        if not replaced_bullet:
            lines.append(stripped)

    cleaned = "\n".join(lines)

    for regex, replacement in COMPILED_GLYPH_FIXES:
        cleaned = regex.sub(replacement, cleaned)

    # Collapse 3+ consecutive blank lines into 2
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned)
    # Clean stray multiple spaces inside a line
    cleaned = re.sub(r"[ \t]{2,}", " ", cleaned)
    return cleaned.strip()


def normalize_arabic_token(token: str) -> str:
    """Normalize Arabic orthography so MSA/Egyptian spelling variants match cleanly."""
    t = ARABIC_DIACRITICS_RE.sub("", token)
    t = re.sub(r"[أإآٱ]", "ا", t)
    t = t.replace("ة", "ه").replace("ى", "ي").replace("ؤ", "و").replace("ئ", "ي")
    return t


def tokenize_bilingual(text: str) -> List[str]:
    """Tokenize mixed Arabic + English technical text for BM25 hybrid retrieval."""
    if not text:
        return []

    tokens: List[str] = []
    for match in TOKEN_RE.finditer(text):
        raw = match.group(0)
        # Check if Arabic token
        if "\u0600" <= raw[0] <= "\u06FF":
            norm = normalize_arabic_token(raw)
            if len(norm) < 2 or norm in STOPWORDS:
                continue
            tokens.append(norm)
            # Also index stem without leading "ال" definite article
            if norm.startswith("ال") and len(norm) >= 4:
                stem = norm[2:]
                if stem not in STOPWORDS:
                    tokens.append(stem)
        else:
            low = raw.lower().strip("._-/")
            if not low or low in STOPWORDS:
                continue
            tokens.append(low)
            # Split hyphenated/slashed networking terms (e.g., sd-wan -> sd, wan; ssl/tls -> ssl, tls)
            if "-" in low or "/" in low:
                for sub in re.split(r"[-/]", low):
                    if len(sub) >= 2 and sub not in STOPWORDS:
                        tokens.append(sub)
    return tokens
