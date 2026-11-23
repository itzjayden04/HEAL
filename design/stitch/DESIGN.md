---
name: HEAL Operating Layer
colors:
  surface: '#f8f9ff'
  surface-dim: '#cbdbf5'
  surface-bright: '#f8f9ff'
  surface-container-lowest: '#ffffff'
  surface-container-low: '#eff4ff'
  surface-container: '#e5eeff'
  surface-container-high: '#dce9ff'
  surface-container-highest: '#d3e4fe'
  on-surface: '#0b1c30'
  on-surface-variant: '#3e4947'
  inverse-surface: '#213145'
  inverse-on-surface: '#eaf1ff'
  outline: '#6e7977'
  outline-variant: '#bdc9c6'
  surface-tint: '#006a63'
  primary: '#005c55'
  on-primary: '#ffffff'
  primary-container: '#0f766e'
  on-primary-container: '#a3faef'
  inverse-primary: '#80d5cb'
  secondary: '#545f73'
  on-secondary: '#ffffff'
  secondary-container: '#d5e0f8'
  on-secondary-container: '#586377'
  tertiary: '#0047bf'
  on-tertiary: '#ffffff'
  tertiary-container: '#1e5fe7'
  on-tertiary-container: '#e6e9ff'
  error: '#ba1a1a'
  on-error: '#ffffff'
  error-container: '#ffdad6'
  on-error-container: '#93000a'
  primary-fixed: '#9cf2e8'
  primary-fixed-dim: '#80d5cb'
  on-primary-fixed: '#00201d'
  on-primary-fixed-variant: '#00504a'
  secondary-fixed: '#d8e3fb'
  secondary-fixed-dim: '#bcc7de'
  on-secondary-fixed: '#111c2d'
  on-secondary-fixed-variant: '#3c475a'
  tertiary-fixed: '#dbe1ff'
  tertiary-fixed-dim: '#b4c5ff'
  on-tertiary-fixed: '#00174b'
  on-tertiary-fixed-variant: '#003ea8'
  background: '#f8f9ff'
  on-background: '#0b1c30'
  surface-variant: '#d3e4fe'
typography:
  display:
    fontFamily: Inter
    fontSize: 24px
    fontWeight: '600'
    lineHeight: 32px
    letterSpacing: -0.02em
  headline-lg:
    fontFamily: Inter
    fontSize: 18px
    fontWeight: '600'
    lineHeight: 24px
    letterSpacing: -0.015em
  headline-md:
    fontFamily: Inter
    fontSize: 15px
    fontWeight: '600'
    lineHeight: 20px
    letterSpacing: -0.01em
  headline-sm:
    fontFamily: Inter
    fontSize: 13px
    fontWeight: '600'
    lineHeight: 18px
    letterSpacing: -0.005em
  body-lg:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: '400'
    lineHeight: 20px
  body-md:
    fontFamily: Inter
    fontSize: 13px
    fontWeight: '400'
    lineHeight: 18px
  body-sm:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: '400'
    lineHeight: 16px
  label-md:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: '500'
    lineHeight: 16px
    letterSpacing: 0.01em
  label-sm:
    fontFamily: Inter
    fontSize: 11px
    fontWeight: '600'
    lineHeight: 14px
    letterSpacing: 0.02em
  numeric-data:
    fontFamily: Inter
    fontSize: 13px
    fontWeight: '500'
    lineHeight: 16px
    letterSpacing: -0.01em
  numeric-vital:
    fontFamily: Inter
    fontSize: 18px
    fontWeight: '700'
    lineHeight: 20px
    letterSpacing: -0.02em
rounded:
  sm: 0.25rem
  DEFAULT: 0.5rem
  md: 0.75rem
  lg: 1rem
  xl: 1.5rem
  full: 9999px
spacing:
  gutter: 0.75rem
  margin: 1rem
  space-xs: 0.25rem
  space-sm: 0.5rem
  space-md: 0.75rem
  space-lg: 1rem
  space-xl: 1.5rem
---

## Brand & Style

### Identity & Purpose
This design system powers a high-density, mission-critical clinical orchestration layer where multidisciplinary hospital staff collaborate alongside autonomous AI clinical agents. It bridges the speed, keyboard-first responsiveness, and clarity of modern engineering tools with the safety, auditability, and rigor of medical software.

