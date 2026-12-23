"""Turn one chat message into intents. Never acts on anything.

Two classifiers, same output:
  keyword   the lexicon in catalog.py plus regex field extraction. Free, offline, always available.
  deepseek  JSON mode, given the catalog. Used when a key is set and the keyword pass is not already sure.
Whatever DeepSeek returns is checked against the catalog and the formulary before it is used.
"""

from __future__ import annotations

import json
import logging
import re
from dataclasses import dataclass, field

from app.llm import get_llm
from app.liaison.catalog import INTENTS, SPLITTERS

log = logging.getLogger(__name__)

FAST_PATH = 0.85  # every keyword guess at or above this: skip the LLM


@dataclass
class Guess:
    intent: str
    text: str
    confidence: float
    fields: dict = field(default_factory=dict)
    patient_ref: str | None = None
    reason: str = ""
    sure: bool = True  # False: the text may hold another request the keywords can't name, so don't skip the LLM


@dataclass
class Classified:
    guesses: list[Guess]
    classifier: str
    question: str | None = None


# ---------------------------------------------------------------- keyword
def _hit(phrase: str, t: str) -> bool:
    if phrase.endswith("*"):
        return re.search(r"(?<![a-z])" + re.escape(phrase[:-1]), t) is not None
    return re.search(r"(?<![a-z])" + re.escape(phrase) + r"(?![a-z])", t) is not None


def _scores(text: str, drugs: list[str]) -> dict[str, float]:
    t = " " + re.sub(r"\s+", " ", text.lower()) + " "
    out: dict[str, float] = {}
    for key, it in INTENTS.items():
        s = sum(1 + 0.5 * (len(p.split()) - 1) for p in it.phrases if _hit(p, t))
        if key == "medication" or (key == "precision" and s):  # a named drug counts for both
            s += 1.5 if match_drugs(text, drugs) else 0
        if s:
            out[key] = s
    if safety_question(text, drugs):  # "is carbamazepine safe for her?" asks for a review, not a dose
        out["precision"] = out.get("precision", 0) + 2.5
    return out


_SAFE = re.compile(r"\b(safe|safety|ok to (give|start|use)|okay to (give|start|use))\b", re.I)


def safety_question(text: str, drugs: list[str]) -> bool:
    """A question whether a named medicine is safe for someone. It goes to the precision review (read only),
    never to a dose suggestion, whatever a language model guessed."""
    if not _SAFE.search(text or ""):
        return False
    if match_drugs(text, drugs):
        return True
    from app.pgx import RULES  # medicines with a gene rule that aren't in the formulary (codeine, clopidogrel, ...)

    t = (text or "").lower()
    return any(re.search(rf"(?<![a-z]){d}", t) for r in RULES for d in r.drugs)


def _guess(segment: str, drugs: list[str]) -> Guess | None:
    scores = _scores(segment, drugs)
    if not scores:
        return None
    if "out_of_scope" in scores:  # the safety guard always wins
        return Guess("out_of_scope", segment.strip(), 0.95, reason="matches an action HEAL never takes")
    ranked = sorted(scores.items(), key=lambda kv: -kv[1])
    key, s1 = ranked[0]
    s2 = ranked[1][1] if len(ranked) > 1 else 0.0
    conf = min(0.95, 0.55 + 0.2 * s1)
    if s2:
        conf *= s1 / (s1 + s2) + 0.25  # a close second lowers confidence, but a lone runner-up should not sink it
        conf = min(conf, 0.95)
    # A new patient's story is full of commas and other words; anywhere else they can hide a second request.
    sure = key == "new_case" or (len(ranked) == 1 and "," not in segment)
    return Guess(key, segment.strip(), round(conf, 2), reason=f"keyword match ({s1:g})", sure=sure)


