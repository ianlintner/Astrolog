import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));

async function filesIn(dir, extension) {
    const entries = await readdir(dir, { withFileTypes: true });
    const nested = await Promise.all(
        entries.map((entry) => {
            const path = join(dir, entry.name);
            if (entry.isDirectory()) return filesIn(path, extension);
            return entry.isFile() && path.endsWith(extension) ? [path] : [];
        })
    );
    return nested.flat();
}

describe('hub hosting', () => {
    it('does not deploy to a standalone Azure Static Web App', async () => {
        const workflows = await filesIn(join(root, '.github/workflows'), '.yml');
        assert.ok(workflows.length, 'expected CI workflows to be present');
        for (const workflow of workflows) {
            const text = await readFile(workflow, 'utf8');
            assert.doesNotMatch(
                text,
                /Azure\/static-web-apps-deploy/,
                `${workflow} still deploys to its own SWA`
            );
            assert.doesNotMatch(
                text,
                /AZURE_STATIC_WEB_APPS_API_TOKEN/,
                `${workflow} still uses the retired SWA secret`
            );
        }
    });

    it('resolves every asset reference relative to the /astrolog/ page', async () => {
        const sources = [
            join(root, 'index.html'),
            join(root, 'game.js'),
            ...(await filesIn(join(root, 'src'), '.js')),
        ];
        const rootRelative = [
            /\b(?:src|href)\s*=\s*["']\//i,
            /\b(?:fetch|import)\s*\(\s*["']\//,
            /\bnew\s+URL\s*\(\s*["']\//,
        ];
        for (const file of sources) {
            const text = await readFile(file, 'utf8');
            for (const pattern of rootRelative) {
                assert.doesNotMatch(
                    text,
                    pattern,
                    `${file} has a root-relative reference: ${pattern}`
                );
            }
        }
    });

    it('documents the hub URL and drops the old host from docs', async () => {
        const readme = await readFile(join(root, 'README.md'), 'utf8');
        assert.match(readme, /https:\/\/games\.cat-herding\.net\/astrolog\//);
        const docs = [
            'README.md',
            'DEVELOPMENT.md',
            'ARCHITECTURE.md',
            'CONTRIBUTING.md',
            'GAME_MANUAL.md',
            'CI_SETUP_SUMMARY.md',
        ];
        for (const doc of docs) {
            const text = await readFile(join(root, doc), 'utf8');
            assert.doesNotMatch(
                text,
                /astrolog\.cat-herding\.net/,
                `${doc} still links the old host`
            );
        }
    });
});
