/**
 * CIF to XYZ converter
 * 
 * Converts crystallographic CIF (with fractional coordinates)
 * to XYZ format that Miew can render.
 */

export interface AtomData {
  symbol: string;
  x: number;
  y: number;
  z: number;
}

export interface CellParams {
  a: number;
  b: number;
  c: number;
  alpha: number; // degrees
  beta: number;  // degrees
  gamma: number; // degrees
}

/**
 * Parse cell parameters from CIF content
 */
function parseCellParams(cif: string): CellParams | null {
  const getVal = (tag: string): number | null => {
    // Match tag followed by value, handling uncertainty in parentheses e.g. 5.6402(3)
    const regex = new RegExp(`${tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s+([\\d.]+)`, 'm');
    const m = cif.match(regex);
    return m ? parseFloat(m[1]) : null;
  };

  const a = getVal('_cell_length_a');
  const b = getVal('_cell_length_b');
  const c = getVal('_cell_length_c');
  const alpha = getVal('_cell_angle_alpha');
  const beta = getVal('_cell_angle_beta');
  const gamma = getVal('_cell_angle_gamma');

  if (a === null || b === null || c === null || alpha === null || beta === null || gamma === null) {
    return null;
  }

  return { a, b, c, alpha, beta, gamma };
}

/**
 * Convert fractional coordinates to Cartesian using cell parameters.
 * Standard crystallographic transformation.
 */
function fractToCart(
  cell: CellParams,
  fx: number,
  fy: number,
  fz: number
): { x: number; y: number; z: number } {
  const { a, b, c, alpha, beta, gamma } = cell;

  // Convert angles to radians
  const alphaRad = (alpha * Math.PI) / 180;
  const betaRad = (beta * Math.PI) / 180;
  const gammaRad = (gamma * Math.PI) / 180;

  // Transformation matrix components
  const cosAlpha = Math.cos(alphaRad);
  const cosBeta = Math.cos(betaRad);
  const cosGamma = Math.cos(gammaRad);
  const sinGamma = Math.sin(gammaRad);

  const v = Math.sqrt(
    1 - cosAlpha * cosAlpha - cosBeta * cosBeta - cosGamma * cosGamma +
    2 * cosAlpha * cosBeta * cosGamma
  );

  const x = a * fx + b * cosGamma * fy + c * cosBeta * fz;
  const y = b * sinGamma * fy + c * ((cosAlpha - cosBeta * cosGamma) / sinGamma) * fz;
  const z = c * (v / sinGamma) * fz;

  return { x, y, z };
}

/**
 * Parse atoms from CIF loop_ block with _atom_site_ tags.
 * Supports both fractional (_fract_) and Cartesian (_Cartn_) coordinates.
 * Uses line-by-line parsing for robustness with varied CIF formatting.
 */
