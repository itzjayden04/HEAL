"""Step-by-step paperwork forms (app/forms.py). Pure functions: no database needed."""

from app import assistants, hospital  # noqa: F401  (builds the kit)
from app.forms import compose, missing, parse, steps_for, visible
from app.hospital import KIT_BY_NAME


def test_follow_up_shows_only_for_its_answer():
    k = KIT_BY_NAME["biomed.fault_report"]
    why = next(f for f in steps_for(k) if f["label"] == "Why it is still in use")
    assert why["when"] == {"field": "taken_out_of_use_and_labelled", "op": "=", "value": "No"} and not why["required"]
    assert not visible(why, {}) and not visible(why, {"taken_out_of_use_and_labelled": "Yes"})
    assert visible(why, {"taken_out_of_use_and_labelled": "No"})
    code = next(f for f in steps_for(k) if f["label"] == "Error code")
    assert visible(code, {"fault": ["Battery", "Error code shown"]}) and not visible(code, {"fault": ["Battery"]})
    body, _ = compose(k, {"device": "Infusion pump", "fault": ["Battery"], "taken_out_of_use_and_labelled": "Yes", "location": "ICU"})
    assert "WHY IT IS STILL IN USE" not in body and "ERROR CODE" not in body
    body, _ = compose(k, {"device": "Infusion pump", "fault": ["Battery"], "taken_out_of_use_and_labelled": "No",
                          "why_it_is_still_in_use": "No spare device", "location": "ICU"})
    assert "WHY IT IS STILL IN USE:\nNo spare device" in body


def test_not_equal_follow_up_and_hidden_steps_never_block():
    k = KIT_BY_NAME["ot.count_sheet"]
    act = next(f for f in steps_for(k) if f["label"] == "Action taken")
    assert not visible(act, {"discrepancies": "None"}) and visible(act, {"discrepancies": "Item missing"})
    assert "Action taken" not in missing(k, {"discrepancies": "Item missing"})


def test_new_controls_write_plain_text():
    wound = KIT_BY_NAME["ward.wound_record"]
    body, _ = compose(wound, {"size_l_w_d_cm": ["3", "2.5", ""]})
    assert "SIZE (L × W × D CM):\nLength 3 cm; Width 2.5 cm" in body
    rec = KIT_BY_NAME["pharmacy.med_reconciliation"]
    assert next(f for f in steps_for(rec) if f["name"] == "home_medicines")["type"] == "rows"
    body, short = compose(rec, {"home_medicines": ["Metformin 500 mg twice daily", "Amlodipine 5 mg daily"], "differences": ["Omitted"]})
    assert "HOME MEDICINES:\n- Metformin 500 mg twice daily\n- Amlodipine 5 mg daily" in body and short.startswith("Metformin")
    assert parse("Objective", "v@vitals")["type"] == "vitals"


def test_checklist_reasons_go_in_the_document():
    k = KIT_BY_NAME["ot.safety_checklist"]
    sign_in = next(f for f in steps_for(k) if f["name"] == "sign_in")
    done = sign_in["options"][:-1]
    body, _ = compose(k, {"sign_in": done, "sign_in__why": {sign_in["options"][-1]: "Not applicable"}})
    assert f"NOT DONE: {sign_in['options'][-1]} (Not applicable)" in body


def test_pick_steps_take_a_typed_answer():
    k = KIT_BY_NAME["porter.request"]
    what = steps_for(k)[0]
    assert what["type"] == "choice" and what["other"]
    body, _ = compose(k, {"what_to_move": "Breast milk", "how": "Carry", "from": "ICU", "to": "Ward 3A"})
    assert "WHAT TO MOVE:\nBreast milk" in body
