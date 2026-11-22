import pytest

from app.dosing import DosingError, compute_dose
from app.models import FormularyDrug, Patient


def drug(**kw):
    base = dict(name="X", drug_class="c", route="IV", frequency="q8h", unit="mg", dose_per_kg=None, fixed_dose=None,
                max_single_dose=1000, max_daily_dose=None, renal_egfr_threshold=None, renal_factor=None,
                round_to=1, allergy_group=None)
    base.update(kw)
    return FormularyDrug(**base)


def patient(**kw):
    base = dict(weight_kg=70, egfr=90, allergies=[])
    base.update(kw)
    return Patient(**base)


def test_weight_based_is_capped_and_rounded():
    r = compute_dose(drug(dose_per_kg=15, max_single_dose=1000, round_to=50), patient(weight_kg=70))
    assert r.dose == 1000  # 1050 capped


def test_renal_adjustment():
    r = compute_dose(drug(dose_per_kg=15, max_single_dose=2000, renal_egfr_threshold=50, renal_factor=0.5,
                          round_to=250), patient(weight_kg=70, egfr=28))
    assert r.dose == 500  # 1050 * 0.5 = 525 -> 500


def test_renal_contraindication():
    r = compute_dose(drug(fixed_dose=500, renal_egfr_threshold=30, renal_factor=0), patient(egfr=20))
    assert r.contraindicated and r.dose is None


def test_allergy_blocks():
    r = compute_dose(drug(fixed_dose=500, allergy_group="penicillin"), patient(allergies=["Penicillin"]))
    assert r.contraindicated and r.dose is None


def test_deterministic():
    d, p = drug(dose_per_kg=0.1, max_single_dose=10, round_to=0.5), patient(weight_kg=63)
    assert compute_dose(d, p).as_dict() == compute_dose(d, p).as_dict()


def test_missing_weight_errors():
    with pytest.raises(DosingError):
        compute_dose(drug(dose_per_kg=15), patient(weight_kg=None))
