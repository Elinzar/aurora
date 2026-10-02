---
name: instrument-ui
description: Skill for building premium dark "instrument" product interfaces — aerospace/automotive-grade dashboards, cockpit UIs and agentic assistants where an AI agent must navigate and point at real UI elements. Use when a user rejects a design as generic, "AI slop", a reskin, or "not premium", or asks for Porsche / McLaren / Tesla / Bloomberg-class quality. Enforces rectilinear geometry, one chromatic voltage, a three-role type system, hairline depth, precision motion, and a real spotlight pointing contract.
type: skill
---

# instrument-ui

A design system + working rules for interfaces that must read as **engineered, not decorated**.

Derived from published design-system documentation for McLaren, Porsche, BMW and Bugatti, plus
research into fintech dashboard information architecture and agentic-onboarding pointing patterns.

---

## 0. The failure modes this skill exists to prevent

Every rule below traces to a real rejection. Read this section before designing anything.

| Rejection | Root cause | Rule that prevents it |
|---|---|---|
| "it's just a reskin, you changed nothing" | Structure was inherited and only repainted | §5 — reorder by user question, not by data type |
| "the highlight is now a modal box that doesn't point to anything" | Emphasis was replaced by a *container* | §7 — emphasis must be drawn **on the real element rect** |
| "same structure, you just moved things around" | Elements were relocated, not re-decided | §5.3 — every region must answer a question or be deleted |
| "not high end, doesn't impress anyone" | Rounded, drop-shadowed, gradient-washed | §2 rectilinear · §4 hairlines · §6 one accent |
| "pod/poco editorial" | Serif display on cream = book, not product | §3 — a serif is a **voice**, not a heading style |

---

## 1. Atmosphere

**The chrome recedes so the content performs.** Hypercars are photographed in pit-lane light;
money should be read under instrument light. Everything that is not the answer is background.

- Canvas: near-absolute dark, slightly blue-cool. `oklch(13–16% 0.005 255)`. Never pure `#000`
  (it crushes hairlines) and never cream.
- Never a gradient wash on a background layer. Gradients appear at most once, as a data fill.
- Depth is **flat + hairline**, not shadow. Shadows are reserved for things that genuinely float.

---

## 2. Geometry: rectilinear, never soft

Luxury automotive is machined, not moulded. Hard cuts are the signal.

- Card radius: **2px** (`--r-sm`). Buttons/inputs: **3px**. Chips: **2px**. Nothing above 6px.
- Pills and 12–16px rounded cards are an instant "generic SaaS" read. Ban them.
- Use **chamfers** instead of rounding for emphasis and emphasis-adjacent surfaces:
  `clip-path: polygon(0 0, calc(100% - 14px) 0, 100% 14px, 100% 100%, 0 100%)`.
  Use on at most three surfaces per screen: the hero band, the floating plate, the agent chip.
- Circles are reserved for: status LEDs, category swatches, avatars, scrollbars. Nothing else.
- Hairline rules are `1px`. Never `2px` borders on a resting surface.

---

## 3. Typography: three roles, never two

Premium systems separate **interface**, **data** and **voice**. Most dashboards only have the first two,
which is exactly why they look like a spreadsheet with a theme.

### 3.1 Instrument (interface)
A neutral grotesque at **weight 400**, tightened as size grows.
Display 64–88px at `-0.03em`. Section heads 15–18px at `600`. Never a bold display: bold reads
as marketing, light reads as engineered.

### 3.2 Ledger (every figure)
`ui-monospace / SF Mono / JetBrains Mono` with `font-variant-numeric: tabular-nums`, right-aligned.
**No number may appear in the interface font.** This single rule is what makes a finance or telemetry
UI read as an instrument.

### 3.3 Voice (the agent, or any human commentary)
One serif, and it is **the only serif on the page**, reserved for the agent's speech, editorial
lede text and pull quotes. If the agent has a "voice" in the product sense, it should have a
typographic voice too. Set at body size, never as a display headline.

