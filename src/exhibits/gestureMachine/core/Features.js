/**
 * The feature vector shown to a visitor as plain numbers: area (foreground
 * pixel count), perimeter (contour pixel count), and circularity
 * (`4*pi*area / perimeter^2` — 1.0 for a perfect circle, well below 1 for
 * an elongated or spiky shape). These three numbers are what the
 * classifier actually compares, and they are cheap enough to compute by
 * hand from the two binary frames `Preprocess` already produced.
 */
export function extract(binaryFrame, contourFrame) {
  const { data: bin } = binaryFrame;
  const { data: edge } = contourFrame;

  let area = 0;
  let perimeter = 0;
  for (let i = 0; i < bin.length; i += 1) {
    if (bin[i]) area += 1;
    if (edge[i]) perimeter += 1;
  }

  const circularity = perimeter > 0 ? (4 * Math.PI * area) / (perimeter * perimeter) : 0;
  return { area, perimeter, circularity };
}