function parseAtoms(cif: string, cell: CellParams | null): AtomData[] {
  const atoms: AtomData[] = [];
  const lines = cif.split('\n');

  let i = 0;
  while (i < lines.length) {
    const trimmed = lines[i].trim();

    // Look for loop_ followed by _atom_site_ columns
    if (trimmed === 'loop_') {
      const columns: string[] = [];
      i++;

      // Collect column headers
      while (i < lines.length) {
        const headerLine = lines[i].trim();
        if (headerLine.startsWith('_atom_site_')) {
          columns.push(headerLine);
          i++;
        } else {
          break;
        }
      }

      // Skip if this loop_ isn't about atom sites
      if (columns.length === 0) {
        continue;
      }

      // Find relevant column indices
      const typeSymbolIdx = columns.indexOf('_atom_site_type_symbol');
      const labelIdx = columns.indexOf('_atom_site_label');
      const fractXIdx = columns.indexOf('_atom_site_fract_x');
      const fractYIdx = columns.indexOf('_atom_site_fract_y');
      const fractZIdx = columns.indexOf('_atom_site_fract_z');
      const cartXIdx = columns.indexOf('_atom_site_Cartn_x');
      const cartYIdx = columns.indexOf('_atom_site_Cartn_y');
      const cartZIdx = columns.indexOf('_atom_site_Cartn_z');

      const hasFract = fractXIdx >= 0 && fractYIdx >= 0 && fractZIdx >= 0;
      const hasCart = cartXIdx >= 0 && cartYIdx >= 0 && cartZIdx >= 0;

      if (!hasFract && !hasCart) {
        continue;
      }

      // Symbol column: prefer type_symbol, fall back to label
      const symbolIdx = typeSymbolIdx >= 0 ? typeSymbolIdx : labelIdx;
      if (symbolIdx < 0) {
        continue;
      }

      // Parse data lines
      while (i < lines.length) {
        const dataLine = lines[i].trim();
        // Stop at empty lines, new loop_, new tag, or comment
        if (!dataLine || dataLine.startsWith('_') || dataLine === 'loop_' || dataLine.startsWith('#')) {
          break;
        }

        const fields = splitCifLine(dataLine);
        if (fields.length < columns.length) {
          i++;
          continue;
        }

        // Get element symbol
        let symbol = fields[symbolIdx];
        if (symbolIdx === labelIdx) {
          const elemMatch = symbol.match(/^([A-Z][a-z]?)/);
          symbol = elemMatch ? elemMatch[1] : symbol;
        }

        let x: number, y: number, z: number;

        if (hasCart) {
          x = parseFloat(fields[cartXIdx]);
          y = parseFloat(fields[cartYIdx]);
          z = parseFloat(fields[cartZIdx]);
        } else if (hasFract && cell) {
          const fx = parseFloat(fields[fractXIdx]);
          const fy = parseFloat(fields[fractYIdx]);
          const fz = parseFloat(fields[fractZIdx]);
          const cart = fractToCart(cell, fx, fy, fz);
          x = cart.x;
          y = cart.y;
          z = cart.z;
        } else {
          i++;
          continue;
        }

        if (!isNaN(x) && !isNaN(y) && !isNaN(z)) {
          atoms.push({ symbol, x, y, z });
        }

        i++;
      }
    } else {
      i++;
    }
  }

  return atoms;
}

/**
 * Split a CIF data line into fields, respecting single-quoted strings.
 */
function splitCifLine(line: string): string[] {
  const fields: string[] = [];
  let i = 0;

  while (i < line.length) {
    // Skip whitespace
    while (i < line.length && /\s/.test(line[i])) {
      i++;
    }
    if (i >= line.length) {
      break;
    }

    if (line[i] === "'") {
      // Single-quoted string
      const end = line.indexOf("'", i + 1);
      if (end >= 0) {
        fields.push(line.substring(i + 1, end));
        i = end + 1;
      } else {
        fields.push(line.substring(i + 1));
        break;
      }
    } else if (line[i] === '"') {
      // Double-quoted string
      const end = line.indexOf('"', i + 1);
      if (end >= 0) {
        fields.push(line.substring(i + 1, end));
        i = end + 1;
      } else {
        fields.push(line.substring(i + 1));
        break;
      }
    } else {
      // Unquoted token
      const start = i;
      while (i < line.length && !/\s/.test(line[i])) {
        i++;
      }
      fields.push(line.substring(start, i));
    }
  }

  return fields;
}

/**
 * Convert CIF content to XYZ format string.
 * Returns null if conversion fails.
 */
export function cifToXyz(cifContent: string): string | null {
  const cell = parseCellParams(cifContent);
  const atoms = parseAtoms(cifContent, cell);

  if (atoms.length === 0) {
    return null;
  }

  // Get data name for comment line
  const nameMatch = cifContent.match(/^data_(\S+)/m);
  const name = nameMatch ? nameMatch[1] : 'structure';

  // Build XYZ format
  const lines: string[] = [];
  lines.push(String(atoms.length));
  lines.push(name);
  for (const atom of atoms) {
    lines.push(`${atom.symbol}  ${atom.x.toFixed(6)}  ${atom.y.toFixed(6)}  ${atom.z.toFixed(6)}`);
  }

  return lines.join('\n');
}
