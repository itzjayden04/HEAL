"""Make the three sample genotype lab reports (PDF) used in the Precision Prescribing demo.

    python api/scripts/make_genotype_reports.py

Writes web/public/samples/*.pdf (downloadable in the app) and api/tests/fixtures/*.pdf (read by the tests).
No PDF library needed: the files are written by hand with the standard Helvetica font. All people are fictional.
"""

from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = [ROOT / "web" / "public" / "samples", ROOT / "api" / "tests" / "fixtures"]

COMMON_TOP = ["SAMPLE DATA - FICTIONAL PATIENT - NOT FOR CLINICAL USE", "", "HEAL Demo Genomics Laboratory",
              "PHARMACOGENOMIC TEST REPORT", ""]
COMMON_END = ["", "Method: targeted genotyping (sample report for a software demo).",
              "Recommendations follow CPIC guidelines (cpicpgx.org). A clinician and pharmacist decide.",
              "", "Reported by: Demo Lab Scientist    Verified by: Demo Pathologist"]

REPORTS = {
    "genotype-nur-izzati.pdf": [
        "Patient: Nur Izzati binti Hassan        MRN: HEAL-PGX1",
        "Date of birth: 18/03/1992     Sex: F",
        "Specimen: blood (EDTA)   Collected: 02/12/2026   Reported: 04/12/2026",
        "Test: HLA genotyping for drug hypersensitivity", "", "RESULTS",
        "HLA-B*15:02      POSITIVE",
        "HLA-A*31:01      Not detected",
        "HLA-B*58:01      Not detected", "",
        "Interpretation: carrier of the risk allele above. Avoid carbamazepine,",
        "oxcarbazepine and phenytoin unless already taken safely for months.",
    ],
    "genotype-lee-chee-keong.pdf": [
        "Patient: Lee Chee Keong        MRN: HEAL-PGX2",
        "Date of birth: 02/07/1961     Sex: M",
        "Specimen: blood (EDTA)   Collected: 02/12/2026   Reported: 04/12/2026",
        "Test: pharmacogenomic panel", "", "RESULTS        Genotype     Phenotype",
        "CYP2C19         *2/*2        Poor Metabolizer",
        "CYP2C9          *1/*1        Normal Metabolizer",
        "SLCO1B1         *1/*1        Normal Function", "",
        "Interpretation: reduced activation of clopidogrel expected.",
    ],
    "genotype-kumaresan.pdf": [
        "Patient: Kumaresan a/l Muthu        MRN: HEAL-PGX3",
        "Date of birth: 09/11/1985     Sex: M",
        "Specimen: blood (EDTA)   Collected: 02/12/2026   Reported: 04/12/2026",
        "Test: pharmacogenomic panel", "", "RESULTS        Genotype     Phenotype",
        "CYP2D6          *1/*2xN      Ultrarapid Metabolizer",
        "CYP2C19         *1/*17       Rapid Metabolizer", "",
        "Interpretation: codeine and tramadol are converted too fast; risk of toxicity.",
    ],
}


def _esc(s: str) -> str:
    return s.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def pdf(lines: list[str]) -> bytes:
    """One A4 page of text. Bold for the lab name and title lines."""
    bold = {"HEAL Demo Genomics Laboratory", "PHARMACOGENOMIC TEST REPORT", "RESULTS"}
    ops = ["BT", "50 790 Td", "16 TL"]
    for ln in lines:
        font = "/F2 12 Tf" if ln in bold or ln.startswith("RESULTS") else "/F1 11 Tf"
        ops += [font, f"({_esc(ln)}) Tj", "T*"]
    ops.append("ET")
    stream = "\n".join(ops).encode("latin-1")
    objs = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] "
        b"/Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
        b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream",
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for i, body in enumerate(objs, start=1):
        offsets.append(len(out))
        out += f"{i} 0 obj\n".encode() + body + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objs) + 1}\n".encode() + b"0000000000 65535 f \n"
    out += b"".join(f"{o:010d} 00000 n \n".encode() for o in offsets)
    out += f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    return bytes(out)


def main() -> None:
    for folder in OUT:
        folder.mkdir(parents=True, exist_ok=True)
        for name, body in REPORTS.items():
            (folder / name).write_bytes(pdf(COMMON_TOP + body + COMMON_END))
            print("wrote", folder / name)


if __name__ == "__main__":
    main()
