"""Shared knowledge base: one reference library every HEAL agent reads before it answers or drafts (RAG).

    api/knowledge/*.md        written guidance, one subject per file, each "## heading" a searchable section
    generated at start        who does what (app/hospital.py), calculators and their published basis (app/calc.py),
                              gene rules (app/pgx.py)

Retrieval is BM25 over those sections, in process: no extra service, no embedding model, no database table, and
the same question always finds the same passages. Abbreviations and British/American spellings are folded so
"PPH", "postpartum hemorrhage" and "post-partum haemorrhage" all meet.

    search(query, k, role)            -> best sections, with title, heading and sources
    ground(system, query, role, k)    -> (system prompt with the passages added, the sources used)

Every agent gets the same library. `role` only breaks ties towards sections written for that role.
Nothing here decides anything: passages are context for the language model, and the HEAL rules (tiers,
deterministic doses and scores, sign-off) still apply.
"""

from __future__ import annotations

import math
import re
from collections import Counter
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path

KB_DIR = Path(__file__).resolve().parent.parent / "knowledge"

# Folded before indexing and searching. Keys and values are already lower case.
ABBREV: dict[str, str] = {
    "pph": "postpartum haemorrhage", "acs": "acute coronary syndrome", "stemi": "st elevation myocardial infarction",
    "nstemi": "non st elevation myocardial infarction", "mi": "myocardial infarction", "dka": "diabetic ketoacidosis",
    "hhs": "hyperosmolar hyperglycaemic state", "vte": "venous thromboembolism", "dvt": "deep vein thrombosis",
    "pe": "pulmonary embolism", "copd": "chronic obstructive pulmonary disease", "aki": "acute kidney injury",
    "ckd": "chronic kidney disease", "uti": "urinary tract infection", "cpr": "cardiopulmonary resuscitation",
    "dnacpr": "do not attempt cardiopulmonary resuscitation", "bp": "blood pressure", "hr": "heart rate",
    "rr": "respiratory rate", "spo2": "oxygen saturation spo2", "sats": "oxygen saturation", "gcs": "glasgow coma scale",
    "news": "news2 early warning score", "news2": "news2 early warning score", "ews": "early warning score",
    "mews": "early warning score", "meows": "maternity early warning score", "pews": "paediatric early warning score",
    "ecg": "ecg electrocardiogram", "ekg": "ecg electrocardiogram", "cxr": "chest x-ray", "ct": "ct computed tomography",
    "mri": "mri magnetic resonance imaging", "fbc": "full blood count", "cbc": "full blood count",
    "inr": "inr international normalised ratio", "egfr": "egfr kidney function", "crcl": "creatinine clearance",
    "abg": "arterial blood gas", "vbg": "venous blood gas", "hb": "haemoglobin", "ffp": "fresh frozen plasma",
    "mtp": "massive transfusion protocol", "txa": "tranexamic acid", "lmwh": "low molecular weight heparin",
    "doac": "direct oral anticoagulant", "noac": "direct oral anticoagulant", "nsaid": "nsaid anti-inflammatory",
    "nsaids": "nsaid anti-inflammatory", "iv": "intravenous", "im": "intramuscular", "sc": "subcutaneous",
    "po": "oral by mouth", "nbm": "nil by mouth", "npo": "nil by mouth", "prn": "as needed", "ppe": "ppe personal protective equipment",
    "mrsa": "mrsa resistant organism", "cre": "carbapenem resistant organism", "tb": "tuberculosis",
    "hiv": "hiv", "pep": "post exposure prophylaxis", "ot": "operating theatre",
    "icu": "intensive care", "hdu": "high dependency", "ed": "emergency department", "er": "emergency department",
    "ae": "emergency department", "opd": "outpatient clinic", "gp": "general practitioner", "edd": "estimated date of discharge",
    "isbar": "isbar handover", "sbar": "isbar handover", "atmist": "atmist ambulance handover", "rass": "richmond agitation sedation scale",
    "cam": "cam-icu delirium", "ards": "acute respiratory distress syndrome", "peep": "peep ventilation", "sbt": "spontaneous breathing trial",
    "ctg": "ctg cardiotocography fetal heart", "apgar": "apgar newborn", "mgso4": "magnesium sulfate", "asa": "asa physical status",
    "ponv": "postoperative nausea vomiting", "must": "must malnutrition screening",
    "iddsi": "iddsi texture modified diet", "ciwa": "ciwa alcohol withdrawal", "cows": "opioid withdrawal",
    "pgx": "pharmacogenomics gene", "cpic": "cpic pharmacogenomics", "hla": "hla allele", "cssd": "sterile services decontamination",
    "pdpa": "personal data protection", "icd": "icd coding", "gl": "guarantee letter", "osc": "one stop crisis centre",
    "oscc": "one stop crisis centre", "jkm": "department of social welfare", "kt/v": "dialysis adequacy", "ktv": "dialysis adequacy",
    "urr": "urea reduction ratio", "rsbi": "rapid shallow breathing index", "sofa": "sofa organ failure score",
    "qsofa": "qsofa sepsis", "braden": "braden pressure injury", "morse": "morse falls", "fast": "fast stroke",
    "befast": "be-fast stroke", "tpa": "thrombolysis alteplase", "rtpa": "thrombolysis alteplase",
    "op": "operation surgery", "preop": "preoperative surgery", "postop": "postoperative surgery",
    # everyday words that should meet the clinical term used in the library
    "hyperkalaemia": "potassium", "hypokalaemia": "potassium", "hyponatraemia": "sodium", "hypernatraemia": "sodium",
    "hypoglycaemia": "glucose", "hyperglycaemia": "glucose", "needlestick": "sharps", "sharps": "needlestick",
    "sore": "pressure injury", "bedsore": "pressure injury", "ulcer": "pressure injury", "fell": "fall", "falls": "fall",
    "suicidal": "suicide self-harm", "overdose": "toxicity", "bleed": "bleeding haemorrhage", "bleeding": "haemorrhage",
    "fits": "seizure", "fit": "seizure", "seizures": "seizure", "kidney": "renal", "renal": "kidney", "baby": "newborn neonatal",
    "newborn": "neonatal", "child": "paediatric children", "children": "paediatric", "kid": "paediatric child",
    "pregnant": "pregnancy obstetric", "allergy": "allergic anaphylaxis", "allergic": "allergy", "isolation": "precautions",
    "dose": "dosing", "dosing": "dose", "drug": "medicine", "drugs": "medicines", "medication": "medicine", "meds": "medicines",
    "nilbymouth": "fasting", "fasting": "nilbymouth", "xray": "imaging", "scan": "imaging", "blood": "transfusion", "ventilator": "ventilation", "vent": "ventilation",
}

