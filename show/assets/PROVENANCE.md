# Pelagic projection layers

Alpha mean is the normalized opacity (0 transparent, 1 opaque). RGB files have implicit alpha 1. `file *.png` confirms all nine are 8-bit PNGs. ImageMagick confirms the five RGBA assets each have a minimum alpha of 0 and nonzero mean opacity.

## bg-sky-sea.png

- Size: 2172 × 724 px
- Alpha mean: 1.000000 (implicit; RGB)
- Remaining defect: Foreground boundary sits around 52–55% rather than exactly 48%; sky horizon is around 46%. The right crest is somewhat smaller than in the reference.

Final prompt:

> Largest available resolution. Match supplied Pelagic reference exactly: luminous richly detailed realistic digital painting, deep navy, turquoise, cyan-white highlights. Layer for building projection. No text, logos, borders or watermark. 3:1 ultra-wide panorama. Split-level ocean at night, starry navy sky with diagonal Milky Way in upper 45%. Crucially the foreground underwater boundary must cross at 48% of total height, not lower; compress visible wave surface into a narrow band centered on 48%, one larger curling teal wave on right. Lower half clear turquoise water, god rays fading to deep blue. No animals or coral. Crucial correction: place the underwater boundary at y=0.48, even if this means the horizon is at y=0.39. Underwater region must occupy the entire lower 52% of canvas, begin rays halfway up. Keep wave crests shallow except on right.

## bg-deep.png

- Size: 2172 × 724 px
- Alpha mean: 1.000000 (implicit; RGB)
- Remaining defect: Underwater surface texture visible at the very top, with no sky or horizon. Rock silhouettes are slightly more uniform than the reference.

Final prompt:

> Largest available resolution. Match supplied Pelagic reference exactly: luminous richly detailed realistic digital painting, deep navy, turquoise, cyan-white highlights. Layer for building projection. No text, logos, borders or watermark. 3:1 ultra-wide fully underwater panorama, bright turquoise light from above the frame, striking god rays, deep blue below, distant hazy blue rock silhouettes near bottom. No visible surface line, no sky, no animals or coral.

## reef.png

- Size: 2172 × 724 px
- Alpha mean: 0.377363
- Remaining defect: Tallest fan corals reach about 49% of the canvas height above the bottom; most reef is within the requested lower 35–45%. Minor cutout edge fringing.

Final prompt:

> Largest available resolution. Match supplied Pelagic reference exactly: luminous richly detailed realistic digital painting, deep navy, turquoise, cyan-white highlights. Layer for building projection. No text, logos, borders or watermark. 3:1 ultra-wide continuous coral reef strip only along bottom edge, filling lower 35–45% and running edge to edge. Orange-pink fan corals, blue and purple corals, dark rocks, irregular natural top outline. Everything above reef genuinely transparent alpha, no water or backdrop. Correct the reef silhouette: no coral or rocks may extend above y=0.55 anywhere, including the right edge. Maintain continuous 35–45% high reef from left to right, no sloping hillside. Clean crisp alpha edge.

## whale-breach.png

- Size: 1536 × 1024 px
- Alpha mean: 0.242751
- Remaining defect: Full pose and flukes are reconstructed. Slight translucent edge and very faint background residues are possible; alpha maximum is 254/255. No water surface or surrounding spray.

Final prompt:

> Largest available resolution. Match supplied Pelagic reference exactly: luminous richly detailed realistic digital painting, deep navy, turquoise, cyan-white highlights. Layer for building projection. No text, logos, borders or watermark. Complete isolated breaching humpback from reference, same pose: head up to right, long white pectoral fin stretched left, distinct pleated white throat, body curving down-left, complete tail flukes lower left. Reconstruct submerged parts so whole animal visible, fill frame without cropping. Only whale; no water, spray, sky, shadow or other background. True alpha transparency. Critical correction: hard clean silhouette alpha cutout. No colored glow, halo, fog, mist, spray, cast shadow or ambient light outside actual skin. Keep every pixel outside the whale fully transparent. Add 3% padding so flukes and fin tips are not clipped.

