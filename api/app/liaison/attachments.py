"""Turn a file someone drops into Liaison into plain text. Text only: nothing here looks at what an image shows.

  PDF    pypdf reads the text layer. Pages with no text layer (a scan) are rendered with pypdfium2 and read by OCR.
  Image  Tesseract OCR (pytesseract). On Railway the binary comes from railpack.json (deploy.aptPackages).
  Text   .txt, .csv, .md and similar are decoded as UTF-8.

Every reader degrades to a plain message instead of raising, so one bad file never breaks the chat.
"""

from __future__ import annotations

import io
import logging
import re
import shutil
from dataclasses import dataclass, field

log = logging.getLogger(__name__)

MAX_BYTES = 10 * 1024 * 1024   # per file, after base64 decoding
MAX_CHARS = 20_000             # text kept per file
MAX_PAGES = 30                 # PDF pages read
MAX_OCR_PAGES = 5              # scanned PDF pages sent through OCR (slow: about a second each)
OCR_LANGS = "eng+msa"          # English and Malay; falls back to English if Malay is not installed

IMAGE_TYPES = {"image/png", "image/jpeg", "image/jpg", "image/webp", "image/gif", "image/bmp", "image/tiff"}
TEXT_TYPES = {"text/plain", "text/csv", "text/markdown", "application/json"}
TEXT_EXT = (".txt", ".csv", ".md", ".json", ".log")
IMAGE_EXT = (".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".tif", ".tiff", ".heic")


@dataclass
class Extracted:
    name: str
    kind: str                      # pdf / image / text
    text: str = ""
    pages: int | None = None
    ocr_pages: int = 0
    truncated: bool = False
    notes: list[str] = field(default_factory=list)

    def as_dict(self) -> dict:
        return {"name": self.name, "kind": self.kind, "text": self.text, "chars": len(self.text), "pages": self.pages,
                "ocr_pages": self.ocr_pages, "truncated": self.truncated, "note": " ".join(self.notes) or None}


class UnsupportedFile(ValueError):
    pass


def kind_of(name: str, mime: str | None) -> str:
    n, m = name.lower(), (mime or "").lower()
    if m == "application/pdf" or n.endswith(".pdf"):
        return "pdf"
    if m in IMAGE_TYPES or m.startswith("image/") or n.endswith(IMAGE_EXT):
        return "image"
    if m in TEXT_TYPES or m.startswith("text/") or n.endswith(TEXT_EXT):
        return "text"
    raise UnsupportedFile("Liaison reads PDFs, images (PNG, JPG, WebP) and text files.")


def _clean(text: str) -> str:
    text = text.replace("\x00", "").replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"[ \t\f\v]+", " ", text)
    text = re.sub(r" *\n *", "\n", text)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def ocr_available() -> bool:
    return shutil.which("tesseract") is not None


def _ocr(image) -> str:
    import pytesseract

    try:
        langs = OCR_LANGS if "msa" in pytesseract.get_languages(config="") else "eng"
    except Exception:
        langs = "eng"
    image = image.convert("L")  # greyscale reads better and handles PNG transparency
    if max(image.size) < 1200:  # small screenshots: upscale so Tesseract sees the letters
        scale = 1200 / max(image.size)
        image = image.resize((int(image.width * scale), int(image.height * scale)))
    return pytesseract.image_to_string(image, lang=langs, timeout=30)


def _image(out: Extracted, data: bytes) -> None:
    if not ocr_available():
        out.notes.append("Reading text from images isn't installed on this server.")
        return
    from PIL import Image, ImageOps

    try:
        img = Image.open(io.BytesIO(data))
        img = ImageOps.exif_transpose(img)  # phone photos come in sideways otherwise
        if getattr(img, "n_frames", 1) > 1:
            img.seek(0)
    except Exception:
        out.notes.append("That image couldn't be opened.")
        return
    out.text = _ocr(img)
    out.ocr_pages = 1


def _pdf(out: Extracted, data: bytes) -> None:
    from pypdf import PdfReader

    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            reader.decrypt("")
        pages = reader.pages
        out.pages = len(pages)
    except Exception:
        out.notes.append("That PDF couldn't be opened. It may be damaged or password protected.")
        return
    texts: list[str] = []
    blank: list[int] = []
    for i, page in enumerate(pages[:MAX_PAGES]):
        try:
            t = page.extract_text() or ""
        except Exception:
            t = ""
        texts.append(t)
        if len(t.strip()) < 20:
            blank.append(i)
    if out.pages > MAX_PAGES:
        out.notes.append(f"Read the first {MAX_PAGES} of {out.pages} pages.")

    if blank and ocr_available():  # scanned pages: render and OCR a few
        try:
            import pypdfium2 as pdfium

            doc = pdfium.PdfDocument(data)
            for i in blank[:MAX_OCR_PAGES]:
                img = doc[i].render(scale=2).to_pil()
                texts[i] = _ocr(img)
                out.ocr_pages += 1
            doc.close()
        except Exception as exc:
            log.warning("OCR of scanned PDF pages failed: %s", exc)
        if len(blank) > MAX_OCR_PAGES:
            out.notes.append(f"Scanned pages read by OCR: the first {MAX_OCR_PAGES} only.")
    elif blank and len(blank) == len(texts):
        out.notes.append("This PDF looks scanned and reading scans isn't installed on this server.")
    sep = len(texts) > 1
    out.text = "\n\n".join(f"[Page {i + 1}]\n{t.strip()}" if sep else t for i, t in enumerate(texts) if t.strip())


def extract(name: str, mime: str | None, data: bytes) -> Extracted:
    """Read one file. Raises UnsupportedFile for types or sizes Liaison won't take."""
    name = (name or "file").strip()[:120] or "file"
    kind = kind_of(name, mime)
    if not data:
        raise UnsupportedFile("That file is empty.")
    if len(data) > MAX_BYTES:
        raise UnsupportedFile(f"That file is over {MAX_BYTES // (1024 * 1024)} MB.")
    out = Extracted(name=name, kind=kind)
    try:
        if kind == "pdf":
            _pdf(out, data)
        elif kind == "image":
            _image(out, data)
        else:
            out.text = data.decode("utf-8", errors="replace")
    except Exception as exc:  # e.g. Tesseract timing out on a huge photo
        log.warning("Couldn't read %s: %s", name, exc)
        out.notes.append("Something went wrong reading this file.")
    out.text = _clean(out.text)
    if len(out.text) > MAX_CHARS:
        out.text, out.truncated = out.text[:MAX_CHARS], True
        out.notes.append(f"Kept the first {MAX_CHARS:,} characters.")
    if not out.text and not out.notes:
        out.notes.append("No readable text found." if kind != "image" else "No readable text found in this image.")
    return out