### 3.4 Micro-labels
`10–11px / weight 700 / uppercase / +0.14em`. These are the captions of an engineering catalog.
They carry almost all of the visual rhythm.

### 3.5 Contrast floors for text tiers
Three tiers only: primary ~97% L, body ~78% L, muted ~64% L **on the panel surface**. Each must
clear **4.5:1**. Do not add a fourth "fine print" tier that drops below it — build hierarchy with
size, tracking and weight instead. Dimming text for hierarchy is the single most common way a
"premium" dark UI becomes unreadable.

---

## 4. Colour: one chromatic voltage

- Exactly **one** accent. It is high-chroma and used sparingly — think a signal lamp, not a brand wash.
- Budget: **at most two appearances per viewport**. A typical frame: one filled CTA + one live indicator,
  or one CTA + the agent's pointing channel. Never both a filled CTA and three accent badges.
- Accent owns: the single primary CTA fill, the live/agent channel, the active nav keyline. Nothing else.
- **Semantic colour is not the accent.** Positive/negative/warning are a separate semantic triad used
  only for money direction, state and confidence. Do not let the accent double as "good".
- Data series use their own `--c1…--c8` categorical ramp (L 58–80%, C 0.07–0.16) so they read as one
  family and never collide with the accent.
- Derive every other colour with `color-mix()` from the six base tokens. No invented hex.

---

## 5. Information architecture: order by user question, not data type

**This is the section that separates a reskin from a redesign.**

### 5.1 Ask what the user opens the app for
For any dashboard, the opening frame must answer one question in under two seconds. Write that
question down before designing anything. Everything else is evidence for it.

### 5.2 Build the vertical contract
```text
1  THE ANSWER      one verdict, one figure, one action. Full width. Nothing competes.
2  THE LEDGER     the component figures behind the verdict. Compact, hairline-separated cells.
3  THE BRIEFING   2–4 computed claims, each with a delta, its cause, and a way to act on it.
4  THE EVIDENCE   the charts and tables that justify 1–3. Each drill-downable.
5  THE PROVENANCE what state the data is in, when it synced, what still needs a human.
```
A verdict the user can act on is worth more than any chart. Charts are evidence, never the headline.

### 5.3 Demote, don't delete
Old KPI-card walls are usually correct data with the wrong prominence. Convert a 4-card grid into a
compact ledger strip that preserves every value and every drill-down. Nothing is lost; the noise goes.

### 5.4 Compute, don't decorate
A dashboard's value is arithmetic it does for the user. Do it out loud and show the components:

- **Projection.** Project the period close from elapsed days, label the method, show the daily rate.
- **Runway.** Remaining budget ÷ daily rate, in days. *"Your January income runs out in 7 days."*
- **Attribution.** *"100% of January's spend went to the credit card."* Percentage-of-total claims are
  more useful than absolute totals.
- **Actionable delta.** Not *"you're over"*, but *"cut US$10,776/day and the month closes green."*
  Never present a problem without the lever that fixes it.

### 5.5 Never fabricate
If a required conversion (FX), figure or source is unavailable, **show the gap honestly** —
*"no FX rate defined in your statement"* is a premium detail, an invented rate is a bug. Use labeled
placeholders only when a real value is genuinely unobtainable, and disclose it in the summary.

### 5.6 Remove duplicate navigation
If a rail and a tab bar select the same views, one of them is chrome. Keep the compact one.

---

## 6. Depth, motion, states

- Flat by default: `1px` border, no shadow. Allowed elevations (only these four): floating plate,
  command palette, agent chip, toast.
- Motion is **precision, not personality**: `120–200ms`, `cubic-bezier(.65,0,.35,1)`, hard cuts.
  No springs, no bounce, no scale-punch, no staggered fade-up on load.
- Hover moves the **background** ±0.05–0.10 in OKLch L, or the border. It must **never** dim the
  foreground. Contrast after hover ≥ before hover.
- Every focusable element gets `:focus-visible` with a 2px accent ring at 2px offset.
- Touch targets ≥44px. Nothing interactive is smaller.

---

