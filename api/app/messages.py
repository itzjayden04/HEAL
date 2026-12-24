"""Staff messages: an inbox for the hospital only, with four kinds of channel and a priority on every message.

Channels
  general     a broadcast everyone sees. Only the administrator and leads may post here.
  department  everyone working in one department (the department of the work type they signed in with).
  personnel   one person: a direct message.
  group       the members of a message group (a resus team, the bed-flow huddle, a group anyone makes).

Priority decides the default order (critical first), and every list can be sorted, filtered and searched instead.
HEAL itself can post too (sender_username None), for example when Liaison sends a message for someone.
"""

from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.models import Message, MessageGroup, MessageState, Patient, User

CHANNELS = ("general", "department", "personnel", "group")
PRIORITIES = ("critical", "urgent", "normal", "low")
RANK = {p: i for i, p in enumerate(PRIORITIES)}
# Who may broadcast to everyone. Everyone else posts to departments, people and groups.
BROADCASTERS = {"admin", "nurse_manager", "bed_manager", "quality", "infection_control", "biomedical"}


def dept_of(role: str) -> str:
    from app.hospital import ROLE_BY_NAME

    r = ROLE_BY_NAME.get(role)
    return r.dept if r else role


def dept_label(dept: str) -> str:
    from app.hospital import ROLES

    names = sorted({r.label for r in ROLES if r.dept == dept})
    special = {"ed": "Emergency", "ward": "Wards", "icu": "Intensive care", "obgyn": "Obstetrics", "radiology": "Radiology",
               "admin": "Administration", "ot": "Theatres", "nursing": "Nursing office", "bed_management": "Bed management",
               "medicine": "Medicine", "surgery": "Surgery", "orthopaedics": "Orthopaedics", "paediatrics": "Paediatrics",
               "anaesthesia": "Anaesthesia", "psychiatry": "Psychiatry", "opd": "Outpatients", "dialysis": "Dialysis",
               "lab": "Laboratory", "pathology": "Pathology", "blood_bank": "Blood bank", "pharmacy": "Pharmacy",
               "physio": "Physiotherapy", "occ_therapy": "Occupational therapy", "dietetics": "Dietetics",
               "social_work": "Social work", "records": "Medical records", "billing": "Billing", "porter": "Porters",
               "housekeeping": "Housekeeping", "cssd": "Sterile services", "infection_control": "Infection control",
               "biomed": "Biomedical engineering", "quality": "Quality and safety", "ems": "Ambulance dispatch",
               "stores": "Stores", "food_services": "Food services", "reception": "Reception"}
    return special.get(dept) or (names[0] if names else dept.replace("_", " ").title())


def departments() -> list[dict]:
    from app.hospital import ROLES

    seen: dict[str, dict] = {}
    for r in ROLES:
        seen.setdefault(r.dept, {"key": r.dept, "label": dept_label(r.dept), "roles": []})["roles"].append(r.role)
    return sorted(seen.values(), key=lambda d: d["label"])


def my_groups(db: Session, username: str) -> list[MessageGroup]:
    return list(db.scalars(select(MessageGroup).where(MessageGroup.members.any(username)).order_by(MessageGroup.name)))


def _visible(db: Session, username: str, role: str):
    """SQL condition: the top-level messages this person can see while working as `role`."""
    groups = [str(g.id) for g in my_groups(db, username)]
    return or_(
        Message.channel == "general",
        (Message.channel == "department") & (Message.target == dept_of(role)),
        (Message.channel == "personnel") & (Message.target == username),
        (Message.channel == "group") & Message.target.in_(groups or ["-"]),
        Message.sender_username == username,
    )


def can_see(db: Session, m: Message, username: str, role: str) -> bool:
    return db.scalar(select(func.count()).select_from(Message).where(Message.id == m.id, _visible(db, username, role))) == 1


def _where_and_who(db: Session, msgs: list[Message]) -> tuple[dict[int, str], dict[int, Patient]]:
    """Each message's channel name and patient, looked up together: the inbox is polled, so not one query per message."""
    def by(model, key, wanted):
        return {getattr(x, key.key): x for x in db.scalars(select(model).where(key.in_(wanted)))} if wanted else {}

    users = by(User, User.username, {m.target for m in msgs if m.channel == "personnel" and m.target})
    groups = by(MessageGroup, MessageGroup.id, {int(m.target) for m in msgs if m.channel == "group" and (m.target or "").isdigit()})
    where = {}
    for m in msgs:
        if m.channel == "group":
            g = groups.get(int(m.target)) if (m.target or "").isdigit() else None
            where[m.id] = g.name if g else "Group"
        elif m.channel == "personnel":
            u = users.get(m.target)
            where[m.id] = u.display_name if u else (m.target or "")
        else:
            where[m.id] = "Everyone" if m.channel == "general" else dept_label(m.target or "")
    return where, by(Patient, Patient.id, {m.patient_id for m in msgs if m.patient_id})