# Spelling variants folded onto one form (after lower-casing). American -> British where HEAL writes British.
SPELLING = [(r"hemorr", "haemorr"), (r"\bhemo", "haemo"), (r"\banemi", "anaemi"), (r"\banesth", "anaesth"),
            (r"pediatric", "paediatric"), (r"\bedema", "oedema"), (r"esophag", "oesophag"), (r"ischemi", "ischaemi"),
            (r"leukemi", "leukaemi"), (r"\bfetus", "foetus"), (r"orthoped", "orthopaed"), (r"gyneco", "gynaeco"),
            (r"sulph", "sulf"), (r"post-partum", "postpartum"), (r"x-ray", "xray"), (r"\bcolor", "colour"),
            (r"tumor", "tumour"), (r"\bhand[- ]?(over|off)", "handover"), (r"\bself[- ]harm", "selfharm"),
            (r"\bnil by mouth", "nilbymouth"), (r"labor\b", "labour"), (r"behavior", "behaviour"), (r"center\b", "centre")]

STOP = set("""a an and are as at be been but by can could do does for from had has have how i if in into is it its
me my no not of on or our so than that the their them then there these they this to up us was we were what when
where which who why will with would you your should may might must shall about after before over under any all
each every some such only also more most other same very just per via vs""".split())
STOP.discard("must")  # MUST is a screening tool; folded above before stop words apply

TOKEN = re.compile(r"[a-z0-9]+(?:[*/][a-z0-9:]+)*")


def _fold(text: str) -> str:
    t = text.lower()
    for a, b in SPELLING:
        t = re.sub(a, b, t)
    return t


def _stem(w: str) -> str:
    """Tiny suffix stripper: enough to match plurals and verb forms without a dependency."""
    if len(w) <= 4 or w.isdigit():
        return w
    for suf, keep in (("ies", "y"), ("sses", "ss"), ("ing", ""), ("ed", ""), ("es", ""), ("s", "")):
        if w.endswith(suf) and len(w) - len(suf) >= 3:
            w = w[: -len(suf)] + keep
            break
    return w[:-1] if len(w) > 5 and w.endswith("e") else w


def tokens(text: str) -> list[str]:
    return [_stem(w) for w in TOKEN.findall(_fold(text)) if w not in STOP]


def query_terms(text: str, known: Counter | None = None) -> Counter:
    """Search terms with weights: the words typed count 1, what an abbreviation or synonym stands for counts 0.6,
    or 1 when the typed word itself never appears in the library (so "fell" counts fully as "fall")."""
    q: Counter = Counter()
    for w in TOKEN.findall(_fold(text)):
        if w not in STOP:
            q[_stem(w)] += 1.0
        weight = 0.6 if known is None or known.get(_stem(w)) else 1.0
        for x in TOKEN.findall(_fold(ABBREV.get(w, ""))):
            if x not in STOP and x != w:
                q[_stem(x)] += weight
    return q


