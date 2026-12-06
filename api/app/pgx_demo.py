"""Sample data for Precision Prescribing (app/pgx.py). All people are fictional.

Runs on every start (like accounts and messages) so a deploy that was seeded before this feature still gets it.
It only adds what is missing: three medicines and three sample patients, each with a waiting ED visit.

    Nur Izzati binti Hassan  nerve pain        no gene result yet: upload samples/genotype-nur-izzati.pdf in the demo
    Lee Chee Keong           chest pain, NSTEMI CYP2C19 *2/*2 poor metabolizer        (clopidogrel: warn)
    Kumaresan a/l Muthu      pain after surgery CYP2D6 *1/*2xN ultrarapid metabolizer (codeine, tramadol: blocked)

The matching lab reports are made by api/scripts/make_genotype_reports.py and served from web/public/samples/.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import AuditLog, Encounter, FormularyDrug, Patient

# name, class, route, frequency, dose/kg, fixed dose, max single, max daily, renal eGFR threshold, renal factor, round to, allergy group
DRUGS = [
    ("Carbamazepine", "Anticonvulsant", "PO", "every 12 h", None, 100, 400, 1200, None, None, 100, None),
    ("Gabapentin", "Gabapentinoid", "PO", "every 8 h", None, 300, 1200, 3600, 60, 0.5, 100, None),
    ("Ticagrelor", "Antiplatelet", "PO", "once (loading)", None, 180, 180, 180, None, None, 90, None),
]

REPORTED = "2026-12-04T09:00:00+00:00"

# mrn, name, sex, dob, weight, eGFR, allergies, complaint, gene results (None = not tested yet), report file
PATIENTS = [
    ("HEAL-PGX1", "Nur Izzati binti Hassan", "F", date(1992, 3, 18), 58, 110, [],
     "Severe stabbing pain in the right cheek, comes in bursts (suspected trigeminal neuralgia)", None,
     "genotype-nur-izzati.pdf"),
    ("HEAL-PGX2", "Lee Chee Keong", "M", date(1961, 7, 2), 74, 78, [],
     "Chest pain, troponin raised (NSTEMI), for coronary stent",
     [{"gene": "CYP2C19", "diplotype": "*2/*2", "result": "poor metabolizer"},
      {"gene": "CYP2C9", "diplotype": "*1/*1", "result": "normal metabolizer"},
      {"gene": "SLCO1B1", "diplotype": "*1/*1", "result": "normal function"}],
     "genotype-lee-chee-keong.pdf"),
    ("HEAL-PGX3", "Kumaresan a/l Muthu", "M", date(1985, 11, 9), 80, 95, [],
     "Pain after laparoscopic appendicectomy yesterday",
     [{"gene": "CYP2D6", "diplotype": "*1/*2xN", "result": "ultrarapid metabolizer"},
      {"gene": "CYP2C19", "diplotype": "*1/*17", "result": "rapid metabolizer"}],
     "genotype-kumaresan.pdf"),
]


def ensure(db: Session) -> int:
    """Add the missing medicines and sample patients. Returns how many rows were added. Safe to run every start."""
    added = 0
    have = {n.lower() for n in db.scalars(select(FormularyDrug.name))}
    for n, c, r, f, pk, fx, ms, md, rt, rf, ro, ag in DRUGS:
        if n.lower() not in have:
            db.add(FormularyDrug(name=n, drug_class=c, route=r, frequency=f, dose_per_kg=pk, fixed_dose=fx,
                                 max_single_dose=ms, max_daily_dose=md, renal_egfr_threshold=rt, renal_factor=rf,
                                 round_to=ro, allergy_group=ag))
            added += 1
    mrns = set(db.scalars(select(Patient.mrn).where(Patient.mrn.in_([p[0] for p in PATIENTS]))))
    now = datetime.now(timezone.utc)
    for i, (mrn, name, sex, dob, wt, egfr, allergies, complaint, genes, report) in enumerate(PATIENTS):
        if mrn in mrns:
            continue
        pgx = [{**g, "source": report, "recorded_by": "Sample lab report", "recorded_at": REPORTED} for g in genes or []]
        p = Patient(mrn=mrn, full_name=name, sex=sex, date_of_birth=dob, weight_kg=wt, egfr=egfr,
                    allergies=allergies, pgx=pgx, phone=f"+60 12-000 9{i + 1:03d}",
                    notes="Sample patient for the Precision Prescribing demo. Fictional.")
        db.add(p)
        db.flush()
        db.add(Encounter(patient_id=p.id, encounter_type="ED", department="ed", status="waiting",
                         chief_complaint=complaint, vitals={}, arrived_at=now - timedelta(minutes=20 + 15 * i)))
        added += 1
    if added:
        db.add(AuditLog(actor="seed", actor_type="system", action="seed.precision_prescribing",
                        details={"added": added}))
        db.commit()
    return added
