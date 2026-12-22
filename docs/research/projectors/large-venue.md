# Large-venue projectors: notes

- `Tease:` Nine of these ten large projectors have lit a named building.
- `Lede:` For the tenth, the Barco UDM-4K22, we found rental stock but no named show.
- `Why it matters:` Makers count brightness and lens shift in different ways, and two models use lamps that dim with use. Comparing the raw numbers would mislead.
- `Go deeper:` [How to read the numbers](#read-this-before-using-the-numbers), [rental prices](#rental-prices-stated-on-a-page) and [what is not confirmed](#not-confirmed).

All pages were opened and read on 2026-12-22, unless marked blocked. The data is in `projectors-large.json`: 10 models, 4 makers.

## Read this before using the numbers

- **Lumens are not all the same kind.** Panasonic and Epson state ISO 21118 lumens. Barco and Christie state several kinds, and we use ANSI, the lower one. Barco's sheet for the HDX-W20 FLEX gives centre lumens only. That flatters it. [ProjectorCentral](https://www.projectorcentral.com/Barco-HDX-W20_FLEX.htm) lists 18,500 ANSI for it.
- **"ISO lumens" on Christie and Barco sheets run about 10 to 16% above their own ANSI figures.** Do not compare those with ANSI.
- **Lens shift uses two systems.** Barco and Christie count percent of half the image. We divide by two. Panasonic and Epson are read as percent of the full image.
  - Barco: its [lens primer](http://cdn-docs.av-iq.com/other/PGWU-62L_LenManual.pdf) says most makers, "including Barco", use the half-image method.
  - Christie: its [Mirage 4K manual](https://pdf.myprojectorlamps.com/projector-manuals/pdf/CHRISTIE/CHRISTIE%20MIRAGE%204K.pdf) heads the table "% of Half Height". Its [E Series manual](https://www.christiedigital.com/globalassets/resources/public/020-000287-01-e-series-user-manual.pdf) says the same. The Griffyn and Boxer lens tables do not repeat the definition.
  - Panasonic says "from center of screen". Epson draws "V × 65%" from the lens centre. Neither prints the words "full height", so this is our reading.
- **Contrast is mixed.** Barco, Boxer and Epson values are not dynamic. Panasonic only gives 20,000:1 with dynamic contrast on.
- **None is listed as weatherproof.** The pages we read give no weather rating. Outdoor shows need a cover or enclosure. Hexogon built its own for the Boxer show below.

## Is each model really used for mapping?

| Model | Evidence | Kind |
|---|---|---|
| Panasonic PT-RZ21K | 3 units on The Deep, Hull, for the smaller areas ([Panasonic](https://eu.connect.panasonic.com/gb/en/case-studies/creating-cultural-splash-hull)). 30 PT-RQ22K and PT-RZ21K on Stockholm City Hall, split not given ([AV News](https://avnewsonline.com/panasonic-helps-nobel-celebrate-space-with-spectacular-projection-mapping-in-stockholm/)). Rented by [4Wall](https://www.4wall.com/rentals/9758861/panasonic-pt-rz21k-series-3-chip-dlp-laser-projector-21-000-lumens) | Building |
| Panasonic PT-RZ31K | 14 units on The Deep, Hull (same page). 15 on the Budapest Parliament and 6 on Buda Castle ([Panasonic](https://eu.connect.panasonic.com/gb/en/case-studies/projection-mapping-50-laser-projectors-hungary)) | Building |
| Panasonic PT-RQ35K | 25 units on the Budapest Parliament, with 4.6-7.4:1 lenses; the page gives a 250 m throw (same page). 30 "PT-RQ35" units at Notre-Dame, Paris ([AV Magazine](https://www.avinteractive.com/markets-news/live-events/notre-dame-cathedral-reopens-with-30-projector-mapping-09-12-2024/)); [LIVE](https://www.livemag.online/post/divine-integration) names the PT-RQ35K | Building |
| Barco UDX-4K32 | 2 units on Castel dell'Ovo, Naples: about 60 x 40 m from over 100 m ([AV Magazine](https://www.avinteractive.com/news/projection/barco-inspires-digital-artist-franz-cerami-brighten-city-naples-03-03-2021/), which misprints the model name). 4 on the Grand Théâtre de Genève ([AV Alliance](https://avalliance.com/news/over-25-stunning-projection-mapping-examples/)). 1 on a Stockholm tower ([Centas](https://www.centas.se/en/cases/facade-projection-hotorgsskrapan/)). Rented by [4Wall](https://www.4wall.com/rentals/9758568/barco-udx-4k32-dlp-laser-projector-31-000-lumens) | Building |
| Barco UDM-4K22 | Rental stock at [Rentex](https://www.rentex.com/wp-content/uploads/2020/01/Barco-UDM-4K22-Spec-Sheet-from-Rentex.pdf) and [Ashley](https://ashleyav.com/projector-rental-nyc/). Ashley [names it for mapping](https://ashleyav.com/projection-mapping-nyc-barco-projectors/), but prefers the UDM-4K30 for facades | Rental only |
| Barco HDX-W20 FLEX | 16 units, in stacked pairs, plus 4 larger Barcos on a 90.5 x 43.5 m facade in Kyiv ([Screenberry](https://screenberry.com/case-studies/kyiv-lights-festival-mapping-contest-grows-with-screenberry)). 8 at Siena cathedral, outdoors for months ([Installation](https://www.installation-international.com/technology/solutions-projection-mapping-spectacle-siena)). Rented by [4Wall](https://www.4wall.com/rentals/9758385/barco-hdx-w20-flex-projector-20-000-lumens) | Building |
| Christie Griffyn 4K32-RGB | 8 units on the Augustijnenkerk church, Netherlands ([video description on a dealer catalogue](http://catalog.visualsound.com/avcat/ctl993/index.cfm?manufacturer=christie&videos=15099)). In the rental catalogue at [Nationwide Video](https://nationwidevideo.com/gear/christie-griffyn-4k32-rgb-pure-laser-projector/) | Building |
| Christie Boxer 4K30 | 33 units on New Taipei City Hall, plus 9 on a cone-shaped tree ([rAVe](https://www.ravepubs.com/hexogon-solution-illuminates-new-taipei-city-spectacular-projection-mapping-show-using-christie-boxer-4k30-projectors/)). 16 on Hong Kong City Hall and 6 on the General Post Office ([Christie](https://www.christiedigital.com/en-gb/press-releases/christie-lights-up-lumieres-hong-kong-festival/)). Rented by [QED](https://m.qed-productions.com/equipment/christie-boxer-4k30) | Building |
| Epson EB-L30000U | EB-L30000UNL units on The Cathay, Singapore, count not given ([Systems Integration Asia](https://www.systemsintegrationasia.com/the-cathay-becomes-a-canvas-for-southeast-asian-storytelling-2/)). Rental stock at [Laser Saga](https://www.lasersaga.com/equipment-categories/video), Dubai, "for building mapping and stadiums" | Building |
| Epson EB-PU2220B | 12 units, permanent, on the Palladium concert hall in Carmel, Indiana ([Epson](https://news.epson.com/news/permanent-architectural-laser-projection)). Rented by [Bildkraft](https://www.bildkraft.tv/en/projection-laser-projectors-rental/laser-projectors-en/epson-eb-pu2220b/) | Building |

## Rental prices stated on a page

| Model | Price | Page |
|---|---|---|
| PT-RZ21K (listed as RZ21KU) | $2,858.90 per 24 h. The product page also says "billing 1day a week" | [Rent For Event](https://rentforevent.com/product/panasonic-pt-rz21ku-21000-lumens/) |
| PT-RZ31K | $4,449.00 per 24 h | [Rent For Event, San Francisco](https://rentforevent.com/sf/video-rentals/projector-rental/) |
| HDX-W20 FLEX | $2,200.00 per 24 h | Same San Francisco page |
| EB-PU2220B | 2,000 € net for one day, 4,400 € net for four days in a row | [Bildkraft](https://www.bildkraft.tv/en/projection-laser-projectors-rental/laser-projectors-en/epson-eb-pu2220b/) |

These are list prices from one US and one European firm. We did not confirm what they include, such as lens, delivery, power or crew. QED lists the Boxer as price on application. No price was found for the other models.

## Not confirmed

- **Barco shift for each lens.** The sheets give only the largest values, "depending on lens". Barco sends people to its lens calculator, which we did not use. Real limits for the 1.5-2.0:1 lens may be smaller.
- **Barco shift is uneven.** The JSON holds the larger direction. The other way is 0.50 for UDX and UDM, and only 0.15 for HDX. The sheets do not say which way is up.
- **Barco throw is nominal.** Exact ratios vary a little with the projector's chip. We did not confirm the exact range.
- **Boxer noise.** 49 dB comes from [SQM](https://rentalhouse.sqm.eu/gb/front/751-christie-boxer-4k30.html), a rental house. We found no Christie figure.
- **Boxer lens shift.** Christie's pages disagree. The 2015 brochure says ±13% for most lenses. We use the 2022 lens table.
- **Boxer weight.** The brochure says 68 kg. The newer setup guide says 73 kg, which we use.
- **Griffyn contrast.** Christie gives no value for the standard bright lens, so it is null.
- **UDM-4K22 on a building.** We found no named show.
- **EB-PU2220B dynamic contrast.** Epson pages disagree. We use the native 2,000:1.
- **Weight of Barco models.** The sheets do not say if a lens is included.
- **Blocked pages (HTTP 403).** Epson's global case studies for Matsumoto Castle and Utrecht, and Barco's Shanghai light festival story. We used nothing from them.

## Lamp models need more light loss

The HDX-W20 FLEX uses a xenon lamp rated for 1,000 hours. The Boxer uses six mercury lamps rated 1,500 hours to 70% brightness. A rented unit with used lamps will be dimmer than the rating.
