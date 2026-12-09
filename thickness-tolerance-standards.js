import { validateStandardProfile } from './thickness-tolerance-core.js';

// Bundled thickness-tolerance tables. Values transcribed from the sources named in each
// profile and checked against the rendered source pages. Sources are not the licensed
// standards themselves; verify against your edition before release.

// EN 10029 Table 1, mm. Per band: [A lower, A upper, B lower, B upper, C lower, C upper, D lower, D upper].
const EN10029_BANDS = [
  [5, -0.3, 0.7, -0.3, 0.7, 0, 1.0, -0.5, 0.5],
  [8, -0.4, 0.8, -0.3, 0.9, 0, 1.2, -0.6, 0.6],
  [15, -0.5, 0.9, -0.3, 1.1, 0, 1.4, -0.7, 0.7],
  [25, -0.6, 1.0, -0.3, 1.3, 0, 1.6, -0.8, 0.8],
  [40, -0.7, 1.3, -0.3, 1.7, 0, 2.0, -1.0, 1.0],
  [80, -0.9, 1.7, -0.3, 2.3, 0, 2.6, -1.3, 1.3],
  [150, -1.1, 2.1, -0.3, 2.9, 0, 3.2, -1.6, 1.6],
  [250, -1.2, 2.4, -0.3, 3.3, 0, 3.6, -1.8, 1.8],
  [400, -1.3, 3.5, -0.3, 4.5, 0, 4.8, -2.4, 2.4],
];

function en10029Profile(letter, classIndex, description) {
  const lowerAt = 1 + classIndex * 2;
  return {
    id: `en10029-class-${letter.toLowerCase()}`,
    name: `EN 10029 Class ${letter}`,
    edition: 'prEN 10029:2009 text',
    sourceUrl: 'https://cdn.standards.iteh.ai/samples/28963/c324ad785dc64706b9dae3c2f72bf809/SIST-EN-10029-2011.pdf',
    minThickness: 3,
    minWidth: 600,
    boundsMode: 'exclusive',
    note: `Table 1 thickness tolerances, ${description}. Plates 3 to 400 mm thick, 600 mm wide or more; width does not change the thickness tolerance. Applies outside ground areas. Text is the 2009 draft preview; confirm against the published EN 10029 edition you order to. Measured more than 25 mm from the edges.`,
    thicknessRows: EN10029_BANDS.map((band) => band[0]),
    widthUpperBounds: [null],
    toleranceRows: EN10029_BANDS.map((band) => [{
      plusTolerance: band[lowerAt + 1],
      minusTolerance: band[lowerAt],
    }]),
  };
}

// JIS G 3193 plate thickness tolerance (symmetrical, +/- mm), as reproduced in China Steel's plate specification.
const JIS_THICKNESS_LIMITS = [6.3, 10, 16, 25, 40, 63, 100, 125];
const JIS_WIDTH_LIMITS = [1600, 2000, 2500, 3150, 4000];
const JIS_G3193_ROWS = [
  [0.5, 0.6, 0.6, 0.75, 0.75],
  [0.55, 0.65, 0.65, 0.8, 0.8],
  [0.55, 0.65, 0.65, 0.8, 0.8],
  [0.65, 0.75, 0.75, 0.95, 0.95],
  [0.7, 0.8, 0.8, 1, 1],
  [0.8, 0.95, 0.95, 1.1, 1.1],
  [0.9, 1.1, 1.1, 1.3, 1.3],
  [1.3, 1.5, 1.5, 1.7, 1.7],
];

const rawProfiles = [
  en10029Profile('A', 0, 'class A, minus tolerance depends on thickness'),
  en10029Profile('B', 1, 'class B, fixed minus tolerance of 0.3 mm'),
  en10029Profile('C', 2, 'class C, fixed minus tolerance of 0 mm'),
  en10029Profile('D', 3, 'class D, symmetrical tolerance'),
  {
    id: 'jis-g3193-plate',
    name: 'JIS G 3193 steel plate',
    edition: 'China Steel spec 2014',
    sourceUrl: 'https://www.csc.com.tw/csc_e/pd/doc/spec_pl_e_2014.pdf',
    minThickness: 6,
    minWidth: 800,
    boundsMode: 'exclusive',
    note: 'Symmetrical thickness tolerance for plates 6 to 125 mm thick and 800 to under 4000 mm wide, as printed in China Steel\'s plate specification (section 7.2.1); the full JIS range may be wider. Not for pressure vessel plates. One-sided tolerances with the same total range may be agreed. Measured 15 mm or more from cut edges.',
    thicknessRows: JIS_THICKNESS_LIMITS,
    widthUpperBounds: JIS_WIDTH_LIMITS,
    toleranceRows: JIS_G3193_ROWS.map((row) => row.map((value) => ({
      plusTolerance: value,
      minusTolerance: -value,
    }))),
  },
];

export const BUNDLED_PROFILES = rawProfiles.map(validateStandardProfile);
