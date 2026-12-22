# Light on the StarSpace46 walls

- `Tease:` What the light model assumes, and what still needs a source.
- `Lede:` The model is written, but its outside numbers have not been checked against any page.
- `Why it matters:` The ratings and the "good from" time depend on these numbers.
- `Go deeper:` [Site values](../../../studio/data/site.json), [studio plan](../../plans/2026-12-22-studio.md).

- Date: 2026-12-22
- Status: **incomplete**. Web access was blocked during this work, so no page was opened. The numbers below came from general knowledge. Treat them as assumptions until each one has a source.

## Do this first

1. Measure the front wall with a light meter after dark, with the canopy lamps on and then off. Street light sets the best contrast you can get, and the value here is a guess.
2. Check the sun times against the NOAA solar calculator for four dates, one in April 2027.
3. Find a source for each row marked "no" below.

## Numbers in the model

| What | Value used | Source opened? |
|---|---|---|
| Clear sky on level ground, sun up | 800 + 15,500 × sin(elevation)^0.5 lux | no |
| Partly cloudy sky, sun up | 300 + 45,000 × sin(elevation) lux | no |
| Overcast sky, sun up | 300 + 21,000 × sin(elevation) lux | no |
| Direct sun, facing it | 127,500 × exp(-c / sin(elevation)) lux. c is 0.21 clear, 0.8 partly cloudy. None when overcast | no |
| Clear twilight, sun at -6, -12 and -18 degrees | About 3.4, 0.008 and 0.0006 lux | no |
| Cloudy twilight | The clear curve times 0.375 | no |
| Full moon, facing it, above the air | 0.32 lux, falling with phase | no |
| Street and parking-lot light on the wall | 5 lux | no |
| Canopy lamps, average on the front wall | 20 lux | no |
| Aged grey concrete, diffuse reflectance | 0.3 | no |
| Dry and wet pavement, diffuse reflectance | 0.2 and 0.1 | no |

## Contrast ratings

Contrast is (white + ambient) / (black + ambient).

| Rating | Contrast from | Source opened? |
|---|---|---|
| Washed out | below 2 | no |
| Poor | 2 | no |
| Usable | 7 | no |
| Good | 15 | no |
| Excellent | 50 | no |

The 7, 15 and 50 steps are meant to follow the AVIXA image contrast standard. Check them against the standard before quoting it.

An [earlier review](../projection/memo.md) opened one page on projector brightness. It gives 13 to 18 lm/ft² for a dark room and about 60 lm/ft² for a lit room ([ProjectorCentral](https://www.projectorcentral.com/How-Bright-Should-Your-Projector-Be.htm)). That is about 140 to 190 lux and 650 lux. It is about indoor screens, not concrete buildings. No building-projection figure was found.

## Which way the building faces

**Not checked again.** The studio plan says the front wall faces south, azimuth 180 degrees within 1, from OpenStreetMap way 551559745. The model uses that value. To check it, take the two corners at the ends of the front wall, scale the longitude difference by the cosine of the latitude, and find the wall's direction. The wall faces 90 degrees from that, away from the building.

## How the wall is modelled

- Direct sun is scaled by the angle it hits the wall. It is zero when the sun is behind the wall.
- The canopy is 2.3 m deep with its underside at 7.09 m. It shades the wall from the top down as the sun climbs. The front average covers the wall below the canopy.
- The sky is treated as evenly bright. An open wall sees half of it. The canopy blocks part of that.
- Ground bounce and moonlight are counted under `sky`.
- Wall reflectance does not change the contrast, because it scales the picture and the ambient light together. It does change how bright the picture looks.

## What the model leaves out

- The west sky is brighter after sunset. The model spreads that light evenly.
- A wet wall is darker and can shine. Wet ground is only made darker, with no mirror image.
- Haze, humidity and dust in the beam.
- Glass. The windows will not hold the picture.
- Coloured street light, nearby signs and passing headlights.
- Trees and other buildings that block the sun or sky.
- Dimmer image edges, and light lost to keystone when a projector is tilted.
- Real black levels. Some makers quote contrast with the light source dimmed for black scenes. That makes black look better on paper than in a mixed picture.
