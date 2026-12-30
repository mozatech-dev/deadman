# DEADMAN design notes

**Direction: the interlock.** A dead man's switch is a gate that closes when the signal goes. One shape carries the
product: a disc cut in two. Open, calls pass through the gap. Closed, nothing does. It is the logo, the hero, the
kernel in the mission room, the invariant marks and the page transition.

**Ground and colour.** Control rooms were painted seafoam because operators stare at them for hours, and safety paint
has fixed meanings. The palette keeps those meanings everywhere:

| Token | Meaning |
| --- | --- |
| `--enamel` | the room |
| `--trip` red | hostile call, harm, broken proof |
| `--hold` yellow | the kernel, the switch |
| `--safe` mint | recovered, verified |
| `--paper` | the target SaaS, receipts |
| `--ink` | text, the verifier |

**Type.** Archivo with its width axis. Width is a state: letters widen when a thing is live and narrow when it is shut.
Spline Sans Mono is for calls, amounts and hashes only.

**Shape.** Full discs, half discs and capsules, separated by fill. No outlined rounded cards.

**Motion.** Gates slam (fast, stiff) and open slowly. Reveals open from the seam, like the jaws.
Everything respects `prefers-reduced-motion`.

**References.** nalarx.com for pacing only: pinned scenes, scroll-driven copy, colour as ground. Its dark theme, light
serif, pixel agents and framed panels are deliberately not used. Faber Birren's industrial colour code for the palette.


## Railway mission room extension

The established interlock design is preserved, not reskinned. New connection
status uses the existing safe mint for a five-service health-confirmed live run,
and safety yellow for unavailable/fallback states. The status badge remains
13px on mobile; warning text has 16px inset. Offline origin maps are dimmed and
the headline says "Connection lost", never "Mission running".
The mobile operating loop stays: five-service map → counterfactual outcome →
mission plan → policy/receipt, with four sticky intervention controls.
