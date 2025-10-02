import * as vscode from 'vscode';
import * as fs from 'fs/promises';
import * as path from 'path';
import tinify from 'tinify';

const SECRET_KEY_ID = 'tinypng.apiKey';

async function getApiKey(context: vscode.ExtensionContext): Promise<string | undefined> {
  const secret = await context.secrets.get(SECRET_KEY_ID);
  if (secret && secret.trim().length > 0) {
    return secret;
  }

  // Fallback to environment variable if present
  const envKey = process.env.TINYPNG_API_KEY || process.env.TINIFY_KEY;
  if (envKey && envKey.trim().length > 0) {
    return envKey;
  }

  // Fallback to user setting (not stored as secret)
  const config = vscode.workspace.getConfiguration('tinypng');
  const configKey = config.get<string>('apiKey');
  if (configKey && configKey.trim().length > 0) {
    return configKey;
  }

  return undefined;
}

async function setApiKey(context: vscode.ExtensionContext): Promise<void> {
  const input = await vscode.window.showInputBox({
    prompt: 'Enter your TinyPNG API key',
    placeHolder: 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
    password: true,
    ignoreFocusOut: true,
    validateInput: (value) => (value && value.trim().length > 0 ? undefined : 'API key is required'),
  });
  if (!input) {
    return;
  }
  await context.secrets.store(SECRET_KEY_ID, input.trim());
  vscode.window.showInformationMessage('TinyPNG API key saved securely.');
}

async function optimizeFiles(context: vscode.ExtensionContext, uris: vscode.Uri[]): Promise<void> {
  const apiKey = await getApiKey(context);
  if (!apiKey) {
    const setNow = 'Set API Key';
    const choice = await vscode.window.showErrorMessage('TinyPNG API key not set.', setNow);
    if (choice === setNow) {
      await setApiKey(context);
    }
    return;
  }

  tinify.key = apiKey;

  const pngUris = uris.filter((u) => u.fsPath.toLowerCase().endsWith('.png'));
  if (pngUris.length === 0) {
    vscode.window.showInformationMessage('No PNG files selected.');
    return;
  }

  const progressTitle = `Optimizing ${pngUris.length} PNG file${pngUris.length > 1 ? 's' : ''} with TinyPNG`;
  await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: progressTitle }, async (progress) => {
    let processed = 0;
    for (const uri of pngUris) {
      const fileName = path.basename(uri.fsPath);
      try {
        const buffer = await fs.readFile(uri.fsPath);
        const source = tinify.fromBuffer(buffer);
        const optimized = await new Promise<Buffer>((resolve, reject) => {
          source.toBuffer((err: any, resultData: Buffer) => {
            if (err) {
              reject(err);
            } else {
              resolve(resultData);
            }
          });
        });

        // Write back in place
        await fs.writeFile(uri.fsPath, optimized);
      } catch (err: any) {
        const message = err?.message || String(err);
        vscode.window.showWarningMessage(`TinyPNG: Failed to optimize ${fileName}: ${message}`);
      } finally {
        processed += 1;
        progress.report({ increment: (1 / pngUris.length) * 100, message: `${processed}/${pngUris.length} ${fileName}` });
      }
    }
  });

  vscode.window.showInformationMessage('TinyPNG optimization completed.');
}

export function activate(context: vscode.ExtensionContext) {
  const optimizeCommand = vscode.commands.registerCommand('tinypng.optimizeSelection', async (uri: vscode.Uri, uris?: vscode.Uri[]) => {
    // VS Code passes a single URI, but when multi-selecting we get an array in the second arg
    const selection = (uris && uris.length > 0 ? uris : uri ? [uri] : []) as vscode.Uri[];

    // If no URIs from context, prompt user to pick files
    if (selection.length === 0) {
      const picks = await vscode.window.showOpenDialog({
        canSelectMany: true,
        filters: { Images: ['png'] },
        openLabel: 'Optimize with TinyPNG'
      });
      if (!picks || picks.length === 0) {
        return;
      }
      await optimizeFiles(context, picks);
    } else {
      await optimizeFiles(context, selection);
    }
  });

  const setKeyCommand = vscode.commands.registerCommand('tinypng.setApiKey', async () => setApiKey(context));

  context.subscriptions.push(optimizeCommand, setKeyCommand);
}

export function deactivate() {}