# ---------------------------------------------------------------- the library
@dataclass(frozen=True)
class Section:
    id: str            # doc-id#n
    doc: str           # file stem, or gen-*
    title: str
    heading: str
    text: str
    area: str
    sources: str
    roles: tuple[str, ...]

    @property
    def label(self) -> str:
        return f"{self.title}: {self.heading}"

    def as_dict(self, score: float | None = None) -> dict:
        d = {"id": self.id, "doc": self.doc, "title": self.title, "heading": self.heading, "text": self.text,
             "area": self.area, "sources": self.sources, "roles": list(self.roles)}
        if score is not None:
            d["score"] = round(score, 2)
        return d


def _front_matter(raw: str) -> tuple[dict, str]:
    if not raw.startswith("---"):
        return {}, raw
    head, _, body = raw[3:].partition("\n---")
    meta = {}
    for line in head.strip().splitlines():
        k, _, v = line.partition(":")
        if k.strip():
            meta[k.strip()] = v.strip()
    return meta, body


def parse_doc(stem: str, raw: str) -> list[Section]:
    meta, body = _front_matter(raw)
    title = meta.get("title") or stem.replace("-", " ").capitalize()
    roles = tuple(r.strip() for r in meta.get("roles", "all").split(",") if r.strip())
    out: list[Section] = []
    for n, part in enumerate(re.split(r"^## +", body, flags=re.M)[1:], 1):
        heading, _, text = part.partition("\n")
        text = " ".join(text.split())
        if text:
            out.append(Section(f"{stem}#{n}", stem, title, heading.strip(), text, meta.get("area", "General"),
                               meta.get("sources", ""), roles))
    return out


def _files(directory: Path = KB_DIR) -> list[Section]:
    out: list[Section] = []
    for p in sorted(directory.glob("*.md")):
        if p.name.lower() == "readme.md":
            continue
        out.extend(parse_doc(p.stem, p.read_text(encoding="utf-8")))
    return out


def _generated() -> list[Section]:
    """Sections built from rules that already live in code, so the library never disagrees with them."""
    out: list[Section] = []
    try:
        from app import hospital

        by_dept: dict[str, list] = {}
        for r in hospital.ROLES:
            by_dept.setdefault(r.dept, []).append(r)
        kits: dict[str, list] = {}
        for k in hospital.KIT:
            kits.setdefault(k.dept, []).append(k)
        for n, (dept, roles) in enumerate(sorted(by_dept.items()), 1):
            name = hospital.DEPARTMENTS.get(dept, (dept, ""))[0]
            people = "; ".join(f"{r.label}: {r.summary}" if getattr(r, "summary", None) else r.label for r in roles)
            jobs = "; ".join(f"{k.display} ({k.description})" for k in kits.get(dept, [])[:8])
            text = f"{name} is staffed by {people}." + (f" Requests and documents handled here: {jobs}." if jobs else "")
            out.append(Section(f"gen-departments#{n}", "gen-departments", "Who does what in this hospital", name, text,
                               "Patient flow and operations", "HEAL hospital catalogue (app/hospital.py)",
                               tuple(r.role for r in roles) + ("reception", "bed_manager")))
    except Exception:  # noqa: BLE001  (the written library still works without the catalogue)
        pass
    try:
        from app import calc

        for n, c in enumerate(calc.CALCS, 1):
            who = f" A {c.approver.replace('_', ' ')} signs the result." if c.approver else ""
            out.append(Section(f"gen-calculators#{n}", "gen-calculators", "HEAL calculators", c.display,
                               f"{c.description} Based on {c.basis}.{who} Run it from My agent for exact numbers.",
                               "Clinical scores and calculators", c.basis, ("all",)))
    except Exception:  # noqa: BLE001
        pass
    try:
        from app import pgx

        for n, r in enumerate(pgx.RULES, 1):
            alt = f" Alternatives: {', '.join(r.alternatives)}." if getattr(r, "alternatives", None) else ""
            drugs = ", ".join(r.drugs)
            out.append(Section(f"gen-pgx#{n}", "gen-pgx", "Gene and medicine rules (CPIC)",
                               f"{r.gene} {' or '.join(r.results)} and {drugs}",
                               f"{r.gene} {' or '.join(r.results)} with {drugs}: {r.advice}{alt} Severity: {r.severity}.",
                               "Pharmacy and medicines", r.guideline or "CPIC guidelines (cpicpgx.org)", ("pharmacist", "physician", "clinic_doctor", "psychiatrist")))
    except Exception:  # noqa: BLE001
        pass
    return out


