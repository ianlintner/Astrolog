import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

// Compare two PNGs in the browser canvas: no extra image dependency and the
// same metric works for every project. Returns the fraction of pixels whose
// max channel difference exceeds a small anti-aliasing tolerance.
export async function comparePng(page, baselinePath, actual) {
    const baseline = await readFile(resolve(root, baselinePath));
    const result = await page.evaluate(
        async ({ a, b }) => {
            const load = (data) =>
                new Promise((ok, fail) => {
                    const img = new Image();
                    const timer = setTimeout(() => fail(new Error('PNG decode timed out')), 5000);
                    img.onload = () => {
                        clearTimeout(timer);
                        ok(img);
                    };
                    img.onerror = () => {
                        clearTimeout(timer);
                        fail(new Error('PNG decode failed'));
                    };
                    img.src = data;
                });
            const [im1, im2] = await Promise.all([load(a), load(b)]);
            if (im1.width !== im2.width || im1.height !== im2.height)
                return { sizeMismatch: [im1.width, im1.height, im2.width, im2.height] };
            const cv = document.createElement('canvas');
            cv.width = im1.width;
            cv.height = im1.height;
            const ctx = cv.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(im1, 0, 0);
            const px1 = ctx.getImageData(0, 0, cv.width, cv.height).data;
            ctx.clearRect(0, 0, cv.width, cv.height);
            ctx.drawImage(im2, 0, 0);
            const px2 = ctx.getImageData(0, 0, cv.width, cv.height).data;
            let different = 0;
            for (let i = 0; i < px1.length; i += 4) {
                const d = Math.max(
                    Math.abs(px1[i] - px2[i]),
                    Math.abs(px1[i + 1] - px2[i + 1]),
                    Math.abs(px1[i + 2] - px2[i + 2])
                );
                if (d > 24) different += 1;
            }
            return { different, total: px1.length / 4 };
        },
        {
            a: `data:image/png;base64,${baseline.toString('base64')}`,
            b: `data:image/png;base64,${actual.toString('base64')}`,
        }
    );
    if (result.sizeMismatch) throw new Error(`screenshot size mismatch: ${result.sizeMismatch}`);
    return result.different / result.total;
}
