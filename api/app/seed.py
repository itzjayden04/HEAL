"""Seed HEAL with synthetic demo data.

    python -m app.seed            # create tables and seed (refuses if already seeded)
    python -m app.seed --reset    # drop everything, recreate, seed
    python -m app.seed --if-empty # seed only when empty (safe for Railway pre-deploy)

All people are fictional. Dosing rules are simplified for the demo and are
NOT for clinical use.
"""

import argparse
import random
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import func, select

from app import hospital
from app.db import Base, SessionLocal, engine, init_db
from app.models import (
    Agent,
    AuditLog,
    Bed,
    Encounter,
    FormularyDrug,
    Patient,
    Task,
)

RNG = random.Random(42)  # deterministic seed so every teammate gets the same data

# ---------------------------------------------------------------- patients
PATIENTS = [
    # name, sex, dob, weight, egfr, allergies
    ("Aiman Rahman", "M", date(1968, 3, 14), 78, 72, ["penicillin"]),
    ("Siti Nurhaliza Ahmad", "F", date(1985, 7, 2), 61, 95, []),
    ("Tan Wei Ming", "M", date(1952, 11, 23), 70, 28, ["nsaid"]),
    ("Priya Subramaniam", "F", date(1990, 1, 9), 55, 110, ["sulfa"]),
    ("Lim Mei Ling", "F", date(1977, 5, 30), 66, 88, []),
    ("Muhammad Hafiz Ismail", "M", date(2001, 9, 17), 82, 120, []),
    ("Rajesh Kumar", "M", date(1960, 12, 5), 91, 45, []),
    ("Nurul Aina Zulkifli", "F", date(1995, 4, 21), 52, 105, ["penicillin"]),
    ("Chong Kah Wai", "M", date(1944, 8, 11), 58, 22, []),
    ("Farah Diyana Yusof", "F", date(1982, 2, 27), 74, 90, ["codeine"]),
    ("Arjun Nair", "M", date(1973, 6, 6), 85, 67, []),
    ("Wong Siew Lan", "F", date(1958, 10, 19), 60, 52, ["nsaid"]),
    ("Amirul Hakim", "M", date(2010, 3, 3), 38, 115, []),
    ("Kavitha Ramasamy", "F", date(1966, 12, 12), 69, 58, []),
    ("Goh Boon Huat", "M", date(1939, 1, 30), 63, 18, ["penicillin"]),
    ("Aisyah Kamal", "F", date(1999, 8, 8), 57, 118, []),
    ("Daniel Lee Jun Hao", "M", date(1988, 4, 15), 76, 99, []),
    ("Mariam Abdullah", "F", date(1950, 6, 25), 72, 35, ["sulfa"]),
    ("Suresh Pillai", "M", date(1979, 9, 1), 88, 80, []),
    ("Ong Pei Shan", "F", date(1993, 11, 4), 49, 102, []),
]

