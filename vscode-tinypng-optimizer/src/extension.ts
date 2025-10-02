import * as vscode from 'vscode';
import pLimit from 'p-limit';

// Using require because the tinify package has no official TypeScript types
// and its export shape is CommonJS.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const tinify: any = require('tinify');

const SECRET_KEY_ID = 'tinypngOptimizer.apiKey';

type OptimizeResult = {
  uri: vscode.Uri;
  originalBytes: number;
  optimizedBytes: number;
  wasWritten: boolean;
  skippedReason?: string;
  errorMessage?: string;
};

export function activate(context: vscode.ExtensionContext): void {
  const optimizeSelected = vscode.commands.registerCommand(
    'tinypngOptimizer.optimizeSelected',
    async (uri?: vscode.Uri, uris?: vscode.Uri[]): Promise<void> => {
      await runOptimizeSelected(context, uri, uris);
    }
  );

  const setApiKey = vscode.commands.registerCommand(
    'tinypngOptimizer.setApiKey',
    async (): Promise<void> => {
      await promptAndSaveApiKey(context);
    }
  );

  const clearApiKey = vscode.commands.registerCommand(
    'tinypngOptimizer.clearApiKey',
    async (): Promise<void> => {
      await context.secrets.delete(SECRET_KEY_ID);
      void vscode.window.showInformationMessage('TinyPNG API key cleared.');
    }
  );

  context.subscriptions.push(optimizeSelected, setApiKey, clearApiKey);
}

export function deactivate(): void {}

async function runOptimizeSelected(
  context: vscode.ExtensionContext,
  clickedUri?: vscode.Uri,
  selectedUris?: vscode.Uri[]
): Promise<void> {
  const apiKey = await ensureApiKey(context);
  if (!apiKey) {
    return;
  }

  tinify.key = apiKey;

  try {
    await tinify.validate();
  } catch (error: any) {
    const message = error?.message ?? String(error);
    void vscode.window.showErrorMessage(
      `TinyPNG API key validation failed. ${message}`
    );
    return;
  }

  const config = vscode.workspace.getConfiguration('tinypngOptimizer');
  const concurrency = Math.max(1, Number(config.get('concurrency', 3)) || 3);
  const onlyIfSmaller = Boolean(config.get('onlyIfSmaller', true));
  const includeSubdirectories = Boolean(
    config.get('includeSubdirectories', true)
  );

  const targets = await collectTargetPngUris(
    clickedUri,
    selectedUris,
    includeSubdirectories
  );

  if (targets.length === 0) {
    void vscode.window.showInformationMessage(
      'No PNG files selected. Choose PNGs in the Explorer or via the file picker.'
    );
    return;
  }

  const total = targets.length;

  await vscode.window.withProgress(
    {
      title: `TinyPNG: Optimizing ${total} PNG${total === 1 ? '' : 's'}`,
      location: vscode.ProgressLocation.Notification,
      cancellable: true,
    },
    async (progress, token) => {
      const limit = pLimit(concurrency);
      let processed = 0;
      const results: OptimizeResult[] = [];

      const tasks = targets.map((uri) =>
        limit(async () => {
          if (token.isCancellationRequested) {
            return;
          }
          const res = await optimizeSinglePng(uri, onlyIfSmaller);
          results.push(res);
          processed += 1;
          progress.report({
            message: `${processed}/${total}: ${getBaseName(uri)}`,
            increment: 100 / total,
          });
        })
      );

      await Promise.all(tasks);

      const succeeded = results.filter((r) => r.wasWritten).length;
      const skipped = results.filter((r) => r.skippedReason).length;
      const failed = results.filter((r) => r.errorMessage).length;
      const bytesSaved = results
        .map((r) => Math.max(0, r.originalBytes - r.optimizedBytes))
        .reduce((a, b) => a + b, 0);

      const kbSaved = (bytesSaved / 1024).toFixed(1);
      const compressionCount = tinify.compressionCount ?? 'unknown';

      const summary = `Optimized ${succeeded} file(s), skipped ${skipped}, failed ${failed}. Saved ${kbSaved} KB.`;
      void vscode.window.showInformationMessage(
        `${summary} (TinyPNG compressions used this month: ${compressionCount})`
      );
    }
  );
}

