import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const VIRTUAL_MODULE_ID = 'virtual:paragon-token-manifest';
const RESOLVED_VIRTUAL_MODULE_ID = `\0${VIRTUAL_MODULE_ID}`;
const DEBOUNCE_MS = 300;

const require = createRequire(import.meta.url);

/**
 * Vite plugin that runs `lib/analyze-tokens.js` and exposes the resulting
 * token/CSS AST manifest as `virtual:paragon-token-manifest`, with live
 * HMR re-analysis when token JSON/TOML or component SCSS files change.
 *
 * @param {object} options
 * @param {string} options.repoRoot - Absolute path to the Paragon repo root.
 * @returns {import('vite').Plugin}
 */
export default function paragonTokensPlugin({ repoRoot }) {
  const { analyzeTokens } = require('../../lib/analyze-tokens.js');

  let cachedManifest = null;
  let pendingAnalysis = null;
  let debounceTimer = null;

  const runAnalysis = async () => {
    if (!pendingAnalysis) {
      pendingAnalysis = analyzeTokens({ themes: ['light'], repoRoot })
        .then((manifest) => {
          cachedManifest = manifest;
          pendingAnalysis = null;
          return manifest;
        })
        .catch((error) => {
          pendingAnalysis = null;
          throw error;
        });
    }
    return pendingAnalysis;
  };

  return {
    name: 'paragon-tokens-manifest',

    resolveId(id) {
      if (id === VIRTUAL_MODULE_ID) {
        return RESOLVED_VIRTUAL_MODULE_ID;
      }
      return null;
    },

    async load(id) {
      if (id !== RESOLVED_VIRTUAL_MODULE_ID) {
        return null;
      }
      const manifest = cachedManifest || await runAnalysis();
      return `export default ${JSON.stringify(manifest)};`;
    },

    configureServer(server) {
      const tokensDir = path.join(repoRoot, 'tokens/src');
      const srcDir = path.join(repoRoot, 'src');

      const collectScssFiles = (dir) => {
        if (!fs.existsSync(dir)) {
          return [];
        }
        const results = [];
        fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
          const fullPath = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            results.push(...collectScssFiles(fullPath));
          } else if (entry.isFile() && /\.scss$/i.test(entry.name)) {
            results.push(fullPath);
          }
        });
        return results;
      };

      if (fs.existsSync(tokensDir)) {
        server.watcher.add(tokensDir);
      }
      const scssFiles = collectScssFiles(srcDir);
      if (scssFiles.length > 0) {
        server.watcher.add(scssFiles);
      }

      const isWatchedSource = (filePath) => {
        const normalized = filePath.replace(/\\/g, '/');
        const inTokens = normalized.startsWith(`${tokensDir.replace(/\\/g, '/')}/`)
          && /\.(json|toml)$/i.test(normalized);
        const inSrcScss = normalized.startsWith(`${srcDir.replace(/\\/g, '/')}/`)
          && /\.scss$/i.test(normalized);
        return inTokens || inSrcScss;
      };

      const scheduleRefresh = (filePath) => {
        if (!isWatchedSource(filePath)) {
          return;
        }
        if (debounceTimer) {
          clearTimeout(debounceTimer);
        }
        debounceTimer = setTimeout(async () => {
          debounceTimer = null;
          try {
            cachedManifest = null;
            const freshManifest = await runAnalysis();
            const mod = server.moduleGraph.getModuleById(RESOLVED_VIRTUAL_MODULE_ID);
            if (mod) {
              server.moduleGraph.invalidateModule(mod);
            }
            server.ws.send({
              type: 'custom',
              event: 'paragon:manifest-updated',
              data: freshManifest,
            });
          } catch (err) {
            // Keep dev server running if a partial edit temporarily breaks SCSS/JSON
            // eslint-disable-next-line no-console
            console.error('[paragon-tokens-manifest] Failed to refresh token manifest:', err);
          }
        }, DEBOUNCE_MS);
      };

      server.watcher.on('change', scheduleRefresh);
      server.watcher.on('add', scheduleRefresh);
      server.watcher.on('unlink', scheduleRefresh);
    },
  };
}
