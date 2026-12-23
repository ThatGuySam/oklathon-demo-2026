# Light on the StarSpace46 walls

- `Tease:` What lights the wall at each hour, and how the app turns that into a rating.
- `Lede:` After dark, street light decides how good the picture looks. Nobody has measured it at this wall.
- `Why it matters:` At an assumed 10 lux of street light, a good picture needs about 141 lux from the projectors.
- `Go deeper:` [Every fact with its source](facts.md), [site values](../../../studio/data/site.json), [what to rent](../projectors/memo.md).

- Date: 2026-12-22
- Status: sourced and tested in code. Nothing has been measured at the building.

## Do this first

Measure the front wall after dark with a light meter. Hold it flat against the wall, facing out, at three heights, with nearby lamps on and then off. Put the number in the app.

## The numbers the app uses

| What | Value | Basis |
|---|---|---|
| Sun and sky, clear | A published table from 90 down to -18 degrees of sun height | [model](https://www.stjarnhimlen.se/comp/radfaq.html). The share that is direct sun is derived |
| Sun and sky, partly cloudy and overcast | IESNA formulas in daylight, cloud ratios measured in Japan at twilight | [formulas](https://scialert.net/fulltext/?doi=jas.2009.2144.2149), [measurements](https://www.jircas.go.jp/sites/default/files/publication/jarq/22-4-247-252_0.pdf) |
| Street and parking light on the wall | 10 lux | **Assumption.** Readings near street and parking lights run from about 1 to 40 lux ([Los Angeles](https://planning.lacity.gov/eir/1020SoFigueroa/DEIR/Appendix_B_Lighting_Study.PDF), [Hollywood](https://planning.lacity.gov/eir/CrossroadsHwd/deir/files/App_B.pdf)) |
| Canopy lamps | 20 lux average on the front wall | **Assumption.** No source found |
| Wall reflectance, dry | 0.25 | Literature: 0.20 to 0.40 for aged grey concrete ([paving group](http://overlays.acpa.org/Downloads/RT/RT3.05.pdf), [older measurements](https://escholarship.org/content/qt09b669b8/qt09b669b8.pdf)) |
| Wall reflectance, wet | Half of dry | Literature: 0.53 on average for 16 mixes ([Berkeley Lab](https://www.osti.gov/servlets/purl/820773)) |
| City glow at night, level ground | 0.07 lux clear, 0.79 overcast | **Assumption.** Measured near the centre of [Berlin](https://arxiv.org/pdf/2202.08258). No local figure found |
| Full moon | 0.32 lux above the air, less at a low angle or a part moon | Derived. Fits the 0.05 to 0.2 lux in [Kyba and others](https://gfzpublic.gfz.de/rest/items/item_2022891_4/component/file_2029888/content?download=true) |

The first draft used one simple formula for clear skies. It read too bright at low sun: 13,900 lux instead of 11,100 at 10 degrees, and 6,400 instead of 4,540 at 5 degrees. The table fixes that.

## What happens on April 17, 2027

The date is a placeholder. Times are Central Daylight Time.

- From about 17:04 the canopy shades the front wall from direct sun. This treats the canopy as endless, so a little sun may slip in at the west end.
- At about 18:29 the sun passes behind the wall, still 18 degrees up.
- Sunset is 20:05. Civil dusk is 20:31. Nautical dusk is 21:03.
- With a clear sky, level ground gets about 4.4 lux at 20:30 and 0.012 lux at 21:00.
- From about 21:00, street light is nearly all the light on the wall. Waiting longer does not help.

The app's sun times match the U.S. Naval Observatory within a minute on five dates. Its sun positions match the Observatory and NOAA at 28 stated times. Both sets are tests in `studio/src/light/light.test.ts`.

## Ratings

Contrast is (white + stray light) / (black + stray light). [Barco](https://sc-electronics.com/downloads/3d-projection-mapping-system-design-guide.pdf) uses the same formula.

| Rating in the app | Contrast from | Level in the standard |
|---|---|---|
| Washed out | below 2:1 | none |
| Poor | 2:1 | none, our choice |
| Usable | 7:1 | Passive viewing: people can make out pictures and text |
| Good | 15:1 | Basic decisions: people can read detail |
| Excellent | 50:1 | Analytical decisions: finest detail |
| Excellent, with a home cinema note | 80:1 | Full-motion video |

The levels come from ANSI/INFOCOMM 3M-2011, as restated by [Draper](https://www.draperinc.com/images/catalogs/brochures/screenperformanceambientlight_whitepaper.pdf) and [AV Interactive](https://www.avinteractive.com/news/ansi-standard-achieves-visibly-and-measurably-better-screen-images-06-09-2012/). The current version, [ANSI/AVIXA V201.01:2021](https://www.avixa.org/standards/image-system-contrast-ratio), is paid and was not read. These levels were written mostly for rooms and screens. No standard for buildings was found.

As a cross-check, Barco gives 10 to 300 lux on the surface for building mapping. [One practitioner](https://www.baptistejaze.com/en/blog/lumens-vs-lux-projection) asks for at least 200 in a city at night. That is stricter than our "good" at 10 lux of street light.

## Which way the building faces

South, checked again on 2026-12-22. The south edge of [OpenStreetMap way 551559745](https://www.openstreetmap.org/way/551559745) runs from 35.4667549, -97.5323932 to 35.4667566, -97.5320750. That is 28.9 m along and 0.19 m north, so the wall faces 179.6 degrees. The app uses 180. © OpenStreetMap contributors, ODbL.

## Sunlit ground before sunset

Sunny ground also lights the wall. The building and its canopy shade a strip of ground beside the front wall, and the strip grows as the sun drops behind it. The app works out that strip, so only the ground past it adds sunlight. At 19:00 on April 17 the shade reaches about 5 m out and the wall gets about 3,200 lux. This is geometry for an endless building, not a measurement. The rating is "washed out" either way, and the effect ends at sunset.

## What the rating covers

The rating is for the faintest part of the picture, not an average. The app names any part of the wall with no picture, and any part that is much fainter than the rest.

## What the model leaves out

- **Uneven sky.** The west stays brighter after sunset. The app spreads that light evenly.
- **Changing cloud.** Low, thick cloud at twilight can be about four times darker than our overcast figure.
- **Glass.** Windows will not hold the picture.
- **Lit signs.** One sign can outweigh every street lamp.
- **Trees, nearby buildings, haze and headlights.**
- **Uneven street light.** Real lamps light the bottom of a wall more than the top.
- **Wet walls.** Contrast stays the same, but the picture looks about half as bright.