def where_label(db: Session, m: Message) -> str:
    return _where_and_who(db, [m])[0][m.id]


def _row(m: Message, state: MessageState | None, replies: int, last: Message | None, me: str, where: str, patient: Patient | None) -> dict:
    last_by = last.sender_username if last is not None else m.sender_username
    unread = last_by != me and (state is None or state.read_at is None or state.read_at < m.last_activity_at)
    return {
        "id": m.id, "channel": m.channel, "target": m.target, "where": where, "subject": m.subject,
        "body": m.body, "snippet": (last.body if last is not None else m.body)[:160], "priority": m.priority,
        "sender": m.sender_name, "sender_username": m.sender_username, "sender_role": m.sender_role,
        "last_sender": last.sender_name if last is not None else m.sender_name,
        "created_at": m.created_at, "last_activity_at": m.last_activity_at, "replies": replies,
        "unread": unread, "starred": bool(state and state.starred), "archived": bool(state and state.archived),
        "mine": m.sender_username == me,
        "patient": {"id": patient.id, "name": patient.full_name, "mrn": patient.mrn} if patient else None,
    }


def inbox(db: Session, username: str, role: str, *, box: str = "inbox", q: str = "", sort: str = "priority",
          priority: str = "", limit: int = 200) -> list[dict]:
    stmt = select(Message).where(Message.parent_id.is_(None), _visible(db, username, role))
    if box in CHANNELS:
        stmt = stmt.where(Message.channel == box)
    elif box.startswith("group:"):
        stmt = stmt.where(Message.channel == "group", Message.target == box.split(":", 1)[1])
    elif box == "sent":
        stmt = stmt.where(Message.sender_username == username)
    if priority in PRIORITIES:
        stmt = stmt.where(Message.priority == priority)
    msgs = list(db.scalars(stmt.order_by(Message.last_activity_at.desc()).limit(500)))
    if not msgs:
        return []
    ids = [m.id for m in msgs]
    states = {s.message_id: s for s in db.scalars(select(MessageState).where(
        MessageState.username == username, MessageState.message_id.in_(ids)))}
    counts = dict(db.execute(select(Message.parent_id, func.count()).where(Message.parent_id.in_(ids))
                             .group_by(Message.parent_id)).all())
    lasts: dict[int, Message] = {}
    for r in db.scalars(select(Message).where(Message.parent_id.in_(ids)).order_by(Message.id)):
        lasts[r.parent_id] = r
    where, patients = _where_and_who(db, msgs)
    rows = [_row(m, states.get(m.id), counts.get(m.id, 0), lasts.get(m.id), username, where[m.id], patients.get(m.patient_id)) for m in msgs]

    if box == "starred":
        rows = [r for r in rows if r["starred"]]
    elif box == "archived":
        rows = [r for r in rows if r["archived"]]
    elif box != "sent":
        rows = [r for r in rows if not r["archived"]]
    if box == "unread":
        rows = [r for r in rows if r["unread"]]
    if q.strip():
        words = q.lower().split()
        def hay(r):
            return " ".join(str(x) for x in (r["subject"], r["body"], r["snippet"], r["sender"], r["where"],
                                              (r["patient"] or {}).get("name", ""), (r["patient"] or {}).get("mrn", ""))).lower()
        rows = [r for r in rows if all(w in hay(r) for w in words)]

    ts = lambda r: r["last_activity_at"].timestamp() if r["last_activity_at"] else 0  # noqa: E731
    if sort == "newest":
        rows.sort(key=lambda r: -ts(r))
    elif sort == "oldest":
        rows.sort(key=ts)
    elif sort == "sender":
        rows.sort(key=lambda r: (r["sender"].lower(), -ts(r)))
    elif sort == "unread":
        rows.sort(key=lambda r: (not r["unread"], -ts(r)))
    else:  # priority: critical first; inside a level, unread first, then newest
        rows.sort(key=lambda r: (RANK.get(r["priority"], 2), not r["unread"], -ts(r)))
    return rows[:limit]


def summary(db: Session, username: str, role: str) -> dict:
    rows = inbox(db, username, role, limit=1000)
    unread = [r for r in rows if r["unread"]]
    by: dict[str, int] = {c: 0 for c in CHANNELS}
    groups: dict[str, int] = {}
    for r in unread:
        by[r["channel"]] += 1
        if r["channel"] == "group":
            groups[r["target"]] = groups.get(r["target"], 0) + 1
    return {
        "unread": len(unread), "critical": sum(1 for r in unread if r["priority"] == "critical"),
        "channels": by, "groups": groups, "starred": sum(1 for r in rows if r["starred"]),
        "can_broadcast": role in BROADCASTERS, "department": {"key": dept_of(role), "label": dept_label(dept_of(role))},
    }


