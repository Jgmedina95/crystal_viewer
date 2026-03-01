/**
 * Tests for CIF parser
 */

import { extractCifBlocks, looksLikeCif, containsCif } from '../cifParser';

// Simple test runner (no external deps needed)
function assert(condition: boolean, msg: string) {
  if (!condition) {
    throw new Error(`FAIL: ${msg}`);
  }
  console.log(`  ✓ ${msg}`);
}

function test(name: string, fn: () => void) {
  try {
    console.log(`\n${name}`);
    fn();
  } catch (e) {
    console.error(`  ✗ ${(e as Error).message}`);
    process.exitCode = 1;
  }
}

// --- Tests ---

test('looksLikeCif: recognizes valid CIF content', () => {
  const cif = `data_NaCl
_cell_length_a   5.6402
_cell_length_b   5.6402
_cell_length_c   5.6402
_cell_angle_alpha 90.000
_cell_angle_beta  90.000
_cell_angle_gamma 90.000`;
  assert(looksLikeCif(cif), 'should detect CIF with cell parameters');
});

test('looksLikeCif: rejects non-CIF text', () => {
  assert(!looksLikeCif('Hello world, this is not a CIF file'), 'should reject plain text');
  assert(!looksLikeCif('data_something\nbut no CIF tags'), 'should reject data_ without tags');
});

test('extractCifBlocks: extracts from markdown code fence', () => {
  const markdown = `Here is the structure:

\`\`\`cif
data_NaCl
_cell_length_a   5.6402
_cell_length_b   5.6402
_cell_length_c   5.6402
_cell_angle_alpha 90.000
_cell_angle_beta  90.000
_cell_angle_gamma 90.000
_atom_site_label Na
\`\`\`

That's the NaCl structure.`;

  const blocks = extractCifBlocks(markdown);
  assert(blocks.length === 1, 'should find 1 CIF block');
  assert(blocks[0].dataName === 'NaCl', 'should extract data name');
  assert(blocks[0].content.includes('_cell_length_a'), 'should contain cell params');
});

test('extractCifBlocks: extracts from raw text', () => {
  const raw = `data_TiO2
_cell_length_a   4.5937
_cell_length_b   4.5937
_cell_length_c   2.9587
_cell_angle_alpha 90.000
_cell_angle_beta  90.000
_cell_angle_gamma 90.000
_atom_site_label Ti
`;

  const blocks = extractCifBlocks(raw);
  assert(blocks.length === 1, 'should find 1 CIF block from raw text');
  assert(blocks[0].dataName === 'TiO2', 'should extract data name TiO2');
});

test('extractCifBlocks: handles multiple structures', () => {
  const multi = `\`\`\`cif
data_NaCl
_cell_length_a   5.6402
_cell_length_b   5.6402
_cell_length_c   5.6402
_cell_angle_alpha 90.000
_atom_site_label Na
\`\`\`

\`\`\`cif
data_KCl
_cell_length_a   6.2917
_cell_length_b   6.2917
_cell_length_c   6.2917
_cell_angle_alpha 90.000
_atom_site_label K
\`\`\``;

  const blocks = extractCifBlocks(multi);
  assert(blocks.length === 2, 'should find 2 CIF blocks');
  assert(blocks[0].dataName === 'NaCl', 'first should be NaCl');
  assert(blocks[1].dataName === 'KCl', 'second should be KCl');
});

test('containsCif: quick check', () => {
  assert(containsCif('data_X\n_cell_length_a 5\n_cell_length_b 5'), 'should detect CIF');
  assert(!containsCif('no crystal here'), 'should not detect in plain text');
});

test('extractCifBlocks: untagged code block with CIF content', () => {
  const md = `Here:

\`\`\`
data_Test
_cell_length_a   5.0
_cell_length_b   5.0
_cell_length_c   5.0
_cell_angle_alpha 90
_cell_angle_beta  90
_cell_angle_gamma 90
\`\`\`
`;

  const blocks = extractCifBlocks(md);
  assert(blocks.length === 1, 'should find CIF in untagged code block');
});

console.log('\n--- All tests completed ---\n');
