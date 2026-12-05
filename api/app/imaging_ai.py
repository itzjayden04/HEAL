"""Image reading with real, pre-trained open models. Suggest-only: a radiologist signs before anything counts.

Two models, both run with ONNX Runtime on an ordinary CPU (no GPU, no PyTorch at run time):

  chest   TorchXRayVision DenseNet-121 "all" (Cohen et al., MIDL 2022; Apache-2.0 code, weights trained on public research
          datasets: NIH, CheXpert, MIMIC-CXR, PadChest, Google, OpenI, RSNA). Exported to ONNX and shipped in api/models/.
          18 findings, each calibrated so 0.5 is the model's operating threshold. For frontal (PA/AP) chest films.
  wrist   YOLOv7-P6 trained on GRAZPEDWRI-DX (children's wrist radiographs, Graz; mdciri/YOLOv7-Bone-Fracture-Detection,
          GPL-3.0). Boxes for fracture and related signs. Downloaded on first use and cached (146 MB).

Neither model is a certified medical device. Results are shown as a pre-read and filed only as a suggestion the
radiologist accepts or rejects. Nothing here writes to the record on its own.
"""

import hashlib
import io
import json
import logging
import os
import threading
import urllib.request
from pathlib import Path

from app.autonomy import tool
from app.models import Encounter, Patient, Tier

log = logging.getLogger("heal.imaging")

HERE = Path(__file__).resolve().parent.parent / "models"
CACHE = Path(os.environ.get("HEAL_MODEL_DIR", "/tmp/heal-models"))
WRIST_URL = "https://github.com/mdciri/YOLOv7-Bone-Fracture-Detection/releases/download/trained-models/yolov7-p6-bonefracture.onnx"
WRIST_SHA256 = "bf65ea16ed4a6b7cc911e60420100aeae0eb748eb8ab8ff7e88544c7c00a9320"

CHEST_BASIS = "TorchXRayVision DenseNet-121 (all datasets), calibrated thresholds"
WRIST_BASIS = "YOLOv7-P6 trained on GRAZPEDWRI-DX children's wrist radiographs"

# How soon a radiologist should see a positive finding. Lower is sooner.
CHEST_URGENCY = {
    "Pneumothorax": 1, "Edema": 2, "Effusion": 2, "Consolidation": 2, "Pneumonia": 2, "Enlarged Cardiomediastinum": 2,
    "Mass": 2, "Lung Lesion": 2, "Fracture": 2, "Cardiomegaly": 3, "Lung Opacity": 3, "Atelectasis": 3, "Infiltration": 3,
    "Nodule": 3, "Hernia": 3, "Emphysema": 4, "Fibrosis": 4, "Pleural_Thickening": 4,
}
CHEST_NAMES = {"Pleural_Thickening": "Pleural thickening", "Enlarged Cardiomediastinum": "Enlarged cardiomediastinum",
               "Lung Opacity": "Lung opacity", "Lung Lesion": "Lung lesion", "Edema": "Oedema"}
WRIST_CLASSES = {0: ("Bone anomaly", 3), 1: ("Bone lesion", 2), 2: ("Foreign body", 2), 3: ("Fracture", 1), 4: ("Metal", 4),
                 5: ("Periosteal reaction", 2), 6: ("Pronator sign", 2), 7: ("Soft tissue swelling", 3), 8: ("Text marker", 9)}
URGENCY_LABEL = {1: "urgent", 2: "soon", 3: "routine", 4: "routine", 9: "none"}

MAX_PIXELS = 40_000_000
CHEST_SHOW = 0.55
_lock = threading.Lock()
_sessions: dict[str, object] = {}
_state: dict[str, str] = {"chest": "not loaded", "wrist": "not loaded"}


class ImagingUnavailable(RuntimeError):
    pass


def _ort():
    try:
        import onnxruntime as ort
    except ImportError as e:  # pragma: no cover - only when the dependency is missing
        raise ImagingUnavailable("The image model runtime is not installed on this server.") from e
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = max(1, min(4, os.cpu_count() or 1))
    return ort, opts


def _sha256(p: Path) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _wrist_file() -> Path:
    CACHE.mkdir(parents=True, exist_ok=True)
    p = CACHE / "wrist-yolov7-p6.onnx"
    if p.exists() and _sha256(p) == WRIST_SHA256:
        return p
    _state["wrist"] = "downloading"
    tmp = p.with_suffix(".part")
    log.info("Downloading the wrist fracture model (146 MB)")
    with urllib.request.urlopen(WRIST_URL, timeout=120) as r, open(tmp, "wb") as f:
        while chunk := r.read(1 << 20):
            f.write(chunk)
    if _sha256(tmp) != WRIST_SHA256:
        tmp.unlink(missing_ok=True)
        raise ImagingUnavailable("The wrist model download did not match its checksum.")
    tmp.replace(p)
    return p


def _session(kind: str):
    with _lock:
        if kind in _sessions:
            return _sessions[kind]
        ort, opts = _ort()
        try:
            path = HERE / "cxr.onnx" if kind == "chest" else _wrist_file()
            _sessions[kind] = ort.InferenceSession(str(path), sess_options=opts, providers=["CPUExecutionProvider"])
            _state[kind] = "ready"
        except ImagingUnavailable:
            _state[kind] = "unavailable"
            raise
        except Exception as e:
            _state[kind] = "unavailable"
            log.exception("Could not load the %s model", kind)
            raise ImagingUnavailable(f"The {kind} model could not be loaded on this server.") from e
        return _sessions[kind]


