# TinyPNG Optimizer (VS Code Extension)

Optimize selected PNG images using TinyPNG directly from VS Code.

## Features

- Explorer context menu action on `.png` files
- Command palette: "TinyPNG: Optimize Selected PNGs"
- Recurses folders (configurable), de-duplicates selection
- Optional: only overwrite if smaller
- Securely store TinyPNG API key using VS Code Secrets
- Concurrency control

## Setup

1. Install dependencies:
```bash
npm install
```
2. Compile:
```bash
npm run compile
```
3. Launch the extension in VS Code:
   - Press F5 in VS Code to start an Extension Development Host

## First use

1. Run `TinyPNG: Set API Key` from the command palette and paste your TinyPNG API key.
2. Right-click a `.png` in the Explorer (or select multiple) and choose `TinyPNG: Optimize Selected PNGs`.

## Settings

- `tinypngOptimizer.concurrency` (default 3)
- `tinypngOptimizer.onlyIfSmaller` (default true)
- `tinypngOptimizer.includeSubdirectories` (default true)

## Notes

- API key is stored using VS Code's `secrets` storage.
- You can clear the key with `TinyPNG: Clear Stored API Key`.
- TinyPNG counts compressions; the status message shows your monthly usage.