### Tone & Emotional Impact
- **Clinical Calm:** Interfaces reduce cognitive fatigue during acute, high-stress shifts through cool, low-saturation canvases and high-legibility typographic structures.
- **Surgical Precision:** Every pixel and spacing value reflects zero tolerance for ambiguity. Data points, dosage metrics, and patient identifiers are sharp, distinct, and glanceable.
- **Supervised Autonomy:** Multi-agent operations require immediate, clear visibility into who did what. The UI elevates agent confidence levels and human validation triggers through structured autonomy tiers.

### Aesthetic Foundation
The visual language operates on a refined **High-Density Technical Minimalist** style. It utilizes subtle 1px structural framing, neutral slate paper tiers, monospaced tabular data for clinical readings, and saturated operational semantic tokens.

## Colors

### Surface & Canvas Architecture
- **App Canvas (`#F8FAFC`):** Base slate background for the entire application viewport.
- **Surface Elevation 1 (`#FFFFFF`):** High-contrast pure white for cards, data tables, active panels, and floating inspector sheets.
- **Surface Elevation 2 (`#F1F5F9`):** Sub-surface wells, input fields, inactive list rows, and telemetry backgrounds.
- **Structural Borders (`#E2E8F0`):** Precise 1px borders delineating grid regions, split panes, and patient cards.

### Text & Content Tokens
- **Text Primary (`#0F172A`):** Deep slate-900 for patient names, clinical metrics, and primary headings.
- **Text Secondary (`#64748B`):** Muted slate-500 for field labels, timestamps, metadata, and unit descriptors.
- **Primary Accent (`#0F766E`):** Clinical deep teal applied to primary action triggers, active navigation items, and positive confirmation states.

### Autonomy Tier Semantics
Multi-agent interactions rely on a four-tier autonomy classification:
- **T0 Read-Only / Telemetry (`#64748B`):** Ambient background monitoring and raw telemetry streams.
- **T1 Autonomous Execution (`#2563EB`):** Routine agent-completed tasks (e.g., standard lab dispatch, intake parsing).
- **T2 Supervised Action (`#D97706`):** Agent recommendations requiring explicit clinician sign-off (e.g., dosage alteration, discharge summary).
- **T3 Clinician Locked (`#1E293B`):** Restricted actions requiring direct human execution; AI agents are locked out.

### Clinical & Triage Semantics
- **Critical / Triage 1 / Allergy Clash (`#DC2626`):** Immediate life-safety alerts, severe contraindications, and resuscitation-level events.
- **Triage 2 (`#EA580C`):** Emergent priority requiring rapid assessment within 10–15 minutes.
- **Triage 3 (`#CA8A04`):** Urgent stability requiring multi-source investigation.
- **Triage 4 / Stable / Cleared (`#16A34A`):** Standard non-emergent routing, confirmed orders, and normal test ranges.
- **Triage 5 (`#2563EB`):** Routine non-urgent clinical visits and scheduled follow-ups.

## Typography

### Rules & Numerical Discipline
- **Tabular Figures (`tnum`):** All numeric data—heart rates, blood pressure, oxygen saturation, timestamps, medication dosages, and bed numbers—must render with OpenType `font-variant-numeric: tabular-nums` to ensure exact column alignment.
- **Hierarchy Restraint:** Avoid oversized marketing scale. Maximum display headline is constrained to 24px (`display`) to prioritize vertical viewport density.
- **Micro-Labels:** Use `label-sm` in uppercase with subtle tracking (+0.02em) for clinical categories, field headers, and autonomy tier acronyms.

## Layout & Spacing

### Layout Model
- **Workstation Fluid Framework:** Full viewport width (`100vw`, `100vh`) with three-column split views:
  - *Global Rails:* 56px collapsed / 220px expanded navigational sidebar.
  - *Primary Stream (Fluid):* Patient cohort queues, real-time board, and active triage lists.
  - *Context Inspector (Fixed 420px):* Sidecar pane displaying agent thought trace, vital history, and interactive approval flows.
- **Spacing Rhythm:** An exacting 4px baseline system. Information density is prioritized using `0.5rem` (8px) internal card padding and `0.75rem` (12px) gutter widths to minimize scrolling in high-velocity ED and ICU wards.

### Responsive Breakpoints
- **Desktop (>= 1280px):** Simultaneous triple-pane view (Navigation, Master List, Detail Inspector).
- **Tablet (768px - 1279px):** Inspector transitions into a slide-over sheet; master list collapses secondary metadata columns.
- **Mobile (< 768px):** Single-pane linear view with sticky bottom actions for rapid patient status updates.

## Elevation & Depth

### Structural Philosophy
Depth in this design system is driven by structural division rather than dramatic drop shadows. In mission-critical environments, intense shadows introduce visual clutter.