# ---------------------------------------------------------------- formulary
# name, class, route, frequency, dose_per_kg, fixed, max_single, max_daily,
# renal_thr, renal_factor, round_to, allergy_group
FORMULARY = [
    ("Paracetamol IV", "Analgesic", "IV", "every 6 h", 15, None, 1000, 4000, 30, 0.75, 50, None),
    ("Paracetamol PO", "Analgesic", "PO", "every 6 h", None, 1000, 1000, 4000, None, None, 500, None),
    ("Ibuprofen", "NSAID", "PO", "every 8 h", None, 400, 400, 1200, 30, 0, 200, "nsaid"),
    ("Diclofenac", "NSAID", "PO", "every 8 h", None, 50, 50, 150, 30, 0, 25, "nsaid"),
    ("Morphine IV", "Opioid", "IV", "every 4 h PRN", 0.1, None, 10, None, 30, 0.5, 0.5, None),
    ("Tramadol", "Opioid", "PO", "every 6 h PRN", None, 50, 100, 400, 30, 0.5, 25, None),
    ("Codeine", "Opioid", "PO", "every 6 h PRN", None, 30, 60, 240, 30, 0, 15, "codeine"),
    ("Ondansetron", "Antiemetic", "IV", "every 8 h PRN", 0.15, None, 8, 24, None, None, 1, None),
    ("Metoclopramide", "Antiemetic", "IV", "every 8 h PRN", None, 10, 10, 30, 30, 0.5, 5, None),
    ("Amoxicillin", "Penicillin", "PO", "every 8 h", None, 500, 1000, 3000, 30, 0.5, 250, "penicillin"),
    ("Amoxicillin-clavulanate", "Penicillin", "IV", "every 8 h", None, 1200, 1200, 3600, 30, 0.5, 600, "penicillin"),
    ("Piperacillin-tazobactam", "Penicillin", "IV", "every 8 h", None, 4500, 4500, 13500, 40, 0.75, 2250, "penicillin"),
    ("Ceftriaxone", "Cephalosporin", "IV", "every 24 h", None, 2000, 2000, 4000, None, None, 500, None),
    ("Cefuroxime", "Cephalosporin", "IV", "every 8 h", None, 1500, 1500, 4500, 20, 0.5, 750, None),
    ("Azithromycin", "Macrolide", "PO", "every 24 h", None, 500, 500, 500, None, None, 250, None),
    ("Clarithromycin", "Macrolide", "PO", "every 12 h", None, 500, 500, 1000, 30, 0.5, 250, None),
    ("Doxycycline", "Tetracycline", "PO", "every 12 h", None, 100, 100, 200, None, None, 100, None),
    ("Metronidazole", "Nitroimidazole", "IV", "every 8 h", None, 500, 500, 1500, None, None, 250, None),
    ("Co-trimoxazole", "Sulfonamide", "PO", "every 12 h", None, 960, 960, 1920, 30, 0.5, 480, "sulfa"),
    ("Vancomycin", "Glycopeptide", "IV", "every 12 h", 15, None, 2000, 4000, 50, 0.5, 250, None),
    ("Gentamicin", "Aminoglycoside", "IV", "every 24 h", 5, None, 500, 500, 40, 0, 20, None),
    ("Enoxaparin", "Anticoagulant", "SC", "every 24 h", 1, None, 100, 200, 30, 0.5, 10, None),
    ("Heparin bolus", "Anticoagulant", "IV", "once", 80, None, 5000, None, None, None, 100, None),
    ("Aspirin", "Antiplatelet", "PO", "once (loading)", None, 300, 300, 300, None, None, 100, "nsaid"),
    ("Clopidogrel", "Antiplatelet", "PO", "once (loading)", None, 300, 300, 300, None, None, 75, None),
    ("Furosemide IV", "Loop diuretic", "IV", "every 12 h", None, 40, 80, 160, None, None, 20, "sulfa"),
    ("Salbutamol neb", "Bronchodilator", "INH", "every 4 h PRN", None, 5, 5, 30, None, None, 2.5, None),
    ("Hydrocortisone", "Corticosteroid", "IV", "every 6 h", None, 100, 100, 400, None, None, 50, None),
    ("Omeprazole", "PPI", "IV", "every 24 h", None, 40, 40, 80, None, None, 20, None),
    ("Metformin", "Biguanide", "PO", "every 12 h", None, 500, 1000, 2000, 30, 0, 500, None),
    ("Insulin (sliding scale)", "Insulin", "SC", "per glucose", 0.1, None, 10, None, 30, 0.75, 1, None),
    ("Adrenaline (anaphylaxis)", "Sympathomimetic", "IM", "once, repeat in 5 min", 0.01, None, 0.5, None, None, None, 0.05, None),
]

# ---------------------------------------------------------------- beds
WARDS = [
    ("ED Resus", "resus", 4, "RES"),
    ("ED Cubicles", "general", 10, "ED"),
    ("Ward 3A", "general", 12, "3A"),
    ("Ward 3B", "general", 12, "3B"),
    ("ICU", "icu", 6, "ICU"),
    ("Isolation", "isolation", 4, "ISO"),
]

