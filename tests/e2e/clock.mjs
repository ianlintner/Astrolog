/**
 * Freeze an installed Playwright clock after its virtual time has been
 * advanced. `clock.install()` lets time keep flowing in real time between
 * `runFor` calls, so a game tick can land between reading a snapshot and
 * asserting it later. Pausing one second ahead is shorter than the game's
 * five-second day interval, so no extra day fires, and the frozen clock
 * survives a page reload (the fake clock belongs to the browser context).
 */
export async function freezeClock(page) {
    const now = await page.evaluate(() => Date.now());
    await page.clock.pauseAt(now + 1000);
}