def warm_up() -> None:
    """Load both models in the background so the first read is fast. Off with HEAL_IMAGING_AI=off."""
    if os.environ.get("HEAL_IMAGING_AI", "on").lower() == "off":
        _state.update(chest="switched off", wrist="switched off")
        return

    def run():
        for k in ("chest", "wrist"):
            try:
                _session(k)
            except Exception:  # noqa: BLE001 - reported through status()
                log.warning("%s model not available", k)

    threading.Thread(target=run, name="imaging-warm-up", daemon=True).start()


def status() -> dict:
    return {"chest": {"state": _state["chest"], "basis": CHEST_BASIS}, "wrist": {"state": _state["wrist"], "basis": WRIST_BASIS}}


def _image(data: bytes):
    from PIL import Image, ImageOps, UnidentifiedImageError

    try:
        im = Image.open(io.BytesIO(data))
        if im.width * im.height > MAX_PIXELS:
            raise ImagingUnavailable("That image is too large.")
        im = ImageOps.exif_transpose(im)
        im.load()
    except UnidentifiedImageError as e:
        raise ValueError("Not an image HEAL can read. Use PNG or JPEG (export DICOM to PNG first).") from e
    return im


def read_chest(data: bytes) -> dict:
    import numpy as np
    from PIL import Image

    meta = json.loads((HERE / "cxr.json").read_text())
    labels, thr = meta["labels"], np.array(meta["op_threshs"], dtype=np.float64)
    im = _image(data)
    if im.mode in ("I;16", "I;16B", "I"):
        a = np.asarray(im, dtype=np.float32)
        a = (a - a.min()) / max(1.0, float(a.max() - a.min())) * 255.0
    else:
        a = np.asarray(im.convert("L"), dtype=np.float32)
    h, w = a.shape
    m = min(h, w)
    a = a[(h - m) // 2:(h - m) // 2 + m, (w - m) // 2:(w - m) // 2 + m]
    a = (2 * (a / 255.0) - 1.0) * 1024.0
    a = np.asarray(Image.fromarray(a).resize((224, 224), Image.HAMMING), dtype=np.float32)
    raw = _session("chest").run(None, {"image": a[None, None]})[0][0].astype(np.float64)
    p = np.where(raw < thr, raw / (thr * 2), 1 - (1 - raw) / ((1 - thr) * 2))
    findings = []
    for lab, prob in zip(labels, p):
        if prob < CHEST_SHOW:  # 0.5 is the model's operating point; a small margin keeps borderline noise off screen
            continue
        u = CHEST_URGENCY.get(lab, 3)
        findings.append({"label": CHEST_NAMES.get(lab, lab), "confidence": round(float(prob), 2),
                         "level": "likely" if prob >= 0.7 else "possible", "urgency": URGENCY_LABEL[u], "rank": u})
    findings.sort(key=lambda f: (f["rank"], -f["confidence"]))
    return _summarise(findings, "No finding above the model's threshold.", CHEST_BASIS)


def read_wrist(data: bytes, min_score: float = 0.25) -> dict:
    import numpy as np
    from PIL import Image

    im = _image(data).convert("RGB")
    w, h = im.size
    x = (np.asarray(im.resize((640, 640), Image.BILINEAR), dtype=np.float32) / 255.0).transpose(2, 0, 1)[None]
    out = _session("wrist").run(None, {"images": np.ascontiguousarray(x)})[0]
    findings = []
    for row in out:
        cls, score = int(row[5]), float(row[4])
        name, u = WRIST_CLASSES.get(cls, ("Other", 3))
        if cls == 8 or score < min_score:
            continue
        x0, y0, x1, y1 = (float(v) for v in row[:4])
        findings.append({"label": name, "confidence": round(score, 2), "level": "likely" if score >= 0.5 else "possible",
                         "urgency": URGENCY_LABEL[u], "rank": u,
                         "box": [round(x0 / 640, 4), round(y0 / 640, 4), round(x1 / 640, 4), round(y1 / 640, 4)]})
    findings.sort(key=lambda f: (f["rank"], -f["confidence"]))
    r = _summarise(findings, "No fracture or related sign found by the model.", WRIST_BASIS)
    r["size"] = [w, h]
    return r


def _summarise(findings: list[dict], none: str, basis: str) -> dict:
    top = findings[0]["rank"] if findings else 9
    summary = "; ".join(f"{f['label']} ({f['level']}, {round(f['confidence'] * 100)}%)" for f in findings[:6]) or none
    return {"findings": findings, "urgency": URGENCY_LABEL[top], "rank": top, "summary": summary, "basis": basis}


# ---------------------------------------------------------------- suggest-only filing
@tool("radiology.ai_preread", Tier.T2, approver_role="radiologist")
def ai_preread(ctx, encounter_id: int, study: str, findings: str) -> dict:
    """File an AI pre-read for the radiologist to accept or reject. It counts only once signed."""
    enc = ctx.get(Encounter, int(encounter_id))
    if enc is None:
        raise ValueError(f"No visit {encounter_id}.")
    if not findings.strip():
        raise ValueError("No findings to send.")
    p = ctx.get(Patient, enc.patient_id)
    text = (f"AI PRE-READ (not a report)\nStudy: {study.strip()[:200]}\n\nModel findings:\n{findings.strip()[:4000]}\n\n"
            "A radiologist must review the images. Accepting files this pre-read in the visit folder; it is not a signed report.")
    a = ctx.propose(action="ai_preread", payload={"title": f"AI pre-read: {study.strip()[:80]}", "text": text, "kit": "radiology.ai_preread",
                                                  "dept": "radiology"},
                    rationale=findings.strip()[:300], patient_id=p.id, encounter_id=enc.id)
    return {"approval_id": a.id, "waiting_for": a.required_role.replace("_", " ")}