def thread(db: Session, m: Message, username: str) -> dict:
    replies = list(db.scalars(select(Message).where(Message.parent_id == m.id).order_by(Message.id)))
    state = db.get(MessageState, (m.id, username))
    where, patients = _where_and_who(db, [m])
    row = _row(m, state, len(replies), replies[-1] if replies else None, username, where[m.id], patients.get(m.patient_id))
    row["messages"] = [{"id": x.id, "sender": x.sender_name, "sender_username": x.sender_username, "sender_role": x.sender_role,
                        "body": x.body, "card": x.card, "created_at": x.created_at, "mine": x.sender_username == username}
                       for x in [m, *replies]]
    return row


# ---------------------------------------------------------------- chats
# The same messages, read as conversations: everything between two people, or in one team, in one column. A chat is not
# stored anywhere. Its key says who is in it: "p:<username>", "d:<department>", "g:<group id>" or "all".
def _chat_key(m: Message, me: str) -> str:
    if m.channel == "personnel":
        return f"p:{m.sender_username if m.target == me and m.sender_username else m.target}"
    return "all" if m.channel == "general" else f"{m.channel[0]}:{m.target}"


def _chat_messages(db: Session, username: str, role: str) -> dict[str, list[Message]]:
    tops = list(db.scalars(select(Message).where(Message.parent_id.is_(None), _visible(db, username, role))
                           .order_by(Message.last_activity_at.desc()).limit(500)))
    keys = {m.id: _chat_key(m, username) for m in tops}
    replies = db.scalars(select(Message).where(Message.parent_id.in_(keys))) if keys else []
    chats: dict[str, list[Message]] = {}
    for m in [*tops, *replies]:
        chats.setdefault(keys[m.parent_id or m.id], []).append(m)
    for ms in chats.values():
        ms.sort(key=lambda m: m.id)
    return chats


def _reads(db: Session, username: str, ids: list[int]) -> dict[int, datetime | None]:
    return dict(db.execute(select(MessageState.message_id, MessageState.read_at).where(
        MessageState.username == username, MessageState.message_id.in_(ids))).all()) if ids else {}


def chats(db: Session, username: str, role: str) -> list[dict]:
    """One line per conversation, newest first: who it is with, the last thing said, and how many are unread."""
    all_ = _chat_messages(db, username, role)
    reads = _reads(db, username, [m.id for ms in all_.values() for m in ms if m.parent_id is None])
    out = []
    for key, ms in all_.items():
        last = ms[-1]
        unread = [m for m in ms if m.sender_username != username
                  and ((seen := reads.get(m.parent_id or m.id)) is None or seen < m.created_at)]
        out.append({"key": key, "last": last.body or last.subject, "last_by": last.sender_name,
                    "mine": last.sender_username == username, "at": last.created_at, "unread": len(unread),
                    "critical": any(m.priority == "critical" for m in unread)})
    return sorted(out, key=lambda c: c["at"], reverse=True)


def chat(db: Session, username: str, role: str, key: str) -> list[dict]:
    """One conversation, oldest first. Opening it marks its threads read."""
    ms = _chat_messages(db, username, role).get(key, [])
    _, patients = _where_and_who(db, ms)
    seen: set[int] = set()
    out = []
    for m in ms:
        p = patients.get(m.patient_id)
        out.append({"id": m.id, "sender": m.sender_name, "sender_username": m.sender_username, "sender_role": m.sender_role,
                    "subject": m.subject if m.parent_id is None else None, "body": m.body, "priority": m.priority,
                    "card": m.card, "created_at": m.created_at, "mine": m.sender_username == username,
                    "patient": {"id": p.id, "name": p.full_name, "mrn": p.mrn} if p and m.parent_id is None else None})
        seen.add(m.parent_id or m.id)
    for i in seen:
        set_state(db, i, username, read=True)
    return out


def set_state(db: Session, message_id: int, username: str, **changes) -> MessageState:
    s = db.get(MessageState, (message_id, username))
    if s is None:
        s = MessageState(message_id=message_id, username=username)
        db.add(s)
    if "read" in changes and changes["read"] is not None:
        s.read_at = datetime.now(timezone.utc) if changes["read"] else None
    for k in ("starred", "archived"):
        if changes.get(k) is not None:
            setattr(s, k, bool(changes[k]))
    return s