- **Level 0 (Base):** Canvas `#F8FAFC`, no shadow, zero elevation.
- **Level 1 (Cards & Data Panels):** Background `#FFFFFF`, border `1px solid #E2E8F0`, subtle shadow `0 1px 2px 0 rgba(15, 23, 42, 0.05)`.
- **Level 2 (Hover States & Focused Records):** Background `#FFFFFF`, border `1px solid #CBD5E1`, shadow `0 4px 6px -1px rgba(15, 23, 42, 0.07), 0 2px 4px -2px rgba(15, 23, 42, 0.05)`.
- **Level 3 (Modal Dialogs & Contextual Flyouts):** Background `#FFFFFF`, border `1px solid #94A3B8`, elevated shadow `0 10px 15px -3px rgba(15, 23, 42, 0.1), 0 4px 6px -4px rgba(15, 23, 42, 0.05)`.

## Shapes

### Geometry Rules
- **Container Geometry:** Primary cards, structural panels, and modal containers use `rounded-lg` (8px / `0.5rem`).
- **Interactive Controls:** Form inputs, action buttons, and dropdown triggers adhere strictly to 6px (`rounded-md`).
- **Data Tags & Status Badges:** All status pills, autonomy tags, triage identifiers, and clinical badges use continuous curves (fully rounded pill shape / `9999px`) to immediately distinguish actionable metadata from square structural containers.

## Components

### Buttons & Interactive Controls
- **Primary Action:** Solid `#0F766E`, text `#FFFFFF`, height 32px, horizontal padding 12px, font `headline-sm`. Hover: `#0D645D`. Focus: `2px solid #0F766E` with 2px offset.
- **Secondary Action:** White background `#FFFFFF`, border `1px solid #E2E8F0`, text `#0F172A`. Hover: `#F8FAFC`.
- **Destructive Action:** Solid `#DC2626`, text `#FFFFFF`. Hover: `#B91C1C`.
- **Keycap Hints:** Integrate keyboard shortcuts (`⌘ + Enter`, `J`, `K`) within button labels using a muted, monospaced right-aligned micro-badge.

### Autonomy Tier Badges
Autonomy indicators must follow precise color-pairing patterns to denote trust boundaries:
- **T0 "Read":** Background `#F1F5F9`, border `#CBD5E1`, text `#475569`. Muted telemetry icon.
- **T1 "Auto":** Background `#EFF6FF`, border `#BFDBFE`, text `#1D4ED8`. Automation pulse glyph.
- **T2 "Needs Approval":** Background `#FEF3C7`, border `#FDE68A`, text `#B45309`. Interactive state with primary review trigger.
- **T3 "Human Only":** Background `#0F172A`, border `#0F172A`, text `#F8FAFC`. Accompanied by a lock icon.

### Triage Pills
Compact, single-digit badges (20px diameter or height) with high visual legibility:
- **Triage 1 (Resuscitation):** `#DC2626` background, `#FFFFFF` text, high-frequency pulse animation on border.
- **Triage 2 (Emergent):** `#EA580C` background, `#FFFFFF` text.
- **Triage 3 (Urgent):** `#CA8A04` background, `#FFFFFF` text.
- **Triage 4 (Less Urgent):** `#16A34A` background, `#FFFFFF` text.
- **Triage 5 (Non-Urgent):** `#2563EB` background, `#FFFFFF` text.

### Clinical Data Tables
- Row height: 36px (dense mode) or 44px (default mode).
- Borders: `1px solid #E2E8F0` horizontal borders only; no vertical interior borders.
- Hover: Entire row highlights with `#F8FAFC`.
- Selection: Active patient row is marked by a 3px vertical border highlight in `#0F766E` on the left edge with a `#F0FDFA` tint.

### Patient & Order Cards
- Surface: `#FFFFFF` card, 8px border radius, 12px padding.
- Header: Displays patient identifier, bed location, triage pill, and time-in-state.
- Content Well: Tabular vital summaries, allergy clash alerts (accented in `#DC2626` banner), and recent agent activity logs.

### Agent Proposal Cards (Human-in-the-Loop)
- Border: `1px solid #F59E0B` (amber-500) with a light amber background tint `#FFFBEB`.
- Content: Clearly states proposed action (e.g., "Adjust IV Heparin to 14 units/kg/hr"), rationale, agent model attribution, and confidence score.
- Action Group: Paired "Approve (`⌘A`)" in `#0F766E` and "Reject (`Esc`)" in `#64748B`.