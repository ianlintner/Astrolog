import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * Capture a smoke screenshot. Routine runs write into the ignored
 * test-results/shots directory; set UPDATE_SCREENSHOTS=1 to refresh the
 * committed docs/screenshots captures instead.
 */
export async function shot(page, name) {
    const dir = resolve(
        root,
        process.env.UPDATE_SCREENSHOTS === '1' ? 'docs/screenshots' : 'test-results/shots'
    );
    mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: resolve(dir, name), animations: 'disabled' });
}
