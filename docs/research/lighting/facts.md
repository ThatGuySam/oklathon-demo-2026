# Lighting facts for the wall simulator

- `Tease:` Sourced numbers for sun, sky, street light, concrete and projectors.
- `Lede:` Street light sets the contrast after dark, and nobody has measured it at this wall. Everything else here has a usable source.
- `Why it matters:` 15:1 contrast needs about 14 times the ambient light on the wall. At 10 lux of street light, that is 141 lux from the projectors.
- `Go deeper:` Each fact names its page. Gaps are listed at the end.

Every page was opened and read on 2026-12-22, unless a line says it was blocked.

**Labels**

| Label | Meaning |
|---|---|
| measured | Someone took readings and published them |
| standard | A standard, an official almanac, or a page that restates a standard |
| model | A published formula or table, not raw readings |
| maker | A manufacturer or seller says so |
| opinion | A practitioner's rule of thumb |
| derived | Worked out here from the sources named. Not found on any page |

"Elevation" is the sun's height above the horizon in degrees. Azimuth is degrees clockwise from north.

## 1. Daylight and twilight on level ground

### Table for the program

Horizontal illuminance in lux. The "sun" columns are the direct-sun share of the total beside them. Sky light is total minus sun.
Interpolate the logarithm of lux against elevation. For sun columns, interpolate linearly, because they reach zero.

```csv
elevation_deg,clear_total,clear_sun,partly_total,partly_sun,overcast_total
90,129000,111000,103000,57300,21300
80,122000,105000,100000,55700,21000
70,114000,97800,93700,51100,20000
60,103000,87600,83100,43800,18500
50,87400,73200,69100,34400,16400
45,77800,64500,61200,29100,15100
40,67500,55200,52800,23600,13800
35,56900,45600,44200,18100,12300
30,46300,36200,35700,12900,10800
25,36300,27300,27400,8120,9170
20,27400,19300,19900,4200,7480
15,19200,12100,13400,1500,5740
10,11100,5290,8340,221,3950
8,8170,3050,6620,57,3220
6,5620,1320,5010,6,2500
5,4540,711,4220,1,2130
4,3550,292,2780,0,1460
3,2690,73,1840,0,1000
2,1920,6,1210,0,689
1,1270,0,799,0,473
0,759,0,527,0,325
-1,405,0,251,0,150
-2,189,0,115,0,63
-3,79.1,0,48,0,25.1
-4,29.9,0,18.9,0,9.16
-5,10.4,0,6.57,0,3.19
-6,3.41,0,2.16,0,1.04
-7,1.09,0,0.691,0,0.332
-8,0.348,0,0.221,0,0.107
-9,0.116,0,0.0736,0,0.0357
-10,0.0421,0,0.0267,0,0.0130
-11,0.0171,0,0.0109,0,0.00526
-12,0.00806,0,0.00511,0,0.00248
-13,0.00456,0,0.00289,0,0.00140
-14,0.00292,0,0.00185,0,0.000898
-15,0.00202,0,0.00128,0,0.000622
-16,0.00144,0,0.000914,0,0.000443
-17,0.00100,0,0.000635,0,0.000308
-18,0.000645,0,0.000409,0,0.000198
```

How each column was made:

| Column | Basis | Label |
|---|---|---|
| `clear_total` | Copied from source A, which lists 73 elevations | model |
| `clear_sun` | Source A total times the sun share from the source B formulas | derived |
| `partly_total`, `partly_sun`, `overcast_total` at 5 degrees and up | Source B formulas | model |
| Cloudy columns, 1 to 4 degrees | Joined on a log scale between the 0 and 5 degree values | derived |
| Cloudy columns, 0 to -8 degrees | Source A clear value times the cloudy-to-clear ratio measured in source C | derived |
| Cloudy columns, below -8 degrees | The ratio at -8 degrees, held constant. No source covers this range | derived, weak |

Below about -9 degrees, city sky glow and street light are larger than these numbers. Add the city glow in "Moon and night sky" below.

### Source A: clear sky, 90 to -18 degrees

