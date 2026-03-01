/**
 * Direct Miew viewer - renders crystal structures in a webview panel
 * without depending on CCView extension.
 */

import * as vscode from 'vscode';
import * as path from 'path';

let currentPanel: vscode.WebviewPanel | undefined;

/**
 * Open XYZ content directly in a Miew-powered webview panel.
 */
export function openInMiewViewer(
  context: vscode.ExtensionContext,
  xyzContent: string,
  title: string
): void {
  const columnToShowIn = vscode.ViewColumn.Beside;

  if (currentPanel) {
    // Reuse existing panel — just update content
    currentPanel.reveal(columnToShowIn);
    currentPanel.title = `Crystal: ${title}`;
    currentPanel.webview.postMessage({ type: 'loadXyz', data: xyzContent });
    return;
  }

  // Create new webview panel
  currentPanel = vscode.window.createWebviewPanel(
    'crystalViewer',
    `Crystal: ${title}`,
    columnToShowIn,
    {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [
        vscode.Uri.file(path.join(context.extensionPath, 'node_modules', 'miew', 'dist')),
      ],
    }
  );

  // Get URIs for Miew assets
  const miewJsUri = currentPanel.webview.asWebviewUri(
    vscode.Uri.file(path.join(context.extensionPath, 'node_modules', 'miew', 'dist', 'Miew.min.js'))
  );
  const miewCssUri = currentPanel.webview.asWebviewUri(
    vscode.Uri.file(path.join(context.extensionPath, 'node_modules', 'miew', 'dist', 'Miew.min.css'))
  );

  currentPanel.webview.html = getWebviewHtml(miewJsUri, miewCssUri, xyzContent, title);

  currentPanel.onDidDispose(() => {
    currentPanel = undefined;
  });
}

function getWebviewHtml(
  miewJsUri: vscode.Uri,
  miewCssUri: vscode.Uri,
  xyzContent: string,
  title: string
): string {
  // Escape for embedding in JS string
  const escapedXyz = xyzContent.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$/g, '\\$');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link rel="stylesheet" href="${miewCssUri}">
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      width: 100vw;
      height: 100vh;
      overflow: hidden;
      background: #1e1e1e;
      color: #ccc;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    }
    #toolbar {
      position: absolute;
      top: 8px;
      left: 8px;
      z-index: 100;
      display: flex;
      gap: 6px;
      align-items: center;
    }
    #toolbar label {
      font-size: 12px;
      color: #aaa;
    }
    #toolbar select {
      font-size: 12px;
      padding: 2px 6px;
      background: #333;
      color: #eee;
      border: 1px solid #555;
      border-radius: 3px;
    }
    #miew-container {
      width: 100vw;
      height: 100vh;
    }
    /* Hide Miew's own UI panels — we provide our own toolbar */
    .miew-menu, .miew-toolbar { display: none !important; }
    #loading {
      position: absolute;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%);
      font-size: 16px;
      color: #888;
    }
    #error {
      position: absolute;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%);
      color: #f44;
      font-size: 14px;
      text-align: center;
      max-width: 80%;
      display: none;
    }
    #title-bar {
      position: absolute;
      bottom: 8px;
      left: 8px;
      font-size: 11px;
      color: #666;
      z-index: 100;
    }
  </style>
</head>
<body>
  <div id="toolbar">
    <label>Style:</label>
    <select id="representation">
      <option value="BS" selected>Ball & Stick</option>
      <option value="LN">Lines</option>
      <option value="LC">Licorice</option>
      <option value="VW">Van der Waals</option>
    </select>
    <label>Color:</label>
    <select id="colorer">
      <option value="EL" selected>Element</option>
      <option value="CH">Chain</option>
      <option value="UN">Uniform</option>
      <option value="TM">Temperature</option>
    </select>
  </div>
  <div id="miew-container"></div>
  <div id="loading">Loading structure...</div>
  <div id="error"></div>
  <div id="title-bar">${title}</div>

  <script src="${miewJsUri}"></script>
  <script>
    (function() {
      const vscode = acquireVsCodeApi();
      const container = document.getElementById('miew-container');
      const loadingEl = document.getElementById('loading');
      const errorEl = document.getElementById('error');
      const repSelect = document.getElementById('representation');
      const colorSelect = document.getElementById('colorer');
      let viewer = null;

      function showError(msg) {
        loadingEl.style.display = 'none';
        errorEl.style.display = 'block';
        errorEl.textContent = msg;
      }

      async function loadXyz(xyzData) {
        if (!viewer) return;
        try {
          await viewer.load(xyzData, { sourceType: 'immediate', fileType: 'xyz' });
          loadingEl.style.display = 'none';
        } catch (err) {
          showError('Failed to load structure: ' + err.message);
        }
      }

      async function init() {
        try {
          if (typeof Miew === 'undefined') {
            showError('Miew library failed to load');
            return;
          }

          viewer = new Miew({
            container: container,
            settings: {
              autoPreset: false,
              bg: { color: 0x1e1e1e },
              fps: false,
              axes: false,
              resolution: 'medium',
            },
            reps: [{
              mode: 'BS',
              colorer: 'EL',
              selector: 'all',
              material: 'SF',
            }],
          });

          if (viewer.init()) {
            viewer.run();
            await loadXyz(\`${escapedXyz}\`);
          } else {
            showError('Failed to initialize 3D viewer');
          }
        } catch (err) {
          showError('Error: ' + err.message);
        }
      }

      // Style/Color controls
      repSelect.addEventListener('change', () => {
        if (viewer) {
          viewer.rep(0, { mode: repSelect.value, colorer: colorSelect.value });
        }
      });
      colorSelect.addEventListener('change', () => {
        if (viewer) {
          viewer.rep(0, { mode: repSelect.value, colorer: colorSelect.value });
        }
      });

      // Handle messages from extension (for updating content)
      window.addEventListener('message', (event) => {
        const msg = event.data;
        if (msg.type === 'loadXyz') {
          loadXyz(msg.data);
        }
      });

      // Handle resize
      window.addEventListener('resize', () => {
        if (viewer && viewer._onResize) {
          viewer._onResize();
        }
      });

      init();
    })();
  </script>
</body>
</html>`;
}
