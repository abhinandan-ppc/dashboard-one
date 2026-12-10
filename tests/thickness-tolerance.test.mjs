import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SA20M_TABLE,
  formatMillimetres,
  getSA20Tolerance,
  getStandardProfileTolerance,
  getWidthIndex,
  parsePastedRows,
  roundToTenthHalfEven,
  validateStandardProfile,
} from '../public/js/modules/thickness-tolerance-core.js';

test('SA-20M data retains the full thickness range from the reference', () => {
  assert.equal(SA20M_TABLE.length, 39);
  assert.equal(SA20M_TABLE[0].thickness, 5);
  assert.equal(SA20M_TABLE.at(-1).thickness, 300);
  assert.ok(SA20M_TABLE.every(({ tolerances }) => tolerances.length === 11));
});

test('width bands use the specified inclusive and exclusive boundaries', () => {
  assert.equal(getWidthIndex(1200), 0);
  assert.equal(getWidthIndex(1200.1), 1);
  assert.equal(getWidthIndex(1500), 2);
  assert.equal(getWidthIndex(4200), 10);
  assert.equal(getWidthIndex(0), -1);
});

test('lookup selects the next listed thickness and returns permissible limits', () => {
  const result = getSA20Tolerance(10.1, 2400);
  assert.equal(result.appliedThickness, 11);
  assert.equal(result.plusTolerance, 0.8);
  assert.equal(result.minusTolerance, -0.3);
  assert.equal(result.permissibleMinimum, 9.8);
  assert.equal(result.permissibleMaximum, 10.9);
});

test('interior measurements apply the rounded 75 percent allowance', () => {
  assert.equal(getSA20Tolerance(10, 1200, 'interior').plusTolerance, 1.4);
  assert.equal(roundToTenthHalfEven(1.25), 1.2);
  assert.equal(roundToTenthHalfEven(1.35), 1.4);
});

test('lookup reports out-of-scope dimensions and unspecified cells', () => {
  assert.match(getSA20Tolerance(4.5, 1200).error, /below/i);
  assert.match(getSA20Tolerance(301, 1200).error, /exceeds/i);
  assert.match(getSA20Tolerance(5, 3600).error, /No tolerance/i);
  assert.match(getSA20Tolerance(Number.NaN, 1200).error, /positive numeric/i);
});

test('imported table profiles validate and calculate by next-higher thickness and inclusive width limit', () => {
  const profile = validateStandardProfile({
    id: 'test-standard-class-a',
    name: 'Test standard, class A',
    edition: 'Test edition',
    sourceUrl: 'https://standards.example.test/table',
    minThickness: 4,
    thicknessRows: [5, 10],
    widthUpperBounds: [1000, null],
    toleranceRows: [
      [
        { plusTolerance: 0.4, minusTolerance: -0.2 },
        { plusTolerance: 0.6, minusTolerance: -0.2 },
      ],
      [
        { plusTolerance: 0.8, minusTolerance: -0.3 },
        null,
      ],
    ],
  });

  assert.equal(profile.name, 'Test standard, class A');
  assert.deepEqual(getStandardProfileTolerance(profile, 4.5, 1000), {
    plusTolerance: 0.4,
    minusTolerance: -0.2,
    appliedThickness: 5,
    permissibleMinimum: 4.3,
    permissibleMaximum: 4.9,
  });
  assert.match(getStandardProfileTolerance(profile, 6, 1001).error, /No tolerance/i);
  assert.match(getStandardProfileTolerance(profile, 10.1, 1000).error, /exceeds/i);
  assert.match(getStandardProfileTolerance(profile, 3.9, 1000).error, /below/i);
});

test('import validation rejects malformed ranges, dimensions, and non-HTTPS sources', () => {
  const valid = {
    id: 'test-standard',
    name: 'Test standard',
    edition: 'Test edition',
    sourceUrl: 'https://standards.example.test/table',
    minThickness: 1,
    thicknessRows: [2],
    widthUpperBounds: [1000, null],
    toleranceRows: [[
      { plusTolerance: 0.2, minusTolerance: -0.1 },
      { plusTolerance: 0.3, minusTolerance: -0.1 },
    ]],
  };
  assert.throws(() => validateStandardProfile({ ...valid, sourceUrl: 'http://example.test' }), /HTTPS/i);
  assert.throws(() => validateStandardProfile({
    ...valid,
    thicknessRows: [2, 1],
    toleranceRows: [valid.toleranceRows[0], valid.toleranceRows[0]],
  }), /ascending/i);
  assert.throws(() => validateStandardProfile({ ...valid, widthUpperBounds: [null, 1000] }), /ascending/i);
  assert.throws(() => validateStandardProfile({ ...valid, toleranceRows: [[{ plusTolerance: -1, minusTolerance: 0 }, null]] }), /Tolerance cells/i);
  assert.throws(() => validateStandardProfile({ ...valid, id: 'sa20m' }), /reserved/i);
});

test('pasted Excel rows skip headers and preserve thousands-formatted tab cells', () => {
  const rows = parsePastedRows('Thickness\tWidth\n12\t1,500\n16.5\t2400');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].thickness, 12);
  assert.equal(rows[0].width, 1500);
  assert.equal(rows[1].thickness, 16.5);
});

test('paste parser accepts CSV, semicolon, and malformed rows without hiding them', () => {
  assert.equal(parsePastedRows('12,1500')[0].width, 1500);
  assert.equal(parsePastedRows('12;1500')[0].width, 1500);
  assert.equal(parsePastedRows('12;1,500')[0].width, 1500);
  const malformed = parsePastedRows('invalid row')[0];
  assert.ok(Number.isNaN(malformed.thickness));
  assert.match(getSA20Tolerance(malformed.thickness, malformed.width).error, /positive numeric/i);
});

test('millimetre formatting removes redundant zeroes', () => {
  assert.equal(formatMillimetres(12.5), '12.5');
  assert.equal(formatMillimetres(12), '12');
});
