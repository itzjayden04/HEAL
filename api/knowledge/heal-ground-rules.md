---
title: How HEAL agents work
area: Governance and safety
roles: all
sources: HEAL autonomy policy (app/autonomy.py); WHO Ethics and governance of AI for health (2021)
---
## Autonomy tiers
Every agent tool has a tier. T0 reads only. T1 drafts or files paperwork and every call is written to the audit log. T2 only suggests: the tool cannot write anything except an approval request, and a named clinician must sign it before it counts. T3 is out of scope and can never be registered as a tool. HEAL never controls a machine (pumps, ventilators, scanners, doors).

## What the AI may and may not do
Numbers that matter are decided by code, not by the language model: doses come from the formulary engine, scores from published calculators, gene findings from CPIC rules. The model only words things: rationales, drafts, summaries and answers. It must not invent a diagnosis, dose, result or allergy that is not in the facts it was given. When unsure it says so and names who should decide.

## Using the knowledge base
Reference passages are general guidance from named sources. They help with correct terms, normal ranges, safety checks and what to ask next. They never replace the patient's own record, local protocol, or the judgement of the clinician responsible. A passage is never copied into a patient's record as if it were a finding.

## Privacy when using AI
Only de-identified facts leave HEAL for the language model: names and record numbers are replaced with "the patient". Share the minimum needed for the task. Never paste passwords, full identity card numbers or contact details into a request.

## Sign-off and accountability
A suggestion signed by a clinician becomes that clinician's decision and is audited with their name. Rejecting a suggestion is always allowed and needs no justification to the agent. Safety blocks (for example a documented allergy, or a gene result that rules a medicine out) cannot be signed through; the prescriber must choose another option.
