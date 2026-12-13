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

## Olive, Chat and where to look
Every HEAL agent is called Olive and shows the same small green sprout; the role after the name says whose agent it is, for example "Olive · Pharmacist". Staff cannot rename an agent or change its face. Chat is the coordinator: a person says what they need in plain words and Chat splits it into requests and routes each one to the right team. The Activity page lists everything a person asked Chat to do and where each request stands now. The Log is the plain-words record of what the person, their agent and their team did. The Audit log is the permanent record for administrators.

## People choose, HEAL fills in
HEAL does not pick for staff. Where a choice is part of the job (which bed, which theatre slot, room class, diet, supply source, triage level, discharge destination, who takes over at handover) the person picks it, and HEAL only fills in what is already known: the asker's own answers, the charted vitals, the record. Everything filled in can be changed before saving. An agent may suggest a bed or a level, but the approval card always lets the person choose another.

## Linked updates
One change sets off the work that follows it, so nobody has to remember to tell the next team. A bed move books the clean of the old bed, and a new bed that is still dirty gets an urgent clean; marking a bed clean closes its cleaning job. A diet change goes to the kitchen, an isolation flag alerts infection control, and a private or VIP room tells billing. Whoever asked for a task hears when it starts, finishes or is booked. A task that waits on another unlocks when that one is done. Urgent and critical imaging results reach the ordering doctor's team as a task. A pharmacy query holds the give task until the order is verified, and a missed dose goes back to the prescriber. Each of these shows on the patient's timeline.

## Task List and Patient profile
Work sent between teams lands in the receiving team's Task List, where the team can plan the day, star tasks, add steps and set a due time. A request such as a theatre booking or an admission is arranged there: the team opens it, picks the details and saves. The Patient profile is the hub for one patient: summary, clinical record, room and services, tasks, documents and timeline. Each role sees only the tabs its work needs.