# A clause that opens like this asks for something, so it is never folded into the request before it.
_ASK = (r"(?:please\s+)?(?:can you\s+|could you\s+)?(?:admit|refer|ask|call|book|arrange|order|get|tell|find|send|start|remind|notify|inform|"
        r"request|schedule|transfer|move|suggest|prescribe|summari[sz]e|organi[sz]e|contact|page|triage|discharge|open|register|"
        r"check|hand|create|make|let)\b")
ASK_LEAD = re.compile(r"^\s*" + _ASK, re.I)
_ASK_COMMA = re.compile(r",\s+(?=" + _ASK + ")", re.I)


def _own_request(prev: Guess, seg: str, g: Guess, drugs: list[str]) -> bool:
    """The same kind of request twice in a row: a second one ("... and amoxicillin for Mei"), or more about the first?"""
    if g.intent == "medication":
        new = match_drugs(seg, drugs)
        return bool(new) and new != match_drugs(prev.text, drugs)
    if g.intent == "imaging":
        return _STUDY.search(seg) is not None and _STUDY.search(prev.text) is not None
    return g.intent == "task" and ASK_LEAD.match(seg) is not None


def _segments(text: str) -> list[str]:
    text = re.sub(r"\b(Mr|Mrs|Ms|Dr|Pn|En)\.\s", r"\1 ", text)
    parts = [text]
    for sp in SPLITTERS:
        nxt: list[str] = []
        for p in parts:
            nxt.extend(x for x in re.split(re.escape(sp), " " + p + " ", flags=re.I) if x.strip())
        parts = nxt
    parts = [x for p in parts for x in _ASK_COMMA.split(p)]
    return [p.strip(" ,.") for p in parts if p.strip(" ,.")]


# A message that starts like this is a message to staff, whatever it mentions (a drug, a bed, a scan).
MESSAGE_LEAD = re.compile(r"^\s*(?:please\s+)?(?:send (?:a )?message|message (?:the|to|all|everyone)|tell (?:the|everyone|all)|"
                          r"notify|inform|let (?:the|everyone|all)|broadcast|announce|page the|alert the team)\b", re.I)


def keyword_classify(text: str, drugs: list[str]) -> Classified:
    if MESSAGE_LEAD.match(text) and not _scores(text, drugs).get("out_of_scope"):
        g = Guess("message", text.strip(), 0.9, reason="starts like a message to staff")
        g.fields = extract("message", g.text, drugs)
        g.patient_ref = find_patient_ref(g.text)
        return Classified([g], "keyword", None)
    guesses: list[Guess] = []
    for seg in _segments(text):
        g = _guess(seg, drugs)
        if g is None and guesses and MESSAGE_LEAD.match(seg):
            g = Guess("message", seg, 0.9, reason="starts like a message to staff", sure=False)
        if g is None and guesses and ASK_LEAD.match(seg):  # asks for something no phrase names: hand it to a team
            g = Guess("task", seg, 0.8, reason="asks for something", sure=False)
        if g is None or (guesses and guesses[-1].intent == g.intent and not _own_request(guesses[-1], seg, g, drugs)):
            if guesses:  # a segment with no intent of its own belongs to the one before it
                guesses[-1].text += " and " + seg
                guesses[-1].sure = guesses[-1].sure and guesses[-1].intent == "new_case"
            continue
        guesses.append(g)
    if not guesses:
        whole = _guess(text, drugs)
        if whole:
            guesses = [whole]
    for g in guesses:
        g.fields = extract(g.intent, g.text, drugs)
        g.patient_ref = find_patient_ref(g.text)
    q = None if guesses else ("What would you like me to do? For example: open a case for a new patient, suggest "
                              "a triage level, a dose or a scan, find a bed, or hand a task to another team.")
    return Classified(guesses, "keyword", q)


# ---------------------------------------------------------------- field extraction
_NAME = re.compile(r"(?:patient|pt|case|named|called|name is|for|mr\.?|mrs\.?|ms\.?|encik|puan|cik)\s*[:,\-]?\s*"
                   r"((?:[A-Z][a-zA-Z'\-]+)(?:\s+(?:bin|binti|bt|a/l|a/p|van|de|[A-Z][a-zA-Z'\-]+)){0,4})")
