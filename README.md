# Crystal Viewer - LLM CIF Extractor

A VS Code extension that extracts CIF (Crystallographic Information File) crystal structures from LLM outputs and visualizes them using the [CCView](https://marketplace.visualstudio.com/items?itemName=yamnor.ccview) extension.

## Features

- **Extract CIF from text**: Select LLM output containing a CIF block and view the crystal structure in 3D
- **Clipboard support**: Copy CIF-containing text and view it directly
- **Auto-detection**: Optionally watch editors for CIF content and prompt to view
- **Smart parsing**: Detects CIF in markdown code fences (` ```cif `) or raw `data_` blocks

## Requirements

- [CCView](https://marketplace.visualstudio.com/items?itemName=yamnor.ccview) extension (installed automatically as a dependency)

## Usage

### From selected text
1. Select text in an editor that contains a CIF structure (e.g., from an LLM chat output)
2. Right-click → **Extract CIF & View Crystal Structure**  
   — or press `Cmd+Shift+C` (macOS) / `Ctrl+Shift+C` (Windows/Linux)

### From clipboard
1. Copy text containing a CIF block
2. Open Command Palette (`Cmd+Shift+P`)
3. Run **Crystal Viewer: View Crystal Structure from Clipboard**

### Auto-detect mode
1. Open Command Palette → **Crystal Viewer: Watch Editor for CIF Blocks**
2. Enable `crystalViewer.autoDetect` in settings
3. When a CIF block appears in any editor, you'll get a notification to view it

## What it detects

The parser looks for CIF content with standard tags like:
- `data_` block headers
- `_cell_length_a`, `_cell_length_b`, `_cell_length_c`
- `_cell_angle_alpha`, `_cell_angle_beta`, `_cell_angle_gamma`
- `_symmetry_space_group`, `_atom_site_` fields
- And more standard CIF tags

### Example LLM output it can parse:

````markdown
Here is the CIF for NaCl:

```cif
data_NaCl
_cell_length_a   5.6402
_cell_length_b   5.6402
_cell_length_c   5.6402
_cell_angle_alpha 90.000
_cell_angle_beta  90.000
_cell_angle_gamma 90.000
_symmetry_space_group_name_H-M 'F m -3 m'

loop_
_atom_site_label
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
Na Na 0.00000 0.00000 0.00000
Cl Cl 0.50000 0.50000 0.50000
```
````

## Extension Settings

| Setting | Default | Description |
|---------|---------|-------------|
| `crystalViewer.tempDirectory` | `""` | Custom directory for temp CIF files (uses system temp if empty) |
| `crystalViewer.autoDetect` | `false` | Auto-detect CIF blocks in editors |
| `crystalViewer.cleanupOnExit` | `true` | Remove temp CIF files when VS Code closes |

## Development

```bash
npm install
npm run compile    # build once
npm run watch      # build on changes
# Press F5 in VS Code to launch Extension Development Host
```

## License

MIT
