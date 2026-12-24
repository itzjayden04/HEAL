"""Scores checked against their published source. No database needed.

These are guard rails, not new behaviour: each number below was worked out from the published rule and then
compared with what app/calc.py returns, so a later edit cannot quietly move a threshold.
"""

from app.calc import CALC_BY_NAME


def run(name: str, **answers) -> dict:
    return CALC_BY_NAME[name].fn(answers)


def row(result: dict, label: str) -> str:
    return dict(result["breakdown"])[label]


# ---------------------------------------------------------------- neonatal jaundice (NICE CG98, 38 weeks or more)
# The consensus threshold table rises in a straight line and then flattens: 100 at birth, 200 at 24 hours, and
# 12.5 µmol/L per 6 hours after that, reaching 350 at 96 hours and staying there (the published rows 78, 84, 90
# and 96+ read 312, 325, 337 and 350). The exchange line rises 50 µmol/L per 6 hours to 450 at 42 hours.

def photo_line(hours: float) -> float:
    r = run("assist.neonatal_jaundice", age_hours=hours, bilirubin=1, gestation_weeks=40)
    return float(row(r, "Phototherapy threshold").split()[0])


def exchange_line(hours: float) -> float:
    r = run("assist.neonatal_jaundice", age_hours=hours, bilirubin=1, gestation_weeks=40)
    return float(row(r, "Exchange threshold").split()[0])


def test_the_phototherapy_line_follows_the_published_table():
    assert [photo_line(h) for h in (0, 6, 12, 18, 24)] == [100, 125, 150, 175, 200]
    assert [photo_line(h) for h in (48, 72, 84, 96)] == [250, 300, 325, 350]
    assert photo_line(120) == 350 and photo_line(240) == 350  # flat after 96 hours, never climbing


def test_the_exchange_line_flattens_at_42_hours():
    assert [exchange_line(h) for h in (0, 6, 24, 42, 96)] == [100, 150, 300, 450, 450]


def test_a_baby_over_the_line_is_told_to_start_phototherapy():
    over = run("assist.neonatal_jaundice", age_hours=72, bilirubin=320, gestation_weeks=40)
    assert over["band"] == "Above the phototherapy threshold"  # the line at 72 hours is 300
    assert "Start phototherapy, per the paediatrician" in over["actions"]
    under = run("assist.neonatal_jaundice", age_hours=72, bilirubin=280, gestation_weeks=40)
    assert under["band"] == "Below the phototherapy threshold"
    exch = run("assist.neonatal_jaundice", age_hours=48, bilirubin=460, gestation_weeks=40)
    assert exch["band"] == "At or above the exchange threshold" and exch["tone"] == "critical"


def test_jaundice_under_24_hours_and_under_38_weeks_are_handled():
    early = run("assist.neonatal_jaundice", age_hours=12, bilirubin=80, gestation_weeks=40)
    assert any("under 24 hours" in f for f in early["flags"])
    preterm = run("assist.neonatal_jaundice", age_hours=48, bilirubin=300, gestation_weeks=35)
    assert preterm["band"] == "Use the gestation-specific chart" and preterm["score"] is None


# ---------------------------------------------------------------- NEWS2 (Royal College of Physicians, 2017)

def test_news2_scores_each_parameter_as_published():
    sick = run("assist.news2", rr=21, spo2=93, oxygen=True, sbp=95, hr=115, temp=38.5, consciousness="A")
    assert sick["score"] == 11 and sick["band"] == "High"  # 2 + 2 + 2 + 2 + 2 + 1
    well = run("assist.news2", rr=16, spo2=98, sbp=120, hr=70, temp=36.8, consciousness="A")
    assert well["score"] == 0 and well["tone"] == "ok"
    single = run("assist.news2", rr=8, spo2=98, sbp=120, hr=70, temp=36.8, consciousness="A")
    assert single["score"] == 3 and "single parameter" in single["band"]
    confused = run("assist.news2", rr=16, spo2=98, sbp=120, hr=70, temp=36.8, consciousness="CVPU")
    assert confused["score"] == 3  # new confusion scores 3 on its own