## 7. Agent pointing: the contract

When an assistant must "navigate and point", pointing is a **spatial annotation on real elements**,
not a panel, not a tooltip, not a modal. Treat it as the product's signature feature.

### 7.1 Must-haves
1. **True spotlight.** Dim the viewport with a full-screen mask that has a **real hole** for each
   target — `box-shadow` spreads cannot punch multiple holes. Use an SVG `<mask>` (white viewport
   rect, black rounded rects per target). The element stays lit; everything else recedes.
2. **Bracket geometry.** Draw corner brackets, not a rounded rectangle. A 1.5–2px accent stroke,
   4 corner paths, 12–16px arms, inset 3–4px. Respects the rectilinear language.
3. **One target, several targets, or a group** — all three are a first-class requirement:
   - *One*: single hole + single bracket pair.
   - *Several*: one hole per target, every target bracketed simultaneously.
   - *Group*: additionally draw a dashed hairline bounding box around the **union** of all targets,
     and put the count in the chip (`3 elements`).
4. **Anchored label.** A chip with a leader line to the target's top-left corner (or the group's
   union). It must be clamped inside the viewport, must never cover the target or its subject, and
   must never sit on top of unrelated content. Solid or frosted background + shadow.
5. **Live tracking.** Reposition on scroll (capture phase), resize, and layout change. The cleanest
   implementation is a `requestAnimationFrame` loop that writes only when a measured rect changed.
6. **Multi-step tours.** When the agent explains a sequence, it walks 2–4 steps with ‹ › controls,
   a `2/4` counter and a progress hairline in the chip.
7. **Auto-reveal.** If the target is out of view or inside a collapsed region, bring it into view by
   mutating `scrollTop` directly. **Never call `scrollIntoView`** — it breaks embedded previews.
8. **Discoverability.** Every agent answer that has a screen location ends with an explicit
   *show me on screen* action that invokes the pointing layer. If a claim cannot be pointed at,
   the feature is incomplete.
9. **Dismissible** by click, Esc, or timeout; the mask must never trap the user.

### 7.2 Addressing
Targets must be addressable by a **stable semantic id** on live DOM nodes (`data-od-id`), never by
class or by index, so the agent survives a re-render. Resolve ids **lazily, after** the view that
contains them has rendered. Resolve the target's owning view first and switch to it if needed.

### 7.3 Natural-language routing
An explicit pointing verb (`show me`, `where is`, `highlight`) must **always** route to pointing,
even when the noun also matches a data question — otherwise "where did I spend" answers with
numbers and points at nothing. Question particles (`what`, `how much`, `how`, `when`) are the only
things that force the data branch.

---

## 8. Delivery gates

Before shipping:

- [ ] No radius above 6px; no pill buttons; chamfers ≤3 per screen.
- [ ] One accent, ≤2 appearances per viewport; accent not used as "good"/"bad".
- [ ] Every figure in the ledger font with tabular numerals, right-aligned.
- [ ] Serif appears only in agent voice / editorial lede, nowhere as a heading.
- [ ] Three text tiers, all ≥4.5:1 on their surface; no fourth dimmed tier.
- [ ] Opening frame answers one written question in ≤2s, and that question is stated in the summary.
- [ ] Every verdict shows its components and an actionable lever.
- [ ] No fabricated FX rate, metric, or filler copy.
- [ ] Pointing punches real mask holes; brackets, group box, count, leader line, live tracking, Esc.
- [ ] Agent answers carry a *show me on screen* action.
- [ ] No `scrollIntoView` anywhere.
- [ ] `1px` borders, shadows only on the four floating surfaces.
- [ ] `120–200ms` precision easing; no springs; hover never dims text.
- [ ] `:focus-visible` on every focusable; targets ≥44px.
- [ ] Every `<section>`, heading, CTA, control and repeated card carries `data-od-id`.
- [ ] No placeholder, no `TODO`, no hotlinked asset, no overflow, no horizontal scroll on mobile.
- [ ] State persists to `localStorage` and the app restores its last position on load.