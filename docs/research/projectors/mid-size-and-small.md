# Small and mid-size projectors: notes

- `Tease:` Ten smaller projectors, and whether anyone really rents or uses them for mapping.
- `Lede:` No page we read shows a 5,000 to 8,500 lumen model here lighting a building front on its own.
- `Why it matters:` None is weather-rated, so check the housing notes before planning an outdoor show. None of the prices comes from an Oklahoma supplier.
- `Go deeper:` [How to read the numbers](#read-this-before-using-the-numbers), [outdoor housings](#outdoor-housings) and [what is not confirmed](#not-confirmed).

Pages were opened and read on 2026-12-22, unless marked otherwise. The data is in `projectors-small.json`: 10 models, 4 makers.

## Read this before using the numbers

- **None is weather-rated.** We found no lumen-rated video projector with a stated rain rating. `outdoorRated` is false for all ten. IP5X and IP6X on Optoma and BenQ pages cover dust in the optical engine only.
- **Three are commonly sold for outdoor housings:** BenQ LH830ST, Optoma ZH450ST and Optoma GT2000HDR. See below.
- **Lumens standards differ.** Epson and Panasonic state ISO 21118. BenQ states ANSI. Optoma prints "lumens" with no standard, so those are marked `unstated`. Do not assume Optoma figures match ISO ones.
- **Contrast is mixed.** Only the EB-PU1008B (2,000:1) and ZU720TST (1,100:1) give a figure that looks native. The rest are dynamic or unexplained. For black level, use something near 1,000 to 2,000:1 instead. That range is our suggestion, based on those two.
- **Lens shift is percent of the full image** for the Epson, Panasonic and Optoma models with shift. We checked this against distance tables or drawings in the makers' documents.
- **Short-throw models throw the image up, not straight ahead.** Their offset is fixed or nearly so, and `shiftV: 0` does not capture that.

| Model | Image centre above the lens axis, in image heights | Basis |
|---|---|---|
| Optoma ZU607TST | 0.50 to 0.60 | Manual: 100% to 110% |
| Optoma ZH450ST | about 0.65 | Manual: 115% |
| BenQ LH830ST | about 0.66 | Datasheet: 116% |
| Optoma GT2000HDR | about 0.66 | Manual: 116% |
| Epson EB-2250U | about 0.41 | Datasheet: "Offset 10 : 1", our reading |

## Is each model really used for mapping or rented for it?

| Model | Evidence | Strength |
|---|---|---|
| Epson EB-PU1008B | Hired by [Show Works](https://hire.show-works.co.uk/shop/news/epson-eb-pu1008b-8-500-lumen-laser-projector-hire), UK, which asks if "projection mapping is required". Ten of the 7,000 lm sister model, EB-PU1007B, map four walls [inside a venue in Normandy](https://www.installation-international.com/case-studies/epson-drives-20-million-pixel-installation-in-france). Epson says EB-PU and EB-PQ projectors lit the [Lichtstadt Feldkirch](https://press.epson.eu/en_EU/customer-stories/festival-lichstadt-feldkirch-epson-projectors-turn-the-city-into-a-multi-sensory-experience/) old-town light festival; exact models not given | Good for rental, family-level outdoors |
| Panasonic PT-RZ770 | 53 units in the Toronto Van Gogh show, images 8 m high ([Panasonic](https://eu.connect.panasonic.com/se/en/case-studies/using-projection-mapping-technology-bring-art-life)). Rented by [NAMOO NYC](https://www.namoonyc.com/rentals), which offers projection mapping | Strong, but indoors |
| Optoma ZU720TST | 5 units on Fluito, an outdoor public artwork in a UK park. Four lit the walls of a scaffold cube, one its ceiling ([Optoma](https://www.optomausa.com/case-studies/optoma-prodesign-service-and-projectors-used-to-showcase-fluito)) | Strong, outdoors, not a building |
| Epson EB-L630SU | The matching EB-L635SU is in [Nationwide Video's rental catalogue](https://nationwidevideo.com/gear/epson-eb-l635su-6k-wuxga-3lcd-laser-projector/). Epson lists projection mapping as a [use](https://www.epson.eu/en_EU/products/projectors/installation/eb-l630su/p/31707) | Rental yes, mapping is a maker claim |
| Optoma ZU607TST | Optoma says Luxedo's housed house-mapping system uses its projectors, and names the related [ZU606TST-W](https://www.optomausa.com/case-studies/optoma-projectors-power-luxedo). A search extract of Luxedo's shop page names the ZU607TST itself, but that page was blocked (HTTP 429) | Weak for this exact model |
| Epson EB-L530U | Lent out by [Quickdraw Animation Society](https://quickdrawanimation.ca/resources/equipment-rentals/29964), an arts group, as a classroom projector | Borrowable, no mapping case found |
| Epson EB-2250U | [4mapper](https://4mapper.com/best-projector-for-projection-mapping/), a mapping software maker, picks it and calls it "a rental-company classic". Rented on [Gearbooker](https://www.gearbooker.com/en/rent-projectors-epson-eb-2250u-wuxga-business-projector-5000-lumens-full-hd-in-alphen-aan-den-rijn-40048-l) | Good for rental, guide pick for mapping |
| Optoma ZH450ST | The 4,200 lumen option in [Luxedo's](https://luxhome.ai/pages/landing-page) house projection system | Strong, outdoors on houses |
| BenQ LH830ST | [BenQ](https://www.benq.com/en-us/projector/house-mapping/lh830st.html) sells it as a house mapping projector. Also [reported as one](https://www.notebookcheck.net/BenQ-launches-new-LH830ST-laser-house-mapping-projector.1082213.0.html) by Notebookcheck | Built for it; no named job found |
| Optoma GT2000HDR | The 3,500 lumen option in [Luxedo's](https://luxhome.ai/pages/landing-page) system. Also picked by [4mapper](https://4mapper.com/best-projector-for-projection-mapping/) and [Find My Projector](https://findmyprojector.com/guides/best-projectors-for-projection-mapping), which says it did not test it | Strong, outdoors on houses |

4mapper and Find My Projector earn money from shop links or sell mapping software. Treat their picks as advice, not proof.

## Outdoor housings

- **BenQ LH830ST:** BenQ says a "secure, waterproof, and vented box is required" ([FAQ](https://www.benq.com/en-us/support/faq/0326022.html)). Its [setup guide](https://www.benq.com/en-us/campaign/house-mapping-projector/setup-guide.html) names the DeerTV Small Outdoor Projector Enclosure, DeerTV-PS-1.
- **Optoma ZH450ST and GT2000HDR:** Luxedo houses them in cold-rolled steel. It calls the case "weather resistant" and gives no IP number ([Luxedo](https://luxhome.ai/pages/landing-page)).
- **Larger models:** [VIZBOX](https://www.projector-enclosures.co.uk/about-vizbox-outdoor-enclosures/) builds climate-controlled boxes "to suit any projector". It says they are IP-rated but gives no number on that page.

## Rental prices found

| Model | Price | Source |
|---|---|---|
| Epson EB-PU1008B | GBP 260 for 48 hours, GBP 390 a week, before VAT. The page does not say a lens is included. The ELPLU03S short-throw lens is GBP 100 for 48 hours | [Show Works](https://hire.show-works.co.uk/shop/p/1077-epson-eb-pu1008b-8-5k-laser-projector) |
| Panasonic PT-RZ770 | USD 300 a day | [NAMOO NYC](https://www.namoonyc.com/rentals) |
| Panasonic PT-RZ770 | USD 823.90; the period is not clear on the page text | [Rent For Event](https://rentforevent.com/product/panasonic-pt-rz770bu-7200-lumens/) |
| Epson EB-2250U | EUR 59 first day, EUR 41.50 each extra day, EUR 289 a week | [Gearbooker](https://www.gearbooker.com/en/rent-projectors-epson-eb-2250u-wuxga-business-projector-5000-lumens-full-hd-in-alphen-aan-den-rijn-40048-l) |
| Epson EB-L530U | "$30.00", period and currency not stated | [Quickdraw](https://quickdrawanimation.ca/resources/equipment-rentals/29964) |

None of these is an Oklahoma supplier. Get a local quote.

## Not confirmed

- No page we read shows any of the 5,000 to 8,500 lumen models here lighting a building front on its own. Building jobs in the large-projector notes use far brighter units.
- We found no rental price for the EB-L630SU, ZU720TST, ZU607TST, ZH450ST, LH830ST or GT2000HDR.
- Epson contradicts itself on EB-L530U lens shift. One brochure says none. The specification document and US sheet say ±50% and ±20%.
- Epson's case-study index and Tempest's enclosure list could not be read. Epson returned HTTP 403. Tempest returned a check page.
- The ZU720TST is discontinued, according to [ProjectorCentral](https://www.projectorcentral.com/optoma-zu720tst.htm). The [ZU820TST](https://region-resource.optoma.com/products/import/Documents/e820721c-83f1-4513-9422-0ee870004085.pdf) has the same throw and shift at 8,100 lumens.
- ProjectorCentral lists the ZU607TST as [6,000 ISO lumens and no lens shift](https://www.projectorcentral.com/optoma-zu607tst.htm). Optoma's manual shows a small shift, so we follow the manual.