async function collectTargetPngUris(
  clickedUri: vscode.Uri | undefined,
  selectedUris: vscode.Uri[] | undefined,
  includeSubdirectories: boolean
): Promise<vscode.Uri[]> {
  const uris: vscode.Uri[] = [];

  const addIfPng = (u: vscode.Uri) => {
    if (isPngUri(u)) {
      uris.push(u);
    }
  };

  if (Array.isArray(selectedUris) && selectedUris.length > 0) {
    for (const u of selectedUris) {
      await collectFromUri(u, includeSubdirectories, addIfPng);
    }
  } else if (clickedUri) {
    await collectFromUri(clickedUri, includeSubdirectories, addIfPng);
  } else {
    const picked = await vscode.window.showOpenDialog({
      canSelectMany: true,
      openLabel: 'Optimize with TinyPNG',
      filters: { PNG: ['png'] },
    });
    if (picked && picked.length > 0) {
      for (const u of picked) {
        await collectFromUri(u, includeSubdirectories, addIfPng);
      }
    }
  }

  // Deduplicate by fsPath
  const seen = new Set<string>();
  const deduped: vscode.Uri[] = [];
  for (const u of uris) {
    const key = u.fsPath.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(u);
    }
  }
  return deduped;
}

async function collectFromUri(
  uri: vscode.Uri,
  includeSubdirectories: boolean,
  onPng: (u: vscode.Uri) => void
): Promise<void> {
  try {
    const stat = await vscode.workspace.fs.stat(uri);
    if (stat.type === vscode.FileType.File) {
      onPng(uri);
    } else if (stat.type === vscode.FileType.Directory) {
      await walkDirForPngs(uri, includeSubdirectories, onPng);
    }
  } catch {
    // ignore unreadable entries
  }
}

async function walkDirForPngs(
  dir: vscode.Uri,
  includeSubdirectories: boolean,
  onPng: (u: vscode.Uri) => void
): Promise<void> {
  const entries = await vscode.workspace.fs.readDirectory(dir);
  for (const [name, type] of entries) {
    const child = vscode.Uri.joinPath(dir, name);
    if (type === vscode.FileType.File) {
      if (isPngUri(child)) {
        onPng(child);
      }
    } else if (type === vscode.FileType.Directory && includeSubdirectories) {
      await walkDirForPngs(child, includeSubdirectories, onPng);
    }
  }
}

async function optimizeSinglePng(
  uri: vscode.Uri,
  onlyIfSmaller: boolean
): Promise<OptimizeResult> {
  try {
    const originalBytes = (await vscode.workspace.fs.stat(uri)).size;
    const data = await vscode.workspace.fs.readFile(uri);
    if (!hasPngSignature(data)) {
      return {
        uri,
        originalBytes,
        optimizedBytes: originalBytes,
        wasWritten: false,
        skippedReason: 'Not a valid PNG signature',
      };
    }

    const optimizedBuffer: Buffer = await tinify.fromBuffer(Buffer.from(data)).toBuffer();
    const optimizedBytes = optimizedBuffer.length;

    const shouldWrite = !onlyIfSmaller || optimizedBytes < originalBytes;
    if (shouldWrite) {
      await vscode.workspace.fs.writeFile(uri, new Uint8Array(optimizedBuffer));
      return { uri, originalBytes, optimizedBytes, wasWritten: true };
    }

    return {
      uri,
      originalBytes,
      optimizedBytes,
      wasWritten: false,
      skippedReason: 'Optimized file was not smaller',
    };
  } catch (error: any) {
    return {
      uri,
      originalBytes: 0,
      optimizedBytes: 0,
      wasWritten: false,
      errorMessage: error?.message ?? String(error),
    };
  }
}

function isPngUri(uri: vscode.Uri): boolean {
  return uri.fsPath.toLowerCase().endsWith('.png');
}

function hasPngSignature(bytes: Uint8Array): boolean {
  if (bytes.length < 8) return false;
  return (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  );
}

function getBaseName(uri: vscode.Uri): string {
  const parts = uri.fsPath.split(/[/\\]/g);
  return parts[parts.length - 1] ?? uri.fsPath;
}

async function ensureApiKey(context: vscode.ExtensionContext): Promise<string | undefined> {
  const existing = await context.secrets.get(SECRET_KEY_ID);
  if (existing) return existing;

  const choice = await vscode.window.showInformationMessage(
    'TinyPNG API key is not set.',
    'Enter API Key',
    'Cancel'
  );
  if (choice !== 'Enter API Key') {
    return undefined;
  }
  return promptAndSaveApiKey(context);
}

async function promptAndSaveApiKey(
  context: vscode.ExtensionContext
): Promise<string | undefined> {
  const input = await vscode.window.showInputBox({
    prompt: 'Enter your TinyPNG API key',
    placeHolder: 'tiny_XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX',
    password: true,
    ignoreFocusOut: true,
    validateInput: (val) => (val.trim() ? undefined : 'API key is required'),
  });
  if (!input) {
    return undefined;
  }
  await context.secrets.store(SECRET_KEY_ID, input.trim());
  void vscode.window.showInformationMessage('TinyPNG API key saved securely.');
  return input.trim();
}

