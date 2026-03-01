/**
 * CIF Parser - extracts CIF (Crystallographic Information File) content
 * from LLM output text (markdown code blocks, raw CIF, etc.)
 */

/**
 * Result of a CIF extraction attempt
 */
export interface CifBlock {
  /** The raw CIF content */
  content: string;
  /** Optional data block name (from data_xxx line) */
  dataName?: string;
  /** Start offset in the source text */
  startOffset: number;
  /** End offset in the source text */
  endOffset: number;
}

// CIF data block header pattern
const CIF_DATA_HEADER = /^data_\S+/m;

// Common CIF tags that indicate valid CIF content
const CIF_MARKERS = [
  '_cell_length_a',
  '_cell_length_b',
  '_cell_length_c',
  '_cell_angle_alpha',
  '_cell_angle_beta',
  '_cell_angle_gamma',
  '_symmetry_space_group',
  '_atom_site_',
  '_space_group_',
  '_cell_',
  '_chemical_formula',
  '_audit_creation',
];

/**
 * Extracts CIF blocks from markdown-fenced code blocks.
 * Matches ```cif ... ``` and ```CIF ... ``` and plain ``` ... ``` blocks
 * that contain CIF content.
 */
function extractFromCodeBlocks(text: string): CifBlock[] {
  const blocks: CifBlock[] = [];

  // Match fenced code blocks: ```cif, ```CIF, or untagged ``` with CIF content
  const fenceRegex = /```(\w*)\s*\n([\s\S]*?)```/g;
  let match: RegExpExecArray | null;

  while ((match = fenceRegex.exec(text)) !== null) {
    const language = match[1].toLowerCase();
    const content = match[2].trim();

    // If explicitly tagged as CIF, always include
    if (language === 'cif') {
      blocks.push({
        content,
        dataName: extractDataName(content),
        startOffset: match.index,
        endOffset: match.index + match[0].length,
      });
      continue;
    }

    // For untagged or other-tagged blocks, check if content looks like CIF
    if (language === '' && looksLikeCif(content)) {
      blocks.push({
        content,
        dataName: extractDataName(content),
        startOffset: match.index,
        endOffset: match.index + match[0].length,
      });
    }
  }

  return blocks;
}

/**
 * Trim trailing non-CIF content from a raw CIF block.
 * CIF lines are: comments (#), tags (_), loop_, data values, or blank lines.
 * Stops when it hits a line that doesn't look like CIF content.
 */
function trimCifContent(rawBlock: string): string {
  const lines = rawBlock.split('\n');
  let lastCifLine = 0;

  // Track whether we're inside a loop_ data section
  let inLoop = false;
  let loopColumnCount = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    // Empty lines are ok
    if (trimmed === '') {
      continue;
    }

    // Comments
    if (trimmed.startsWith('#')) {
      lastCifLine = i;
      continue;
    }

    // data_ header
    if (trimmed.startsWith('data_')) {
      lastCifLine = i;
      inLoop = false;
      continue;
    }

    // CIF tag lines (_something value)
    if (trimmed.startsWith('_')) {
      lastCifLine = i;
      if (inLoop) {
        loopColumnCount++;
      }
      continue;
    }

    // loop_ keyword
    if (trimmed === 'loop_') {
      lastCifLine = i;
      inLoop = true;
      loopColumnCount = 0;
      continue;
    }

    // If we're in a loop and this looks like data (starts with a letter/number/quote/dot/minus)
    if (inLoop && /^[A-Za-z0-9'".\-+]/.test(trimmed)) {
      lastCifLine = i;
      continue;
    }

    // Quoted strings (values on continuation lines)
    if (trimmed.startsWith("'") || trimmed.startsWith('"') || trimmed.startsWith(';')) {
      lastCifLine = i;
      continue;
    }

    // If none of the above, this line is NOT CIF — stop here
    break;
  }

  return lines.slice(0, lastCifLine + 1).join('\n').trim() + '\n';
}

/**
 * Extracts CIF content from raw (unfenced) text.
 * Looks for data_xxx headers followed by CIF tags.
 */
function extractFromRawText(text: string): CifBlock[] {
  const blocks: CifBlock[] = [];

  // Split on data_ headers
  const dataBlockRegex = /^(data_\S+)/gm;
  const dataStarts: { name: string; index: number }[] = [];
  let match: RegExpExecArray | null;

  while ((match = dataBlockRegex.exec(text)) !== null) {
    dataStarts.push({ name: match[1], index: match.index });
  }

  for (let i = 0; i < dataStarts.length; i++) {
    const start = dataStarts[i].index;
    const end = i + 1 < dataStarts.length ? dataStarts[i + 1].index : text.length;
    const rawContent = text.substring(start, end);

    // Trim trailing non-CIF lines (LLM commentary, instructions, etc.)
    const content = trimCifContent(rawContent);

    if (looksLikeCif(content)) {
      blocks.push({
        content,
        dataName: dataStarts[i].name.replace('data_', ''),
        startOffset: start,
        endOffset: start + content.length,
      });
    }
  }

  return blocks;
}

/**
 * Check if a text block looks like valid CIF content
 */
export function looksLikeCif(text: string): boolean {
  // Must have at least one CIF-specific tag
  const markerCount = CIF_MARKERS.filter(m => text.includes(m)).length;
  if (markerCount >= 2) {
    return true;
  }

  // Or has a data_ header + at least one CIF tag
  if (CIF_DATA_HEADER.test(text) && markerCount >= 1) {
    return true;
  }

  return false;
}

/**
 * Extract the data block name from CIF content
 */
function extractDataName(content: string): string | undefined {
  const match = content.match(/^data_(\S+)/m);
  return match ? match[1] : undefined;
}

/**
 * Main extraction function: finds all CIF blocks in text,
 * from both fenced code blocks and raw CIF content.
 */
export function extractCifBlocks(text: string): CifBlock[] {
  const fromFences = extractFromCodeBlocks(text);

  // If we found CIF in code fences, prefer those
  if (fromFences.length > 0) {
    return fromFences;
  }

  // Otherwise try raw text extraction
  return extractFromRawText(text);
}

/**
 * Quick check: does this text contain any CIF content?
 */
export function containsCif(text: string): boolean {
  return extractCifBlocks(text).length > 0;
}
