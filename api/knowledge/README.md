# HEAL shared knowledge base

Every HEAL agent reads the same reference library before it answers or drafts. This is retrieval (RAG), not
model training: each AI call searches these files and adds the best few sections to the prompt, with their
sources, so a new or corrected file takes effect on the next start without retraining anything.

One file per subject. Front matter:

    ---
    title: Sepsis
    area: Emergency and acute care
    roles: ed_nurse, ed_physician, ward_nurse        (who reaches for it most; every agent can still find it)
    sources: Surviving Sepsis Campaign 2021; Sepsis-3 (JAMA 2016)
    ---

Each `## heading` is one searchable section, so keep a section to one idea (about 60 to 180 words).
Write general guidance in your own words and name the guideline it comes from. Local protocol and the
clinician looking after the patient always come first; the files say so where it matters.

Sections are also generated at start from code that already holds rules: the hospital's departments, roles
and tools (`app/hospital.py`), the calculators and their published basis (`app/calc.py`) and the gene rules
(`app/pgx.py`). See `app/knowledge.py`.
