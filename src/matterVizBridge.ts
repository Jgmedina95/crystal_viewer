/**
 * MatterViz bridge — opens CIF files in the MatterViz custom editor
 */

import * as vscode from 'vscode';

const MATTERVIZ_VIEWER_TYPE = 'matterviz.viewer';
const MATTERVIZ_EXTENSION_ID = 'janosh.matterviz';

/**
 * Open a CIF file in MatterViz's custom editor.
 * The file must already exist on disk with a .cif extension.
 */
export async function openInMatterViz(filePath: string): Promise<boolean> {
  // Check that MatterViz is installed
  const ext = vscode.extensions.getExtension(MATTERVIZ_EXTENSION_ID);
  if (!ext) {
    const install = await vscode.window.showErrorMessage(
      'MatterViz extension is required but not installed.',
      'Install MatterViz'
    );
    if (install) {
      await vscode.commands.executeCommand(
        'workbench.extensions.installExtension',
        MATTERVIZ_EXTENSION_ID
      );
    }
    return false;
  }

  // Ensure it's activated
  if (!ext.isActive) {
    await ext.activate();
  }

  try {
    const uri = vscode.Uri.file(filePath);
    await vscode.commands.executeCommand(
      'vscode.openWith',
      uri,
      MATTERVIZ_VIEWER_TYPE,
      vscode.ViewColumn.Beside
    );
    return true;
  } catch (err) {
    vscode.window.showErrorMessage(
      `Failed to open crystal structure in MatterViz: ${err}`
    );
    return false;
  }
}
