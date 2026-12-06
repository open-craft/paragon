import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import type { StorybookConfig } from '@storybook/react-vite';
import paragonTokensPlugin from './vite-plugin-paragon-tokens.mjs';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(currentDir, '../..');

const SASS_DEPRECATIONS_TO_SILENCE = [
  'abs-percent',
  'color-functions',
  'import',
  'mixed-decls',
  'global-builtin',
  'legacy-js-api',
  'if-function',
];

const config: StorybookConfig = {
  stories: ['../stories/**/*.stories.@(ts|tsx|js|jsx)'],
  addons: ['@storybook/addon-a11y'],
  framework: {
    name: '@storybook/react-vite',
    options: {},
  },
  viteFinal: async (viteConfig) => {
    const existingAlias = viteConfig.resolve?.alias;
    const mergedAlias = Array.isArray(existingAlias)
      ? [
        ...existingAlias,
        { find: '~paragon-react', replacement: path.resolve(repoRoot, 'src') },
        { find: '~paragon-icons', replacement: path.resolve(repoRoot, 'icons') },
        { find: '~paragon-style', replacement: path.resolve(repoRoot, 'styles') },
      ]
      : {
        ...(existingAlias || {}),
        '~paragon-react': path.resolve(repoRoot, 'src'),
        '~paragon-icons': path.resolve(repoRoot, 'icons'),
        '~paragon-style': path.resolve(repoRoot, 'styles'),
      };

    const existingScss = (viteConfig.css?.preprocessorOptions?.scss || {}) as Record<string, unknown>;
    const existingLoadPaths = Array.isArray(existingScss.loadPaths) ? existingScss.loadPaths : [];
    const existingImporters = Array.isArray(existingScss.importers) ? existingScss.importers : [];

    return {
      ...viteConfig,
      resolve: {
        ...viteConfig.resolve,
        alias: mergedAlias,
      },
      server: {
        ...viteConfig.server,
        watch: {
          ...viteConfig.server?.watch,
          ignored: [
            '**/node_modules/**',
            '**/www/**',
            '**/dist/**',
            '**/example/**',
            '**/dependent-usage-analyzer/**',
            '**/__snapshots__/**',
            '**/*.test.*',
          ],
        },
        fs: {
          ...viteConfig.server?.fs,
          allow: [
            ...(viteConfig.server?.fs?.allow || []),
            repoRoot,
          ],
        },
      },
      plugins: [
        ...(viteConfig.plugins || []),
        paragonTokensPlugin({ repoRoot }),
      ],
      css: {
        ...viteConfig.css,
        preprocessorOptions: {
          ...viteConfig.css?.preprocessorOptions,
          scss: {
            ...existingScss,
            api: 'modern',
            quietDeps: true,
            silenceDeprecations: SASS_DEPRECATIONS_TO_SILENCE,
            loadPaths: [
              ...existingLoadPaths,
              path.resolve(repoRoot, 'node_modules'),
              path.resolve(repoRoot, 'styles/scss'),
            ],
            importers: [
              ...existingImporters,
              {
                findFileUrl(url: string) {
                  if (!url.startsWith('~')) {
                    return null;
                  }
                  const specifier = url.substring(1);
                  const searchDirs = [
                    path.join(repoRoot, 'node_modules'),
                    path.join(repoRoot, 'storybook/node_modules'),
                  ];
                  const matchDir = searchDirs.find((dir) => (
                    fs.existsSync(path.join(dir, specifier))
                    || fs.existsSync(path.join(dir, `${specifier}.scss`))
                    || fs.existsSync(path.join(dir, `${specifier}.css`))
                    || fs.existsSync(path.join(dir, path.dirname(specifier), `_${path.basename(specifier)}.scss`))
                  ));
                  if (matchDir) {
                    return pathToFileURL(path.join(matchDir, specifier));
                  }
                  const pkgMatch = specifier.match(/^(?:@[^/]+\/)?[^/]+/);
                  if (pkgMatch) {
                    const pkgName = pkgMatch[0];
                    const pkgDir = searchDirs.find((dir) => fs.existsSync(path.join(dir, pkgName)));
                    if (pkgDir) {
                      return pathToFileURL(path.join(pkgDir, specifier));
                    }
                  }
                  return null;
                },
              },
            ],
          } as NonNullable<NonNullable<typeof viteConfig.css>['preprocessorOptions']>['scss'],
        },
      },
    };
  },
};

export default config;
