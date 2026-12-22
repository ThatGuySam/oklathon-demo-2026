# Projectors for the front wall

- `Tease:` How much light each projector layout puts on the wall. Real models are still to be added.
- `Lede:` The product research is not done. This memo holds the wall arithmetic and the list of facts still to look up.
- `Why it matters:` Do not rent from this memo yet. It names no model, because no spec sheet was read.
- `Go deeper:` [Earlier projection research](../projection/memo.md) and its [source log](../projection/sources.md).

- Date: 2026-12-22
- Status: incomplete. Web search and page reading were blocked during this work. No new page was opened.

## What is missing

- `studio/data/projectors.json` is an empty list. The brief asked for 14 to 20 real projectors.
- There is no evidence here about which models rental houses supply or mapping crews use.
- There are no rental prices.
- There is no sourced comparison of ANSI, ISO 21118 and centre lumens.
- There is no sourced figure for loss from aging or picture mode.

People can still enter a projector by hand in the app. The starting values there are examples, not a product.

## Light on the wall

This is arithmetic, not a measurement. The wall is 29.3 m by 7.8 m. Each picture has a 16:10 shape. Light is taken as even across the picture. Numbers are for 10,000 lumens per projector, so 20,000 lumens gives twice as much. They are before any loss and leave out street light.

| Layout | Each picture | Picture height used by the wall | Light away from overlaps |
|---|---|---|---|
| One projector, full width | 29.3 m by 18.3 m | 43% | 19 lux |
| Two side by side, overlap of 10% of the wall | 16.1 m by 10.1 m | 77% | 62 lux |
| Three side by side, sized to the wall height | 12.5 m by 7.8 m | 100% | 103 lux |

What this shows:

- One projector wastes more than half its light above and below the wall.
- Going from one to two projectors raises the light by about 3.3 times, not 2 times. Less light misses the wall.
- With three, height sets the size. The pictures then overlap by about 4.1 m at each join.
- A stack of projectors on the same picture adds their light together.

Distance is the throw ratio times the picture width [70](https://phasevoid.com/guides/projection-mapping/). At a throw ratio of 1.0, the lens sits about 29 m, 16 m or 12.5 m from the wall in the three layouts. Measure the clear depth of the parking lot before choosing a lens.

## Rated light and real light

The earlier review logged one guide that says to treat calibrated output as about half of rated lumens [81](https://www.projectorcentral.com/How-Bright-Should-Your-Projector-Be.htm). The log's wording for that row is reversed, so check the page. It was not opened again for this memo. It is general advice, not a figure for large rental projectors.

Digital keystone also costs brightness. Placement and optical lens shift are better [46](https://www.projectorcentral.com/Understanding-Lens-Offset-and-Lens-Shift.htm).

## How to add a real projector

1. Read the maker's spec sheet or manual. Add its address and the date read to `sources`.
2. Copy the lumens and record the basis the maker states. Use `unstated` if there is none.
3. For a model with changeable lenses, use one named lens. Name it in `notes`.
4. Convert lens shift to a fraction of the picture height, measured from the centre. Copy the maker's wording into `notes`.
   - If 100% means the full picture height, 50% becomes 0.5.
   - If 100% means half the picture height, 50% becomes 0.25.
   - If the maker does not say which, look for a diagram in the manual. Do not guess.
5. Use `null` for an unknown contrast, noise, power or weight.

The app refuses to load a built-in projector with no source or with an impossible value.

## Still to look up

- Rental lists from several houses, with the lens each one supplies.
- Spec sheets for the groups in the brief: 10,000 to 30,000 lumens and up, 5,000 to 9,000, 3,000 to 5,000, short throw, and outdoor rated.
- The lumens standards, from the standards bodies or maker explanations.
- Brightness in each picture mode, and light output over the life of a laser or lamp.
- Rental prices, only where a page states them.