## whale-swim.png

- Size: 2172 × 724 px
- Alpha mean: 0.340805
- Remaining defect: Full left-facing animal, but the flukes closely approach the right edge. Caustic highlights are stronger than the requested soft lighting. Minor edge fringing.

Final prompt:

> Largest available resolution. Match supplied Pelagic reference exactly: luminous richly detailed realistic digital painting, deep navy, turquoise, cyan-white highlights. Layer for building projection. No text, logos, borders or watermark. Wide landscape full body of same humpback swimming underwater, exact side view facing LEFT, pectoral fin swept back and down, flukes at right slightly raised, soft caustic light on back. Fill frame without clipping. Only whale, genuinely transparent alpha, no water or bubbles.

## turtle.png

- Size: 1774 × 887 px
- Alpha mean: 0.484362
- Remaining defect: Very tightly framed at the snout and rear flipper, with minor cutout edge fringing. Front flipper points down as requested.

Final prompt:

> Largest available resolution. Match supplied Pelagic reference exactly: luminous richly detailed realistic digital painting, deep navy, turquoise, cyan-white highlights. Layer for building projection. No text, logos, borders or watermark. Isolate larger sea turtle from reference, detailed brown-gold shell with cyan caustic highlights, side view swimming to right, front flipper down, complete animal filling frame without cropping. Only turtle, genuine transparent alpha.

## fish-a.png

- Size: 2171 × 724 px
- Alpha mean: 0.425731
- Remaining defect: Full fish fits inside the canvas. Some yellow and cyan fringe pixels remain at fins. Caustics are more pronounced than the tiny fish in the reference.

Final prompt:

> Largest available resolution. Match supplied Pelagic reference exactly: luminous richly detailed realistic digital painting, deep navy, turquoise, cyan-white highlights. Layer for building projection. No text, logos, borders or watermark. One silver-teal fish with yellow tail like schooling fish in reference, exact side view facing RIGHT, straight body, fill frame width without clipping. Genuine transparent alpha, only fish. Keep all fins and yellow tail inside the frame with 3% clear transparent padding. No glow or colored fringe outside fish silhouette.

## splash-crown.png

- Size: 1672 × 941 px
- Alpha mean: 1.000000 (implicit; RGB)
- Remaining defect: Highly stylized symmetrical crown; thicker turquoise water sheets and a rough water base are visible. Top-right background corner is RGB 1,1,1, so the backdrop is visually black but not numerically pure everywhere.

Final prompt:

> Largest available resolution. Match supplied Pelagic reference exactly: luminous richly detailed realistic digital painting, deep navy, turquoise, cyan-white highlights. Layer for building projection. No text, logos, borders or watermark. Huge symmetrical crown splash of sea water erupting upward from bottom edge, white and pale cyan spray, thousands of fine droplets, front view. Pure solid black background RGB 0,0,0, opaque image, luminous additive projection layer.

## spray.png

- Size: 1774 × 887 px
- Alpha mean: 1.000000 (implicit; RGB)
- Remaining defect: Fine diagonal droplet streak, with the densest area slightly right of center. Lower two corner pixels are RGB 0,1,0; visually black background is not numerically pure everywhere.

Final prompt:

> Largest available resolution. Match supplied Pelagic reference exactly: luminous richly detailed realistic digital painting, deep navy, turquoise, cyan-white highlights. Layer for building projection. No text, logos, borders or watermark. Loose sheet of flying sea spray and individual droplets drifting diagonally to lower left, white and pale cyan, dense at center and sparse at edges. Pure solid black RGB 0,0,0 background, opaque additive projection layer. Create ONLY disembodied flying water spray, an irregular streak of tiny white and icy cyan droplets from upper right toward lower left on completely solid black background. No whale, animals, reef, waves, horizon, water body, scenery, stars or anything else. No actual ocean surface. Particle texture only. Sparse edges with generous black margins. Match the fine sparkling spray style in Pelagic.