def test_news2_scale_2_is_scored_against_the_lower_target():
    on_air = run("assist.news2", rr=16, spo2=90, spo2_scale="2", sbp=120, hr=70, temp=36.8, consciousness="A")
    assert on_air["score"] == 0  # 88 to 92% is the target range on scale 2
    on_oxygen = run("assist.news2", rr=16, spo2=96, spo2_scale="2", oxygen=True, sbp=120, hr=70, temp=36.8,
                    consciousness="A")
    assert on_oxygen["score"] == 4  # 2 for the saturation above target on oxygen, 2 for the oxygen itself


# ---------------------------------------------------------------- other scores, checked against their rule

def test_qsofa_needs_two_of_three_and_a_suspected_infection():
    septic = run("assist.qsofa_sepsis", rr=24, sbp=95, altered_mentation=True, suspected_infection=True)
    assert septic["score"] == 3 and septic["tone"] == "critical"
    assert run("assist.qsofa_sepsis", rr=18, sbp=120)["band"] == "Negative"
    assert run("assist.qsofa_sepsis", rr=22, sbp=100)["band"] == "Positive"  # the cut-offs are 22 and 100 themselves


def test_maintenance_fluids_follow_the_4_2_1_rule():
    r = run("assist.paeds_fluids", weight_kg=26)
    assert r["score"] == 66 and "1620 mL per day" in r["summary"]  # 40 + 20 + 6 mL/h, 1000 + 500 + 120 mL/day


def test_dialysis_adequacy_matches_the_daugirdas_equation():
    r = run("assist.dialysis_adequacy", pre_urea=20, post_urea=6, hours=4, uf_litres=2, post_weight=70)
    assert r["score"] == 1.4 and "URR 70%" in r["summary"]  # -ln(0.3 - 0.032) + (4 - 1.05) x 2 / 70
    assert r["band"] == "Adequate"
    thin = run("assist.dialysis_adequacy", pre_urea=20, post_urea=12, hours=4, uf_litres=1, post_weight=70)
    assert thin["band"] == "Below target" and thin["tone"] == "warn"


def test_must_adds_bmi_weight_loss_and_acute_illness():
    r = run("assist.must", weight_kg=45, height_cm=170, weight_3_6m_ago=55)
    assert r["score"] == 4 and r["band"] == "High risk"  # BMI 15.6 (+2) and 18% weight loss (+2)
    assert run("assist.must", weight_kg=70, height_cm=170)["band"] == "Low risk"
    assert run("assist.must", weight_kg=70, height_cm=170, acute_no_intake=True)["score"] == 2


def test_apgar_bands_follow_the_usual_reading():
    good = run("assist.apgar", appearance=2, pulse=2, grimace=2, activity=2, respiration=2, minute=1)
    assert good["score"] == 10 and good["tone"] == "ok" and good["actions"] == []
    flat = run("assist.apgar", appearance=1, pulse=1, grimace=0, activity=0, respiration=0, minute=1)
    assert flat["score"] == 2 and flat["band"] == "Low" and flat["tone"] == "critical"


def test_start_triage_sorts_the_four_categories():
    assert run("assist.start_triage", walking=True)["band"] == "Minor (green)"
    assert run("assist.start_triage", breathing=False)["band"] == "Expectant (black)"
    assert run("assist.start_triage", breathing=True, rr=34)["band"] == "Immediate (red)"
    assert run("assist.start_triage", breathing=True, rr=20, radial_pulse=True, cap_refill_s=3)["band"] == "Immediate (red)"
    assert run("assist.start_triage", breathing=True, rr=20, radial_pulse=True, cap_refill_s=1,
               obeys=True)["band"] == "Delayed (yellow)"