def post(db: Session, *, channel: str, target: str | None, subject: str, body: str, priority: str = "normal",
         sender: User | None, sender_role: str | None, patient_id: int | None = None, parent: Message | None = None,
         card: dict | None = None) -> Message:
    """Send a message. Checks the channel and target, never the person's right to broadcast (the router does that)."""
    if parent is not None:
        channel, target, priority, subject = parent.channel, parent.target, parent.priority, parent.subject
        if channel == "personnel" and sender is not None and parent.target == sender.username:
            target = parent.sender_username  # a reply to a direct message goes back to whoever sent it
    if channel not in CHANNELS:
        raise ValueError(f"Unknown channel {channel}")
    if priority not in PRIORITIES:
        raise ValueError(f"Priority must be one of {', '.join(PRIORITIES)}")
    if channel == "general":
        target = None
    elif channel == "department":
        if target not in {d["key"] for d in departments()}:
            raise ValueError("Pick a department")
    elif channel == "personnel":
        if not db.scalar(select(User).where(User.username == target)):
            raise ValueError("Pick a person")
    elif channel == "group":
        g = db.get(MessageGroup, int(target)) if (target or "").isdigit() else None
        if g is None:
            raise ValueError("Pick a group")
        if sender is not None and sender.username not in g.members:
            raise ValueError(f"You aren't in {g.name}")
    now = datetime.now(timezone.utc)
    m = Message(channel=channel, target=target, parent_id=parent.id if parent else None,
                sender_username=sender.username if sender else None,
                sender_name=sender.display_name if sender else "HEAL", sender_role=sender_role,
                subject=subject.strip()[:200] or "(no subject)", body=body.strip(), priority=priority,
                patient_id=patient_id if parent is None else parent.patient_id, card=card, last_activity_at=now)
    db.add(m)
    if parent is not None:
        parent.last_activity_at = now
    db.flush()
    if sender is not None:  # your own message is read
        set_state(db, parent.id if parent else m.id, sender.username, read=True)
    return m


# ---------------------------------------------------------------- first start
GROUPS = [
    ("Resuscitation team", "Code blue and peri-arrest calls", "emergency",
     ["ed_physician", "ed_nurse", "intensivist", "icu_nurse", "anaesthetist", "pharmacist"]),
    ("Bed flow huddle", "Admissions, discharges and beds, several times a day", "bed",
     ["bed_manager", "ward_nurse", "ed_nurse", "nurse_manager", "porter", "housekeeping", "reception"]),
    ("Sepsis watch", "Patients on the sepsis pathway", "coronavirus",
     ["ed_physician", "physician", "ward_nurse", "pharmacist", "lab_tech", "infection_control"]),
    ("Theatre list", "Today's operating list and changes", "surgical",
     ["surgeon", "orthopaedic", "anaesthetist", "ot_nurse", "cssd", "porter"]),
]


def ensure_defaults(db: Session) -> int:
    """Default groups and a few first messages, once. Nothing is touched after the first start."""
    made = 0
    users = {u.username: u for u in db.scalars(select(User))}
    if not db.scalar(select(func.count()).select_from(MessageGroup)):
        for name, desc, icon, members in GROUPS:
            db.add(MessageGroup(name=name, description=desc, icon=icon, members=[m for m in members if m in users],
                                created_by="admin"))
        db.flush()
    if db.scalar(select(func.count()).select_from(Message)):
        db.commit()
        return 0
    groups = {g.name: g for g in db.scalars(select(MessageGroup))}

    def say(sender: str, channel: str, target: str | None, subject: str, body: str, priority: str = "normal"):
        nonlocal made
        u = users.get(sender)
        post(db, channel=channel, target=target, subject=subject, body=body, priority=priority, sender=u,
             sender_role=u.role if u else None)
        made += 1

    say("admin", "general", None, "Welcome to HEAL messages",
        "General is for announcements to everyone. Department reaches your whole team, Personnel is one person, and "
        "Groups are for teams that cross departments. Mark anything time-critical as Critical so it rises to the top.", "low")
    say("biomedical", "general", None, "CT scanner 2 down for planned maintenance 14:00 to 16:00",
        "Please send CT requests to scanner 1 during this window. Radiology will triage the list.", "urgent")
    say("infection_control", "general", None, "Hand hygiene audit this week",
        "Audits run on all wards until Friday. Thank you for keeping alcohol rub at every bed space.", "normal")
    say("bed_manager", "department", "ed", "Two ward beds free after the 11:00 discharges",
        "Medical ward 3A expects two beds by noon. Flag your admissions in the bed board so we can match them.", "urgent")
    say("pharmacist", "department", "ward", "Ceftriaxone stock",
        "Ceftriaxone 1 g vials are low until tomorrow's delivery. Please check with pharmacy before ordering more than one dose.")
    if "Resuscitation team" in groups:
        say("ed_physician", "group", str(groups["Resuscitation team"].id), "Resus bay 1 checked",
            "Defibrillator, suction and airway trolley checked for this shift.", "low")
    if "Bed flow huddle" in groups:
        say("bed_manager", "group", str(groups["Bed flow huddle"].id), "Huddle at 10:30",
            "Short huddle at the bed board. Bring your expected discharges.", "normal")
    db.commit()
    return made