# Tools, agents and work types live in app/hospital.py and are synced on every start.


WARD_REASONS = [
    "Community-acquired pneumonia", "Cellulitis of left leg", "Heart failure exacerbation", "Pyelonephritis",
    "COPD exacerbation", "Post-op day 2, bowel resection", "Diabetic foot infection",
]


def vitals_for(level: int) -> dict:
    """Plausible vitals for a triage level. Lower level = sicker."""
    sick = (5 - level) / 4  # 0 (well) .. 1 (resus)
    return {
        "hr": round(78 + sick * 45 + RNG.uniform(-6, 6)),
        "sbp": round(128 - sick * 38 + RNG.uniform(-8, 8)),
        "dbp": round(80 - sick * 22 + RNG.uniform(-5, 5)),
        "rr": round(15 + sick * 11 + RNG.uniform(-2, 2)),
        "spo2": round(98 - sick * 8 + RNG.uniform(-1, 1)),
        "temp": round(36.8 + sick * 1.6 + RNG.uniform(-0.3, 0.3), 1),
        "pain": max(0, min(10, round(2 + sick * 6 + RNG.uniform(-1, 1)))),
        "gcs": 15 if level > 2 else 15 - RNG.randint(0, 2),
    }

COMPLAINTS = [
    ("Chest pain radiating to left arm", 2), ("Fever and productive cough for 3 days", 3),
    ("Fall at home, head injury, on warfarin", 2), ("Abdominal pain right lower quadrant", 3),
    ("Shortness of breath, known asthma", 2), ("Laceration to forearm", 4),
    ("Vomiting and diarrhoea", 4), ("Sore throat", 5), ("Sudden weakness of right arm", 1),
]


def seed(db) -> None:
    now = datetime.now(timezone.utc)

    patients = []
    for i, (name, sex, dob, wt, egfr, allergies) in enumerate(PATIENTS, start=1):
        p = Patient(mrn=f"HEAL-{1000 + i}", full_name=name, sex=sex, date_of_birth=dob, weight_kg=wt,
                    egfr=egfr, allergies=allergies, phone=f"+60 12-000 {1000 + i}")
        patients.append(p)
    db.add_all(patients)

    db.add_all(FormularyDrug(
        name=n, drug_class=c, route=r, frequency=f, dose_per_kg=pk, fixed_dose=fx, max_single_dose=ms,
        max_daily_dose=md, renal_egfr_threshold=rt, renal_factor=rf, round_to=ro, allergy_group=ag,
    ) for n, c, r, f, pk, fx, ms, md, rt, rf, ro, ag in FORMULARY)

    beds = []
    for ward, btype, count, prefix in WARDS:
        for n in range(1, count + 1):
            beds.append(Bed(ward=ward, label=f"{prefix}-{n:02d}", bed_type=btype, status="free"))
    db.add_all(beds)

    db.flush()
    hospital.sync(db)

    # 9 patients in ED (some in cubicles, some waiting), 7 on the wards, 4 not in hospital.
    ed_beds = [b for b in beds if b.ward in ("ED Cubicles", "ED Resus")]
    ward_beds = [b for b in beds if b.ward in ("Ward 3A", "Ward 3B")]
    encounters = []
    for idx, p in enumerate(patients[:9]):
        complaint, level = COMPLAINTS[idx]
        bed = ed_beds[idx] if idx < 6 else None  # last 3 still waiting for a cubicle
        if bed:
            bed.status, bed.patient_id = "occupied", p.id
        encounters.append(Encounter(
            patient_id=p.id, encounter_type="ED", department="ed", chief_complaint=complaint,
            triage_level=level if bed else None,
            status="in_treatment" if bed else "waiting", bed_id=bed.id if bed else None,
            vitals=vitals_for(level) if bed else {},  # waiting patients have not been triaged yet
            
            arrived_at=now - timedelta(minutes=RNG.randint(10, 300)),
        ))
    for idx, p in enumerate(patients[9:16]):
        bed = ward_beds[idx * 3]
        bed.status, bed.patient_id = "occupied", p.id
        encounters.append(Encounter(
            patient_id=p.id, encounter_type="inpatient", department="ward", status="admitted", bed_id=bed.id,
            chief_complaint=WARD_REASONS[idx], arrived_at=now - timedelta(days=RNG.randint(1, 6)),
            vitals=vitals_for(4),
        ))
    for b in RNG.sample([b for b in beds if b.status == "free"], 5):
        b.status = RNG.choice(["cleaning", "cleaning", "blocked"])
    db.add_all(encounters)
    db.flush()

    # A discharge chain for the first ward patient, to show depends_on.
    enc = encounters[9]
    t1 = Task(encounter_id=enc.id, title="Confirm medically fit for discharge", department="ward",
              assigned_role="ward_nurse", status="in_progress", tier="T1")
    t2 = Task(encounter_id=enc.id, title="Reconcile take-home medications", department="pharmacy",
              assigned_role="pharmacist", tier="T1")
    db.add_all([t1, t2])
    db.flush()
    t3 = Task(encounter_id=enc.id, title="Draft discharge summary", department="ward", assigned_agent="ward_agent",
              tier="T1", status="blocked", depends_on=[t1.id])
    db.add(t3)
    db.flush()
    t4 = Task(encounter_id=enc.id, title="Release bed and request cleaning", department="ward",
              assigned_agent="liaison", tier="T1", status="blocked", depends_on=[t2.id, t3.id])
    db.add(t4)

    db.add(AuditLog(actor="seed", actor_type="system", action="seed.completed",
                    details={"patients": len(patients), "beds": len(beds), "drugs": len(FORMULARY)}))
    db.commit()
    from app import pgx_demo

    pgx_demo.ensure(db)  # Precision Prescribing sample patients and medicines
    seed_suggestions(db, encounters)