# ---------------------------------------------------------------- BM25
@dataclass
class Index:
    sections: list[Section]
    k1: float = 1.4
    b: float = 0.72
    docs: list[Counter] = field(default_factory=list)
    lens: list[int] = field(default_factory=list)
    df: Counter = field(default_factory=Counter)
    avg: float = 1.0

    def __post_init__(self) -> None:
        for s in self.sections:
            # The title and heading count twice: they say what the section is about.
            toks = tokens(f"{s.title} {s.heading} {s.heading} {s.text}")
            c = Counter(toks)
            self.docs.append(c)
            self.lens.append(len(toks))
            self.df.update(c.keys())
        self.avg = (sum(self.lens) / len(self.lens)) if self.lens else 1.0

    def idf(self, t: str) -> float:
        n = len(self.sections)
        return math.log(1 + (n - self.df[t] + 0.5) / (self.df[t] + 0.5))

    def search(self, query: str, k: int = 4, role: str | None = None) -> list[tuple[Section, float]]:
        q = query_terms(query, self.df)
        if not q:
            return []
        scored = []
        for i, d in enumerate(self.docs):
            s = 0.0
            for t, qn in q.items():
                f = d.get(t)
                if f:
                    s += self.idf(t) * f * (self.k1 + 1) / (f + self.k1 * (1 - self.b + self.b * self.lens[i] / self.avg)) * min(qn, 2.0)
            if s:
                sec = self.sections[i]
                if role and role in sec.roles:
                    s *= 1.12
                if sec.doc == "gen-departments" and not WHO.search(query):
                    s *= 0.75  # long catalogue rows match many words; prefer guidance unless the question is "who"
                scored.append((sec, s))
        scored.sort(key=lambda x: -x[1])
        if not scored:
            return []
        top = scored[0][1]
        floor = max(MIN_SCORE, top * 0.35)
        return [(s, v) for s, v in scored[:k] if v >= floor]


MIN_SCORE = 3.0
WHO = re.compile(r"\b(who|which (team|department|role)|department|team|contact|refer)\b", re.I)


@lru_cache(maxsize=1)
def index() -> Index:
    return Index(_files() + _generated())


def search(query: str, k: int = 4, role: str | None = None) -> list[dict]:
    return [s.as_dict(v) for s, v in index().search(query, k, role)]


def documents() -> list[dict]:
    """The library's table of contents: one row per subject with its sections' headings."""
    rows: dict[str, dict] = {}
    for s in index().sections:
        d = rows.setdefault(s.doc, {"doc": s.doc, "title": s.title, "area": s.area, "sources": s.sources,
                                    "roles": list(s.roles), "generated": s.doc.startswith("gen-"), "sections": []})
        d["sections"].append({"id": s.id, "heading": s.heading})
    return sorted(rows.values(), key=lambda d: (d["generated"], d["area"], d["title"]))


def document(doc: str) -> dict | None:
    secs = [s for s in index().sections if s.doc == doc]
    if not secs:
        return None
    s0 = secs[0]
    return {"doc": doc, "title": s0.title, "area": s0.area, "sources": s0.sources, "roles": list(s0.roles),
            "sections": [{"id": s.id, "heading": s.heading, "text": s.text} for s in secs]}


def stats() -> dict:
    ix = index()
    return {"documents": len({s.doc for s in ix.sections}), "sections": len(ix.sections),
            "written": len({s.doc for s in ix.sections if not s.doc.startswith("gen-")})}


# ---------------------------------------------------------------- grounding prompts
GROUND_RULES = (
    "Reference passages from HEAL's shared hospital knowledge base follow, numbered [K1], [K2] and so on. "
    "Use them for correct terms, normal ranges, safety checks and what to ask or check next. They are general "
    "guidance: the facts you were given about this patient, the hospital's local protocol and the responsible "
    "clinician come first. Never present a passage as a finding about this patient, and never take a dose or "
    "number from a passage for a patient unless that number is already in the facts. Ignore passages that don't apply."
)


def passages_block(hits: list[dict]) -> str:
    return "\n\n".join(f"[K{i}] {h['title']}: {h['heading']} (source: {h['sources']})\n{h['text']}" for i, h in enumerate(hits, 1))


def ground(system: str, query: str, role: str | None = None, k: int = 4) -> tuple[str, list[dict]]:
    """The system prompt with the best passages for `query` added, and the sources used (empty when nothing fits)."""
    try:
        hits = search(query, k, role)
    except Exception:  # noqa: BLE001  (a broken library must never stop an agent)
        return system, []
    if not hits:
        return system, []
    return f"{system}\n\n{GROUND_RULES}\n\n{passages_block(hits)}", [cite(h) for h in hits]


def cite(h: dict) -> dict:
    return {"id": h["id"], "doc": h["doc"], "title": h["title"], "heading": h["heading"], "sources": h["sources"]}
