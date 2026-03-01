/**
 * CCView bridge - opens CIF files in the CCView extension
 */

import * as vscode from 'vscode';

/**
 * Open a CIF file in CCView by:
 * 1. Opening the file in a text editor
 * 2. Executing the ccview.openViewer command
 */
export async function openInCCView(filePath: string): Promise<boolean> {
  // Check that CCView is installed
  const ccview = vscode.extensions.getExtension('yamnor.ccview');
  if (!ccview) {
    const install = await vscode.window.showErrorMessage(
      'CCView extension is required but not installed.',
      'Install CCView'
    );
    if (install) {
      await vscode.commands.executeCommand(
        'workbench.extensions.installExtension',
        'yamnor.ccview'
      );
    }
    return false;
  }

  // Ensure CCView is activated
  if (!ccview.isActive) {
    await ccview.activate();
  }

  try {
    // Open the CIF file as a text document
    const uri = vscode.Uri.file(filePath);
    const doc = await vscode.workspace.openTextDocument(uri);

    // Show it as the ACTIVE editor — CCView reads from activeTextEditor
    // preserveFocus must be false so it becomes the active editor
    const editor = await vscode.window.showTextDocument(doc, {
      viewColumn: vscode.ViewColumn.Active,
      preserveFocus: false,
    });

    // Wait for the editor to fully activate
    await new Promise(resolve => setTimeout(resolve, 500));

    // Verify the active editor is our CIF file
    if (vscode.window.activeTextEditor !== editor) {
      // Force focus if needed
      await vscode.window.showTextDocument(doc, {
        viewColumn: editor.viewColumn,
        preserveFocus: false,
      });
      await new Promise(resolve => setTimeout(resolve, 300));
    }

    // Trigger CCView to open the viewer on the active file
    await vscode.commands.executeCommand('ccview.openViewer');

    return true;
  } catch (err) {
    vscode.window.showErrorMessage(
      `Failed to open crystal structure in CCView: ${err}`
    );
    return false;
  }
}