def seed_suggestions(db, encounters) -> None:
    """Run the real T2 tools so the demo starts with suggestions waiting for a human."""
    from app import tools  # noqa: F401  (registers the tools)
    from app.autonomy import run_tool

    agents = {a.name: a for a in db.scalars(select(Agent)).all()}
    head_injury = encounters[2]  # fall on warfarin
    run_tool(db, agents["ed_scribe"], "imaging.suggest_order", encounter_id=head_injury.id,
             study="CT head without contrast", reason="Head injury in a patient on warfarin: rule out intracranial bleed.")
    sickest = encounters[8]  # sudden weakness, still waiting for a cubicle
    sickest.vitals = {"hr": 118, "sbp": 186, "dbp": 104, "rr": 22, "spo2": 94, "temp": 37.1, "pain": 3, "gcs": 13}
    db.commit()
    run_tool(db, agents["triage_agent"], "ed.suggest_triage", encounter_id=sickest.id)
    run_tool(db, agents["pharmacy_agent"], "pharmacy.suggest_dose", patient_id=encounters[1].patient_id,
             drug_name="Paracetamol IV", encounter_id=encounters[1].id)
    run_tool(db, agents["pharmacy_agent"], "pharmacy.suggest_dose", patient_id=encounters[0].patient_id,
             drug_name="Amoxicillin", encounter_id=encounters[0].id)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--reset", action="store_true", help="drop and recreate all tables first")
    ap.add_argument("--if-empty", action="store_true", help="only seed when there are no patients")
    args = ap.parse_args()

    if args.reset:
        from app import models  # noqa: F401
        Base.metadata.drop_all(bind=engine)
    init_db()

    with SessionLocal() as db:
        count = db.scalar(select(func.count()).select_from(Patient))
        if count:
            if args.if_empty:
                print(f"Already seeded ({count} patients). Skipping.")
                return
            raise SystemExit(f"Database already has {count} patients. Use --reset to reseed.")
        seed(db)
        print("Seeded HEAL demo data.")


if __name__ == "__main__":
    main()