_AGE = re.compile(r"\b(\d{1,3})\s*(?:-?\s*(?:y/?o|yo|yrs?|years?(?:\s*old)?|year-old)\b|\s*([mfMF])\b)")
_AFTER_AGE = re.compile(r"\b\d{1,3}\s*(?:[mfMF]|yo|y/o|yrs?|years?(?: old)?)\b[,\s]+(?:(?:male|female|man|woman)\b[,\s]*)?(.+)$")
_WEIGHT = re.compile(r"\b(\d{1,3}(?:\.\d)?)\s*kg\b", re.I)
_COMPLAINT = re.compile(r"\b(?:with|complaining of|c/o|presenting with|presents with|for|due to)\s+(.+)$", re.I)
_ALLERGY = re.compile(r"\ballerg(?:ic|y|ies)\s*(?:to|:)?\s*([a-z ,/]+?)(?:[.;]|\band\b|$)", re.I)
_STUDY = re.compile(r"\b((?:ct|mri|x-?ray|xray|cxr|ultrasound|us)\b(?:\s+(?:scan|of|the|pa|ap|lateral|with|without|contrast|"
                    r"head|brain|chest|abdomen|abdo|pelvis|spine|c-spine|neck|hip|knee|wrist|ankle|leg|arm|shoulder|kub|"
                    r"renal|cardiac|pulmonary|angiogram|ctpa))*)", re.I)
_WARD = re.compile(r"\b(ward\s*\d+[a-z]?|icu|isolation|resus)\b", re.I)
_MRN = re.compile(r"\bHEAL-[A-Z]*\d+\b", re.I)  # HEAL-1004, and sample MRNs like HEAL-PGX1
_STOP = {"The", "A", "An", "He", "She", "They", "His", "Her", "Patient", "New", "With", "And", "Please", "Pt", "Case",
         "Suggest", "Get", "Find", "Open", "Register", "Triage", "Dose", "CT", "MRI", "ED", "ICU", "Ward", "Bed"}


def _sex(text: str) -> str | None:
    t = text.lower()
    if re.search(r"\b\d{1,3}\s*m\b|\b(male|man|boy|gentleman|he|him|his|mr|encik)\b", t):
        return "M"
    if re.search(r"\b\d{1,3}\s*f\b|\b(female|woman|girl|lady|she|her|mrs|ms|puan|cik)\b", t):
        return "F"
    return None


ROUTE_WORDS = {"iv": "IV", "intravenous": "IV", "po": "PO", "oral": "PO", "orally": "PO", "tablet": "PO", "im": "IM"}


def match_drugs(text: str, drugs: list[str]) -> list[str]:
    """Formulary names in the text. 'paracetamol' alone matches every paracetamol entry; a route narrows it."""
    t = " " + text.lower() + " "
    exact = [d for d in drugs if _hit(d.lower(), t)]
    if exact:
        return exact
    base = [d for d in drugs if _hit(re.sub(r"\s+(iv|po|im|sc)$", "", d.lower()), t)]
    routes = {v for k, v in ROUTE_WORDS.items() if _hit(k, t)}
    narrowed = [d for d in base if d.split()[-1].upper() in routes]
    return narrowed or base


