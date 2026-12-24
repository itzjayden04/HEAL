"""The shift planner: who works which day or night, and how many each team needs.

People plan it. HEAL only counts, and refuses a plan that breaks a rest rule. Two shifts a day: day 08:00 to 20:00 and
night 20:00 to 08:00, twelve hours each. Dates are the hospital's own calendar days, so there is no time zone here.
"""

from datetime import date, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.hospital import ROLES
from app.models import Shift, ShiftNeed, User

KINDS = ("day", "night")
HOURS = 12
WEEK_HOURS = 48  # past this a person may still be added, but only when the planner says so
GROUP_OF = {r.role: r.group for r in ROLES if r.role != "admin"}
# How many each team needs until an administrator changes it.
NEEDS = {"Doctors": (3, 2), "Nursing": (2, 2), "Diagnostics": (2, 1), "Pharmacy and allied health": (2, 1), "Operations": (5, 2)}
GROUPS = [g for g in NEEDS if g in GROUP_OF.values()] + sorted({g for g in GROUP_OF.values()} - set(NEEDS))


def monday(d: date) -> date:
    return d - timedelta(days=d.weekday())


def needs(db: Session) -> dict[tuple[str, str], int]:
    out = {(g, k): NEEDS.get(g, (1, 1))[i] for g in GROUPS for i, k in enumerate(KINDS)}
    out.update({(n.team, n.kind): n.need for n in db.scalars(select(ShiftNeed))})
    return out


def _by_person(shifts) -> dict[int, dict[date, str]]:
    out: dict[int, dict[date, str]] = {}
    for s in shifts:
        out.setdefault(s.user_id, {})[s.day] = s.kind
    return out


def problem(mine: dict[date, str], day: date, kind: str) -> tuple[str | None, bool]:
    """Why this person should not take this shift, and whether the planner may add them anyway."""
    if day in mine:
        return f"Already on the {mine[day]} shift", False
    if kind == "day" and mine.get(day - timedelta(days=1)) == "night":
        return "Finishes a night shift that morning", False
    if kind == "night" and mine.get(day + timedelta(days=1)) == "day":
        return "Works the next morning", False
    start = monday(day)
    hours = HOURS * sum(1 for d in mine if start <= d < start + timedelta(days=7))
    if hours + HOURS > WEEK_HOURS:
        return f"Already {hours} hours that week", True
    return None, True


def week(db: Session, start: date) -> dict:
    start = monday(start)
    end = start + timedelta(days=7)
    # One day either side, so the rest rules see the night before Monday and the morning after Sunday.
    rows = db.scalars(select(Shift).where(Shift.day >= start - timedelta(days=1), Shift.day <= end)).all()
    mine = _by_person(rows)
    people = [u for u in db.scalars(select(User).where(User.active).order_by(User.display_name)) if u.role in GROUP_OF]
    hours = {u.id: HOURS * sum(1 for d in mine.get(u.id, {}) if start <= d < end) for u in people}
    want = needs(db)
    active = {u.id for u in people}
    cells = []
    for i in range(7):
        d = start + timedelta(days=i)
        for k in KINDS:
            for g in GROUPS:
                team = [u for u in people if GROUP_OF[u.role] == g]
                on = [u.id for u in team if mine.get(u.id, {}).get(d) == k]
                free = []
                for u in team:
                    if u.id in on:
                        continue
                    why, may = problem(mine.get(u.id, {}), d, k)
                    free.append({"id": u.id, "why": why, "may": may})
                free.sort(key=lambda f: (f["why"] is not None, not f["may"], hours[f["id"]]))
                cells.append({"day": d, "kind": k, "team": g, "need": want[(g, k)], "on": on, "free": free})
    return {"start": start, "teams": GROUPS, "week_hours": WEEK_HOURS, "planned": any(start <= s.day < end and s.user_id in active for s in rows),
            "people": [{"id": u.id, "name": u.display_name, "role": u.role, "team": GROUP_OF[u.role], "hours": hours[u.id]} for u in people],
            "cells": cells}


def _greedy(people: list[User], mine: dict[int, dict[date, str]], start: date, want: dict, by: str) -> list[Shift]:
    """Fill one week fairly: fewest hours first, never against a rest rule. What cannot be filled stays open."""
    out = []
    for i in range(7):
        d = start + timedelta(days=i)
        for k in KINDS:
            for g in GROUPS:
                team = [u for u in people if GROUP_OF[u.role] == g and problem(mine.get(u.id, {}), d, k)[0] is None]
                clinic = k == "day" and i in (0, 1, 3, 4)  # clinic days: four, so the clinic doctor stays within 48 hours
                team.sort(key=lambda u: ((0 if clinic else 2) if u.role == "clinic_doctor" else 1, len([x for x in mine.get(u.id, {}) if x >= start]),
                                         max(mine.get(u.id, {date.min: k})), (u.id + i) % 7))
                # The sample leaves a shift open here and there: a planner with no gaps shows nothing worth doing.
                gap = (d.toordinal() * 5 + GROUPS.index(g) * 3 + (k == "night") * 4) % 9 == 0
                for u in team[: max(1, want[(g, k)] - gap)]:
                    mine.setdefault(u.id, {})[d] = k
                    out.append(Shift(user_id=u.id, day=d, kind=k, created_by=by))
    return out


def ensure_demo(db: Session, today: date | None = None, weeks: int = 5) -> int:
    """A sample rota for the demo accounts, once. Nothing is touched after the first start."""
    if db.scalar(select(func.count()).select_from(Shift)):
        return 0
    people = [u for u in db.scalars(select(User).where(User.active).order_by(User.id)) if u.role in GROUP_OF]
    start, mine, want, n = monday(today or date.today()) - timedelta(days=7), {}, needs(db), 0
    for w in range(weeks + 1):
        rows = _greedy(people, mine, start + timedelta(days=7 * w), want, "sample")
        db.add_all(rows)
        n += len(rows)
    db.commit()
    return n