[Radiometry and photometry in astronomy](https://www.stjarnhimlen.se/comp/radfaq.html), section 10. **Model.** Covers sun plus sky on a horizontal surface. It includes 759 lux at 0 degrees, 3.41 at -6, 0.00806 at -12 and 0.000645 at -18.

### Source B: sky formulas for sun above the horizon

**Model.** `h` is elevation. Results are in kilolux.

- Sky light on level ground: `A + B * sin(h)^C`
- Direct sun, facing it: `E0 * exp(-c / sin(h))`
- Direct sun on level ground: the line above times `sin(h)`

| Sky | A | B | C | c |
|---|---|---|---|---|
| Clear | 0.8 | 15.5 | 0.5 | 0.21 |
| Partly cloudy | 0.3 | 45 | 1 | 0.80 |
| Overcast | 0.3 | 21 | 1 | no direct sun |

- The constants are in [Estimation of Horizontal Illuminance for Clear Skies in Iran](https://scialert.net/fulltext/?doi=jas.2009.2144.2149), which credits the IESNA method. It uses 128 klx for `E0`. That paper found the method reads a little higher than its measurements.
- The clear and overcast sky formulas are also in the [Solar Energy Research Institute report TR-1703](https://www.osti.gov/servlets/purl/5761122), equations 2-17, 3-1 and 3-6. It uses 127.5 klx for `E0`, with a small seasonal correction. The table above uses 127.5 without that correction.
- The original IES document was not opened.

**Where A and B disagree.** Formula B gives more light at low sun: 13,900 lux against 11,100 at 10 degrees, and 6,400 against 4,540 at 5 degrees. At 60 degrees they agree within about 1 percent. The table uses A for clear skies because A runs smoothly into twilight.

### Source C: twilight measured under cloud

[Kishida, JARQ 22-4, 1989](https://www.jircas.go.jp/sites/default/files/publication/jarq/22-4-247-252_0.pdf), Table 1. **Measured** in Japan at 33 to 34.5 degrees north, close to Oklahoma City's latitude. Lux on a horizontal surface.

| Elevation | Clear 0/10 | Half cloud 5/10 | Overcast, middle cloud | Overcast, low cloud |
|---|---|---|---|---|
| 0 | 980 | 680 | 420 | 190 |
| -1 | 620 | 385 | 230 | 90 |
| -2 | 330 | 200 | 110 | 36 |
| -3 | 145 | 88 | 46 | 11.8 |
| -4 | 51.6 | 32.6 | 15.8 | 3.8 |
| -5 | 16.3 | 10.3 | 5.0 | 1.19 |
| -6 | 5.2 | 3.3 | 1.58 | 0.38 |
| -7 | 1.64 | 1.04 | 0.50 | 0.12 |
| -8 | 0.52 | 0.33 | 0.16 | not given |

- Half cloud gives about 0.63 of clear light through twilight. Middle cloud gives about 0.31. Low cloud gives about 0.07 from -4 down. **Derived.**
- The same table lists clear-sky values from two older studies. At -6 degrees they are 3 lux (Sharonov) and 4.31 lux (Kimball). So clear twilight is uncertain by about 1.7 times between studies.
- Low, thick cloud is about four times darker than the overcast column in the program table.

### Turning ground light into wall light

**Derived geometry**, for a wall facing azimuth 180:

- Direct sun on the wall = `sun_horizontal / sin(h) * cos(h) * cos(azimuth - 180)`. It is zero when the azimuth is below 90 or above 270.
- An open vertical wall sees half the sky. With an evenly bright sky, it gets half the horizontal sky light.
- Ground that reflects `r` of its light gives an open wall `0.5 * r` times the light on the ground. When a strip `a` metres wide beside a wall `H` metres high is in shadow, the sunlit rest gives `(sqrt(H^2 + a^2) - a) / H` of that, on average up the wall.
- With the sun behind the wall, the strip is the canopy's 2.3 m plus `H * cos(h) * |cos(azimuth - 180)| / sin(h)`.
- A real twilight sky is brighter towards the sunset. No numbers for a south wall in twilight were found, so an even sky is an assumption.

### Moon and night sky

| Fact | Value | Label | Source |
|---|---|---|---|
| Near-ideal full moon, moon at 55.5 degrees, level meter | 0.26 lux | measured | [Kyba, Mohar and Posch 2017](https://gfzpublic.gfz.de/rest/items/item_2022891_4/component/file_2029888/content?download=true) |
| Same moon, meter facing it | 0.30 lux | measured | same |
| Most full moons at mid-latitudes, at their highest | 0.05 to 0.2 lux | model | same |
| Upper limit, moon straight overhead | about 0.32 lux | model | same |
| Moon on level ground | `I0 * sin(moon elevation) * (d0 / distance)^2` | model | same, equation 1 |
| Clear moonless natural sky | 0.0006 to 0.0009 lux | model | [Jechow and others, clouds at night](https://arxiv.org/pdf/1807.10593) |
| Sky glow 0.3 km from Berlin's centre, clear | 0.073 lux | measured | [Berlin sky glow transect](https://arxiv.org/pdf/2202.08258) |
| Same place, overcast | 0.79 lux | measured | same |
| Same transect, 10.5 km out | 0.019 clear, 0.14 overcast | measured | same |

The Berlin paper's closing text gives 1.1 lux for overcast sky. Its table gives 0.79. The table value is used here.

City cloud reverses the daytime rule. At night, cloud over a city makes the ground brighter, about 11 times in central Berlin. No figure for Oklahoma City was found.

Moonlight and sky glow are both small beside a nearby street light.

## 2. Sun check values for Oklahoma City

Position 35.46685 N, 97.53223 W. Times are local clock time.

### Rise, set and dusk

**Standard.** Civil dusk is the sun at -6 degrees, nautical at -12, astronomical at -18.

| Date | Clock | Sunrise | Solar noon | Sunset | Civil dusk | Nautical dusk | Astronomical dusk |
|---|---|---|---|---|---|---|---|
| 2026-12-21 | CST, UTC-6 | 07:36 | 12:28 | 17:21 | 17:50 | 18:21 | 18:52 |
| 2027-03-20 | CDT, UTC-5 | 07:34 | 13:38 | 19:42 | 20:07 | 20:37 | 21:07 |
| 2027-04-17 | CDT, UTC-5 | 06:55 | 13:30 | 20:05 | 20:31 | 21:03 | 21:35 |
| 2027-06-21 | CDT, UTC-5 | 06:15 | 13:32 | 20:49 | 21:19 | 21:56 | 22:37 |
| 2027-10-15 | CDT, UTC-5 | 07:36 | 13:16 | 18:55 | 19:21 | 19:50 | 20:19 |

Sources, all U.S. Naval Observatory:

- Rise, set, noon and civil dusk: [one-day service](https://aa.usno.navy.mil/api/rstt/oneday?date=2027-04-17&coords=35.46685,-97.53223&tz=-6&dst=true). Change `date` for the other rows.
- Nautical dusk: [2027 table](https://aa.usno.navy.mil/calculated/rstt/year?ID=AA&year=2027&task=3&lat=35.4669&lon=-97.5322&label=&tz=6.00&tz_sign=-1&submit=Get+Data) and [2026 table](https://aa.usno.navy.mil/calculated/rstt/year?ID=AA&year=2026&task=3&lat=35.4669&lon=-97.5322&label=&tz=6.00&tz_sign=-1&submit=Get+Data).
- Astronomical dusk: [2027 table](https://aa.usno.navy.mil/calculated/rstt/year?ID=AA&year=2027&task=4&lat=35.4669&lon=-97.5322&label=&tz=6.00&tz_sign=-1&submit=Get+Data). Use `year=2026` for the December row.
- The yearly tables use standard time. One hour was added here for daylight time.

### Sun position at stated times

"USNO" is the [altitude and azimuth service](https://aa.usno.navy.mil/calculated/altaz?body=10&date=2027-04-17&intv_mag=10&lat=35.46685&lon=-97.53223&label=&tz=6.00&tz_sign=-1&height=0&submit=Get+Data), converted from standard time. "NOAA" is the output of the calculation code behind the [NOAA solar calculator](https://gml.noaa.gov/grad/solcalc/), taken from its [main.js](https://gml.noaa.gov/grad/solcalc/main.js) and run at this position. NOAA elevation includes its bending-of-light correction. **Standard.**

| Date | Clock time | USNO elevation | USNO azimuth | NOAA elevation | NOAA azimuth |
|---|---|---|---|---|---|
| 2026-12-21 | 09:00 CST | 13.3 | 132.0 | 13.28 | 131.98 |
| 2026-12-21 | 12:00 CST | 30.7 | 172.4 | 30.74 | 172.44 |
| 2026-12-21 | 15:00 CST | 21.1 | 217.1 | 21.07 | 217.15 |
| 2026-12-21 | 17:00 CST | 3.1 | 238.3 | 3.13 | 238.33 |
| 2026-12-21 | 17:40 CST | -4.3 | 244.1 | -4.17 | 244.10 |
| 2026-12-21 | 18:10 CST | -9.8 | 248.1 | -9.79 | 248.15 |
| 2027-03-20 | 09:00 CDT | 16.6 | 102.4 | 16.64 | 102.39 |
| 2027-03-20 | 13:00 CDT | 53.4 | 164.1 | 53.44 | 164.11 |
| 2027-03-20 | 17:00 CDT | 31.2 | 244.6 | 31.16 | 244.56 |
| 2027-03-20 | 19:00 CDT | 7.8 | 264.6 | 7.77 | 264.58 |
| 2027-03-20 | 20:00 CDT | -4.5 | 273.3 | -4.47 | 273.34 |
| 2027-04-17 | 09:00 CDT | 24.4 | 94.4 | 24.45 | 94.42 |
| 2027-04-17 | 13:00 CDT | 64.2 | 163.0 | 64.23 | 163.03 |
| 2027-04-17 | 17:00 CDT | 36.4 | 255.9 | 36.42 | 255.90 |
| 2027-04-17 | 19:00 CDT | 12.2 | 274.5 | 12.23 | 274.54 |
| 2027-04-17 | 20:00 CDT | 0.6 | 283.1 | 0.57 | 283.09 |
| 2027-04-17 | 20:30 CDT | -5.8 | 287.5 | -5.73 | 287.53 |
| 2027-04-17 | 21:00 CDT | -11.5 | 292.2 | -11.50 | 292.21 |
| 2027-06-21 | 09:00 CDT | 30.8 | 81.7 | 30.75 | 81.68 |
| 2027-06-21 | 13:00 CDT | 76.1 | 147.9 | 76.12 | 147.90 |
| 2027-06-21 | 17:00 CDT | 43.7 | 269.7 | 43.71 | 269.70 |
| 2027-06-21 | 20:00 CDT | 8.1 | 293.1 | 8.14 | 293.12 |
| 2027-06-21 | 21:00 CDT | -2.8 | 301.6 | -2.69 | 301.60 |
| 2027-10-15 | 09:00 CDT | 15.5 | 112.8 | 15.54 | 112.77 |
| 2027-10-15 | 13:00 CDT | 45.8 | 174.4 | 45.76 | 174.37 |
| 2027-10-15 | 17:00 CDT | 21.3 | 241.6 | 21.27 | 241.59 |
| 2027-10-15 | 18:30 CDT | 4.3 | 256.2 | 4.31 | 256.24 |
| 2027-10-15 | 19:00 CDT | -1.9 | 260.6 | -1.68 | 260.61 |

- Allow 0.2 degrees in tests just below the horizon. The two services treat bending of light differently there.
- NOAA says its calculator is no longer maintained and that it cannot guarantee accuracy. The two services agree here, so either is safe to test against.

### What this means for a south wall

**Derived** from the USNO azimuths:

- 2027-04-17: the sun passes azimuth 270 at about 18:29 CDT, while still 18 degrees up. No direct sun reaches the wall after that, about 95 minutes before sunset.
- 2027-06-21: the sun is behind the wall before about 10:02 and after about 17:02 CDT.
- 2026-12-21: the sun sets at about azimuth 241, so it can shine on the wall until sunset.
- 2027-04-17, clear sky, level ground: about 4.4 lux at 20:30 and 0.012 lux at 21:00.
- On 2027-04-17 the moon is 88 percent lit, rises at 16:59 and is highest at 23:16, says the USNO one-day service. Full moon is 2027-04-20.

## 3. Street and parking-lot light on vertical surfaces

| Setting | Vertical lux | Label | Source |
|---|---|---|---|
| Downtown Los Angeles, seven kerbside points near street lights | 12.9 to 39.8 | measured, 3 ft up | [1020 S. Figueroa lighting study](https://planning.lacity.gov/eir/1020SoFigueroa/DEIR/Appendix_B_Lighting_Study.PDF) |
| Hollywood, quieter street with street lights | 2.1 | measured, 3 ft up | [Crossroads lighting study](https://planning.lacity.gov/eir/CrossroadsHwd/deir/files/App_B.pdf) |
| Hollywood, other points near street or flood lights | 3.8 to 9.7 | measured | same |
| Hollywood, close to parking-lot flood lights | 29 | measured | same |
| Windows near a lamp on 8 m residential streets, Taiwan | up to 11.5 | measured | [Light trespass study, Taiwan](https://www.irbnet.de/daten/iconda/CIB_DC23139.pdf) |
| Windows halfway between lamps, ground floor, same streets | up to 1.9 | measured | same |
| Windows facing lit shop signs, Taiwan | 30 to 50 in most commercial districts | measured | same |
| Parking lot, lowest allowed vertical level, basic | 0.1 fc, about 1.1 | standard, 1998 edition | [US Department of Energy parking guide](https://www.energy.gov/sites/prod/files/2014/02/f7/parking_lots_guide.pdf), quoting IES RP-20-98 |
| Parking lot, lowest allowed vertical level, enhanced security | 0.25 fc, about 2.7 | standard, 1998 edition | same |
| Limit at windows in city zone E4 | 25 before curfew, 5 after | standard | [Photometer study](https://pmc.ncbi.nlm.nih.gov/articles/PMC11621427/), quoting CIE 150:2017 |

- The parking values are minimums at the darkest point, not averages. The same guide gives horizontal averages of 1 fc and 2.5 fc for early design, about 11 and 27 lux.
- A newer edition of the parking standard may differ. It was not opened.
- Light falls with height. In the Taiwan simulation, a lamp gave 12.0 lux at the ground floor, 7.6 one floor up and 1.9 two floors up. **Model.**
- A sensible slider is 1 to 40 lux. Start at 10 until someone measures. **Derived, an assumption.**

**Measure this one.** Hold a light meter flat against the wall, facing out, after dark. Do it at three heights, with nearby lamps on and off.

## 4. How much light grey concrete returns

| Surface | Reflectance | Band | Label | Source |
|---|---|---|---|---|
| Grey pavement concrete, weathered | 0.20 to 0.30 | all sunlight | maker group, field values | [American Concrete Pavement Association RT3.05](http://overlays.acpa.org/Downloads/RT/RT3.05.pdf) |
| Grey pavement concrete, new | 0.35 to 0.40 | all sunlight | maker group, field values | same |
| Old concrete, average | 0.22 | all sunlight | measured, older data | [Taha, Sailor and Akbari](https://escholarship.org/content/qt09b669b8/qt09b669b8.pdf) |
| 16 grey-cement mixes after lab weathering, dry | 0.20 to 0.44, mean 0.30 | all sunlight | measured. Mean derived | [Levinson and Akbari, LBNL-48334](https://www.osti.gov/servlets/purl/820773), Figure 5 |
| Same 16 mixes, wet | 0.10 to 0.22, mean 0.16 | all sunlight | measured. Mean derived | same |
| Rough concrete | 0.20 to 0.30 | visible | handbook, no method given | [Engineering ToolBox](https://www.engineeringtoolbox.com/light-material-reflecting-factor-d_1842.html) |
| Light grey concrete | 0.25, or 0.40 when smooth | visible | maker | [Decrolux](https://decrolux.com.au/learning-centre/2025/approximate-reflectance-values-of-typical-building-finishes) |
| Smooth grey concrete | 0.25 to 0.40 | visible | maker | [Facade Lighting Dubai](https://facadelightingdubai.com/design/concrete-exposed-aggregate/) |

- Use 0.25 for aged grey concrete, with a range of 0.20 to 0.40. **Derived.**
- Most measured values cover all sunlight, not only visible light. The Berkeley report warns the two can differ, because visible light is only 43 percent of solar energy. No measured visible value for an aged concrete wall was found.
- Reflectance does not change contrast from ambient light. It scales picture and spill light together. It does change how bright the wall looks.
- Brightness in cd/m2 = lux times reflectance divided by pi, for a matte wall.

## 5. How bright and how contrasty is enough

### Contrast

**Standard**, as restated by [Draper](https://www.draperinc.com/images/catalogs/brochures/screenperformanceambientlight_whitepaper.pdf) and [AV Interactive](https://www.avinteractive.com/news/ansi-standard-achieves-visibly-and-measurably-better-screen-images-06-09-2012/), whose author helped write it. The standard is ANSI/INFOCOMM 3M-2011.

| Level | Lowest contrast | Meaning |
|---|---|---|
| Passive viewing | 7:1 | People can make out pictures and text |
| Basic decisions | 15:1 | People can read detail |
| Analytical decisions | 50:1 | Finest detail |
| Full-motion video | 80:1 | Home cinema and screening rooms |

- The current version is [ANSI/AVIXA V201.01:2021](https://www.avixa.org/standards/image-system-contrast-ratio). AVIXA says it still has four levels and covers temporary systems. The free page does not list the ratios. The full text is paid and was not read.
- The ANSI preview page was blocked.
- The standard describes the whole system, including room light. It does not use the contrast figure on a projector's data sheet.
- Draper recommends 25:1 for mixed use. **Maker.**
- AV Interactive says most ordinary front projection measured only 2:1 to 10:1. **Opinion.**
- One building-projection firm says projected light should be four times the ambient light ([videomapping.store](https://videomapping.store/building-projection-mapping-how-why-and-how-much/)). That works out to 5:1. **Opinion.**

These levels were written mostly for rooms, work and screens. No standard for contrast on outdoor buildings was found.

**Projected light needed, as a multiple of ambient light on the wall.** `C` is the contrast wanted, `N` is the projector's own full on/off contrast. Lux = `ambient * (C - 1) / (1 - C / N)`. **Derived**, using N = 2200:

| Contrast | Times ambient | At 2 lux | At 10 lux | At 25 lux |
|---|---|---|---|---|
| 5:1 | 4.0 | 8 lux | 40 lux | 100 lux |
| 7:1 | 6.0 | 12 lux | 60 lux | 150 lux |
| 15:1 | 14.1 | 28 lux | 141 lux | 352 lux |
| 50:1 | 50.1 | 100 lux | 501 lux | 1,250 lux |
| 80:1 | 82 | 164 lux | 820 lux | 2,050 lux |

Barco gives the same formula, (white + ambient) / (black + ambient), in its [mapping design guide](https://sc-electronics.com/downloads/3d-projection-mapping-system-design-guide.pdf). **Maker.**

### Brightness

| Case | Figure | Label | Source |
|---|---|---|---|
| Building mapping, whole range | 10 to 300 lux on the surface | maker | [Barco design guide](https://sc-electronics.com/downloads/3d-projection-mapping-system-design-guide.pdf) |
| Outdoor night, little stray light | 100 minimum, 150 comfortable, 200+ best | opinion | [Baptiste Jaze](https://www.baptistejaze.com/en/blog/lumens-vs-lux-projection) |
| Outdoor night, city | 200 minimum, 250 comfortable, 300+ best | opinion | same |
| Outdoor twilight | 300 minimum, 500 comfortable, 800+ best | opinion | same |
| Daylight out of the sun | 1,000+ minimum, rarely viable | opinion | same |
| Arc de Triomphe show target | 200 to 300 lux | opinion | same |
| Cinema screen centre | 14 foot-lamberts, about 48 cd/m2 | standard, quoted | [Luhhu](https://luhhu.com/blog/projection-mapping-explained-from-concept-to-execution), quoting SMPTE 431-1 |
| Dark-room home cinema | 13 to 18 lumens per square foot, about 140 to 190 lux | opinion | [ProjectorCentral](https://www.projectorcentral.com/How-Bright-Should-Your-Projector-Be.htm) |
| Floodlit building, average | 4, 6 or 12 cd/m2 for dark to bright surroundings | standard, quoted | [Architectural lighting study](https://www.mdpi.com/2071-1050/14/7/3934), quoting CIE 094 |

Lux needed on concrete to reach those floodlighting levels. **Derived:**

| Target | Reflectance 0.20 | 0.25 | 0.30 |
|---|---|---|---|
| 4 cd/m2 | 63 | 50 | 42 |
| 6 cd/m2 | 94 | 75 | 63 |
| 12 cd/m2 | 188 | 151 | 126 |

This lines up with the practitioner range of 100 to 300 lux. A projected picture is usually darker than full white, so real scenes average less than these figures.

Lumen rules of thumb by building size:

| Facade | Lumens | Label | Source |
|---|---|---|---|
| 10 to 20 m wide | 15,000 to 25,000 | opinion | [videomapping.store](https://videomapping.store/building-projection-mapping-how-why-and-how-much/) |
| 20 to 40 m wide | 25,000 to 50,000 | opinion | same |
| Medium building | 12,000 to 20,000 | maker | [SMX](https://www.smxprojector.com/building-projection-mapping.html) |
| Night architectural work | 20,000 to 40,000 | opinion | [Waves System](https://waves-system.com/en/actualites/video-projector-for-video-mapping/) |

The sources do not agree closely. Prefer lux on the wall over lumens per building.

## 6. Lumens on the box and light lost on the way

### What each number means

| Number | Meaning | Label | Source |
|---|---|---|---|
| ANSI lumens | Average of nine points across the picture | maker | [Barco design guide](https://sc-electronics.com/downloads/3d-projection-mapping-system-design-guide.pdf) |
| ISO/IEC 21118 | The figure is a production average. A unit may ship at no less than 80 percent of it | standard | [ISO/IEC 21118:2020 preview, clause 5](https://cdn.standards.iteh.ai/samples/74674/ef435431229d4d48827516c8fd580b16/ISO-IEC-21118-2020.pdf) |
| Centre lumens | Measured at the middle of the picture only | maker | [Panasonic RQ22K](https://docs.connect.panasonic.com/projector/products/rq22k/spec/) |

The same 80 percent floor covers contrast and evenness. The preview leaves out the annex that sets the measuring method.

### Same projector, different numbers

**Maker.** Ratios are derived.

| Model | Centre | ANSI | ISO | Centre / ANSI | ISO / ANSI | Source |
|---|---|---|---|---|---|---|
| Barco UDX-W26 | 26,000 | 25,000 | 28,000 | 1.04 | 1.12 | [sheet](https://assets.barco.com/m/14433dda30d586fb/original/UDX-W26-en-Spec-sheet.pdf) |
| Barco UDX-W32 | 32,000 | 31,000 | 34,000 | 1.03 | 1.10 | [sheet](https://assets.barco.com/m/b4dff8a6139799a/original/UDX-W32-en-Spec-sheet.pdf) |
| Barco UDX-W40 | 40,000 | 39,000 | 43,000 | 1.03 | 1.10 | [guide](https://sc-electronics.com/downloads/3d-projection-mapping-system-design-guide.pdf) |
| Panasonic PT-RQ25K | 21,000 | 20,000 | 20,000 | 1.05 | 1.00 | [sheet](https://docs.connect.panasonic.com/projector/download/catalog/pdf/PT_RQ25K_S_2P_ctlg_Eng.pdf) |
| Panasonic PT-RQ50K | 51,000 | 50,000 | 50,000 | 1.02 | 1.00 | [sheet](https://docs.connect.panasonic.com/projector/download/catalog/pdf/PT_RQ50K_2P_ctlg_Eng_PC.pdf) |

- To convert, divide centre lumens by about 1.04. For Barco ISO figures, divide by about 1.10. For Panasonic, ISO equals ANSI.
- There is no fixed conversion in the text read. [NexiGo](https://www.nexigo.com/blogs/conversation/ansi-lumens-vs-iso-lumens-what-s-the-real-difference) says "ANSI times 0.8 equals ISO" is a myth that misreads the 80 percent floor. **Maker.**
- Jaze warns that peak or centre lumens can overstate real output by 20 to 40 percent. The big-venue sheets above show 2 to 5 percent for centre lumens. **Opinion.**

### Light lost

| Loss | Size | Label | Source |
|---|---|---|---|
| Good-colour mode against brightest mode, Epson EB-PU2216B | 12,530 of 16,714 lumens, 25 percent less | measured | [ProjectorCentral](https://www.projectorcentral.com/Epson-EB-PU2216B-Laser-Projector-Review.htm) |
| Same, Epson L890E | 6,505 of 8,721, 25 percent less | measured | [ProjectorCentral](https://www.projectorcentral.com/epson-powerlite-l890e-laser-projector-review.htm) |
| Same, Epson QL7000 | 8,310 of 10,103, 18 percent less | measured | [ProjectorCentral](https://www.projectorcentral.com/epson-ql7000-4k-laser-projector-review.htm) |
| Quiet mode | 27 to 29 percent less | measured | EB-PU2216B and L890E reviews |
| Zoom lens, widest to longest | 28.7 percent on EB-PU2216B, 17.15 percent on QL7000 | measured | same reviews |
| Lamp aging | Often as much as 25 percent in the first 500 hours, then slowly to 50 percent at end of life | opinion | [ProjectorCentral](https://www.projectorcentral.com/Which-Light-is-Right.htm) |
| Laser aging | 50 percent at 20,000 hours in normal mode, 24,000 in eco | maker | [Panasonic RQ22K](https://docs.connect.panasonic.com/projector/products/rq22k/spec/) |
| Laser halfway, if the fall is a straight line | About 75 percent left at 10,000 hours | maker, simple model | [Projector Sourcing](https://projectorsourcing.com/resources/laser-projector-lifespan-maintenance.html) |
| Whole chain, projector to wall | About 0.65 of rated lumens arrives | opinion | [Baptiste Jaze](https://www.baptistejaze.com/en/blog/lumens-vs-lux-projection) |

- In all three reviews the brightest mode slightly beat the rated lumens. So the loss for a good-colour mode, counted from the rating, was 17 to 22 percent. **Derived.**
- The PU2216B's brightest mode was "overwhelmingly green", says the review.

Suggested share of rated lumens reaching the wall. **Derived assumptions, for `lightLoss`:**

| Case | Share |
|---|---|
| Newer laser, good-colour mode, middle of zoom | 0.65 |
| Laser near 10,000 hours, good-colour mode | 0.50 |
| Lamp past 500 hours, good-colour mode | 0.50 |
| Any unit at end of rated life | 0.35 |

These shares do not include light that misses the wall or an angled beam. Count those in the geometry.

## 7. Other things that change the picture

1. **Power supply.** Some big projectors dim on ordinary US 120 V power. The Panasonic RQ22K drops to about 50 percent. The RQ25K is limited to about 15,000 of its 20,000 lumens. Full output needs 200 to 240 V. **Maker**, [RQ22K](https://docs.connect.panasonic.com/projector/products/rq22k/spec/), [RQ25K](https://docs.connect.panasonic.com/projector/download/catalog/pdf/PT_RQ25K_S_2P_ctlg_Eng.pdf). This may be the largest surprise on site.
2. **Wet wall.** Wet grey concrete kept 0.41 to 0.79 of its dry reflectance, about 0.53 on average. Ratios are **derived** from **measured** values in [LBNL-48334](https://www.osti.gov/servlets/purl/820773). The picture gets about half as bright. Contrast from ambient light stays about the same.
3. **Black is never darker than the wall.** Projectors only add light. Dark scenes show the wall as street light leaves it. **Opinion**, [FindMyProjector](https://findmyprojector.com/guides/how-many-lumens-for-projection-mapping), and it follows from the contrast formula.
4. **Advertised contrast.** Barco's UDX-W32 is 2,200:1 full on/off, and 20,000:1 with dynamic black. **Maker**, [sheet](https://assets.barco.com/m/b4dff8a6139799a/original/UDX-W32-en-Spec-sheet.pdf). Use the lower figure for a scene with bright and dark parts. If a maker gives only a dynamic figure, treat it as optimistic. Outdoors, ambient light usually matters far more.
5. **Uneven picture.** ProjectorCentral measured 89.6 percent evenness on the EB-PU2216B and 83 to 87 percent on the QL7000. Panasonic rates its corners at 90 percent. **Measured** and **maker**, pages above.
6. **Cloud at night.** Low cloud over a city reflects its light back down. In central Berlin it added about 0.7 lux. **Measured**, [transect](https://arxiv.org/pdf/2202.08258). That matters only when street light is very low. Fresh snow with cloud reached 0.79 lux at another German site ([study](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC8320966/)).
7. **Shop signs.** One lit sign box added 17 lux at a window in Taiwan, and three added 52. **Reported**, [study](https://www.irbnet.de/daten/iconda/CIB_DC23139.pdf). One sign can outweigh every street lamp.
8. **Glass.** Much of the light passes through or bounces away. **Maker**, [SMX](https://www.smxprojector.com/building-projection-mapping.html). Draw windows as dark in the simulator. No figure was found.
9. **Photos mislead.** Long exposures make a projection look brighter than it does to the eye. Video at 24 to 30 frames can look darker. **Opinion**, [Baptiste Jaze](https://www.baptistejaze.com/en/blog/lumens-vs-lux-projection). This supports separate "eye" and "camera" views.
10. **Dark scenes need the most care.** Jaze sizes a show for its dark scenes, not its white ones. **Opinion**, same page.

## Gaps

- Street light at this wall has not been measured. It is the most important unknown.
- No light readings for Oklahoma City were found, for sky glow or streets. A local report on the colour of the city's LED lamps could not be opened.
- No measured vertical light on a south wall in twilight was found.
- Cloudy twilight below -8.5 degrees is a guess.
- No measured visible reflectance for an aged concrete wall was found.
- AVIXA V201.01:2021, IES RP-20, CIE 094 and CIE 150 were read only through other pages.
- No facade lux target from Christie, Epson or Panasonic was found. Barco's 10 to 300 lux is the only maker figure.
- Haze, dust in the beam and headlights were not sourced.