def extract(intent: str, text: str, drugs: list[str]) -> dict:
    f: dict = {}
    if intent == "new_case":
        m = _NAME.search(text)
        if m:
            words = [w for w in m.group(1).split() if w not in _STOP]
            if words:
                f["full_name"] = " ".join(words)
        if (a := _AGE.search(text)):
            f["age"] = int(a.group(1))
        if (s := _sex(text)):
            f["sex"] = s
        if (w := _WEIGHT.search(text)):
            f["weight_kg"] = float(w.group(1))
        if (al := _ALLERGY.search(text)):
            f["allergies"] = [x.strip() for x in re.split(r"[,/]| and ", al.group(1)) if x.strip()]
        if (c := _COMPLAINT.search(text)):
            complaint = _ALLERGY.sub("", c.group(1)).strip(" ,.")
            complaint = re.sub(r",?\s*\b\d{1,3}(\.\d)?\s*kg\b", "", complaint, flags=re.I).strip(" ,.")
            if complaint:
                f["chief_complaint"] = complaint[:200]
        elif (c := _AFTER_AGE.search(text)):  # "Ali Hassan, 54M, chest pain"
            complaint = _ALLERGY.sub("", c.group(1)).strip(" ,.")
            if complaint and not _WEIGHT.fullmatch(complaint):
                f["chief_complaint"] = complaint[:200]
    elif intent == "medication":
        found = match_drugs(text, drugs)
        if len(found) == 1:
            f["drug"] = found[0]
        elif found:
            f["drug_options"] = found[:4]
    elif intent == "precision":
        found = match_drugs(text, drugs)
        if found:
            f["drug"] = found[0]
        else:  # medicines with a gene rule that aren't in the formulary (codeine, clopidogrel, ...)
            from app.pgx import RULES

            t = text.lower()
            hit = next((d for r in RULES for d in r.drugs if re.search(rf"(?<![a-z]){d}", t)), None)
            if hit:
                f["drug"] = hit.capitalize()
    elif intent == "imaging":
        if (m := _STUDY.search(text)):
            study = re.sub(r"\s+(of|the)\s*$", "", m.group(1)).strip()
            f["study"] = study.upper() if len(study) <= 3 else study[0].upper() + study[1:]
        if (r := re.search(r"(?:\bbecause|\bto rule out|\br/o|\bquery|\bfor (?:suspected|possible|query|\?)|\?)\s*(.+)$", text, re.I)):
            f["reason"] = r.group(1).strip(" .")
    elif intent == "beds":
        if (m := _WARD.search(text)):
            w = m.group(1)
            f["ward"] = {"icu": "ICU", "isolation": "Isolation", "resus": "Resus"}.get(w.lower(), "Ward " + w[4:].strip().upper())
    elif intent in {"task", "discharge"}:
        f["title"] = text.strip(" .")[:160]
    return f


def find_patient_ref(text: str) -> str | None:
    if (m := _MRN.search(text)):
        return m.group(0).upper()
    return None  # names are matched against the patient list by the router


# ---------------------------------------------------------------- DeepSeek
def _system(drugs: list[str]) -> str:
    from app.hospital import ROLES

    lines = "\n".join(f"- {i.key}: {i.hint}" for i in INTENTS.values())
    roles = ", ".join(r.role for r in ROLES if r.role != "admin")
    return f"""You are the intent router for HEAL, a hospital coordination layer. You only classify and extract.
You never answer the clinician, never give medical advice, and never pick doses, levels or diagnoses.

Intents:
{lines}

Formulary drugs (medication.drug must be one of these, spelled exactly, or null): {", ".join(drugs)}

Return JSON only:
{{"intents": [{{"intent": "<key>", "text": "<the part of the message it came from, verbatim>",
  "confidence": <0..1, your honest probability>, "patient_ref": "<name, MRN or bed the clinician used, else null>",
  "fields": {{...}}}}], "clarifying_question": "<only if nothing can be routed, else null>"}}

fields by intent:
- new_case: full_name, age (integer years), sex ("M"/"F"/"X"), chief_complaint, weight_kg, allergies (list)
- imaging: study (e.g. "CT head"), reason
- medication: drug
- precision: drug (the medicine named, any spelling, or leave out)
- beds: ward (e.g. "Ward 3A", "ICU") or null
- task / discharge: title (short imperative), role for who should do it, one of: {roles}
Rules: split bundled requests into separate intents in the order written; one problem is one intent. Never drop a
request: anything asked for that fits no other intent (an admission, a referral, a call) is its own task. Only use
fields the clinician actually said: leave a field out rather than guess it. Anything that would act on a patient
or a machine (surgery, procedures, giving a drug, changing a device) is out_of_scope."""


def llm_classify(text: str, drugs: list[str], context: str) -> Classified | None:
    raw = get_llm().complete_json(_system(drugs), f"{context}\n\nMessage: {text}" if context else text)
    if not raw or not isinstance(raw.get("intents"), list):
        return None
    out: list[Guess] = []
    for g in raw["intents"]:
        key = g.get("intent")
        if key not in INTENTS:
            log.warning("dropping unknown intent %r", key)
            continue
        fields = {k: v for k, v in (g.get("fields") or {}).items() if v not in (None, "", [])}
        if key == "medication" and fields.get("drug"):
            match = next((d for d in drugs if d.lower() == str(fields["drug"]).lower()), None)
            fields["drug"] = match or fields["drug"]
            fields["in_formulary"] = match is not None
        if key == "new_case" and "age" in fields:
            try:
                fields["age"] = int(fields["age"])
            except (TypeError, ValueError):
                fields.pop("age")
        try:
            conf = max(0.0, min(1.0, float(g.get("confidence", 0.5))))
        except (TypeError, ValueError):
            conf = 0.5
        out.append(Guess(key, str(g.get("text") or text), round(conf, 2), fields, g.get("patient_ref") or None, "deepseek"))
    # The safety guard does not depend on the model: a keyword hit always marks it out of scope.
    for g in out:
        if _scores(g.text, []).get("out_of_scope"):
            g.intent, g.confidence = "out_of_scope", 0.95
        elif g.intent == "medication" and safety_question(g.text, drugs):
            g.intent, g.fields = "precision", extract("precision", g.text, drugs)
    q = raw.get("clarifying_question") if not out else None
    return Classified(out, "deepseek", q if isinstance(q, str) else None)


def classify(text: str, drugs: list[str], context: str = "") -> Classified:
    quick = keyword_classify(text, drugs)
    if quick.guesses and quick.guesses[0].intent == "message":
        quick.classifier = "keyword fast path"
        return quick  # the person checks who it goes to in the chat before it is sent
    complete = all(all(f in g.fields for f in INTENTS[g.intent].required) for g in quick.guesses)
    if quick.guesses and complete and all(g.sure and g.confidence >= FAST_PATH for g in quick.guesses):
        quick.classifier = "keyword fast path"
        return quick
    try:
        smart = llm_classify(text, drugs, context)
    except Exception as exc:  # noqa: BLE001
        log.warning("LLM classifier failed: %s", exc)
        smart = None
    if smart is None:
        return quick
    # Keep anything the regexes found that the model left out.
    for g in smart.guesses:
        same = _counterpart(g, quick.guesses, smart.guesses)
        if same:
            g.fields = {**same.fields, **g.fields}
            g.patient_ref = g.patient_ref or same.patient_ref
    # A whole request the model left out still runs.
    if smart.guesses:
        covered = _words(" ".join(g.text for g in smart.guesses))
        smart.guesses += [q for q in quick.guesses if q.confidence >= 0.75 and not any(g.intent == q.intent for g in smart.guesses)
                          and len(_words(q.text) & covered) * 2 < len(_words(q.text))]
    return smart


def _words(text: str) -> set[str]:
    return set(re.findall(r"[a-z0-9]{3,}", text.lower())) - {"the", "and", "for", "him", "her", "please", "patient"}


def _counterpart(g: Guess, quick: list[Guess], smart: list[Guess]) -> Guess | None:
    """The keyword guess for the same request. With two of a kind, only one whose words overlap, so that the second
    medicine or task never inherits the first one's details."""
    same = [q for q in quick if q.intent == g.intent]
    if len(same) <= 1 and sum(s.intent == g.intent for s in smart) == 1:
        return same[0] if same else None
    mine = _words(g.text)
    best = max(same, key=lambda q: len(_words(q.text) & mine), default=None)
    if best is None or len(_words(best.text) & mine) * 2 <= max(len(mine), len(_words(best.text))):
        return None
    return best
