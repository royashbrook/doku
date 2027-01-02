import { expect, test, type Page } from "@playwright/test";
import boards from "../../src/lib/boards.json" with { type: "json" };
import { fresh, SAVE_KEY, UNDO_KEY } from "../../src/lib/storage.ts";

const older = JSON.stringify({ ...fresh(), completed: [0] });
const newer = JSON.stringify({
  ...fresh(),
  theme: "night",
  skin: "poodles",
  labels: true,
  current: 255,
  completed: boards.slice(0, 240).map((_, i) => i),
  boards: Object.fromEntries(
    boards.map(({ size, solution }, i) => [
      i,
      Array.from({ length: size ** 2 }, (_, at) =>
        solution.includes(at)
          ? i === 240 && at === solution.at(-1)
            ? 0
            : 2
          : 1,
      ),
    ]),
  ),
});
const file = (raw: string) => ({
  name: "save.txt",
  mimeType: "text/plain",
  buffer: Buffer.from(
    JSON.stringify({
      format: "game-shelf",
      version: 1,
      saves: { doku: { [SAVE_KEY]: raw }, other: {} },
    }),
  ),
});
const saved = (page: Page) =>
  page.evaluate((k) => localStorage.getItem(k), SAVE_KEY);

test("a stale board edit and a pending code cannot overwrite a newer save", async ({
  page,
  context,
}) => {
  await seed(page, older);
  const play = await context.newPage();
  await play.goto("/?puzzle=2");
  await play.locator("#cell-0").waitFor();
  await page.reload();
  await page.getByRole("button", { name: "more", exact: true }).click();
  await page.getByRole("button", { name: "move saved progress" }).click();
  await page.getByRole("textbox").fill(older);
  await page.getByRole("button", { name: "import code" }).click();
  await expect(page.getByRole("dialog")).toContainText("Saved here: 1");
  const other = await context.newPage();
  await other.goto("/transfer.html");
  await other.setInputFiles("#pick", file(newer));
  await other.click("#confirm");
  await play.bringToFront();
  await play.locator("#cell-0").click();
  await expect(play.locator(".storage-warning")).toContainText("another tab");
  expect(await saved(play)).toBe(newer);
  await page.bringToFront();
  await page.getByRole("button", { name: "use this progress" }).click();
  await expect(page.getByRole("dialog")).toContainText("another tab");
  expect(await saved(page)).toBe(newer);
});
async function seed(page: Page, raw: string) {
  await page.goto("/transfer.html");
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [SAVE_KEY, raw]);
  await page.goto("/");
  await page.locator("nav button").first().waitFor();
}
async function files(page: Page) {
  await page.getByRole("button", { name: "more", exact: true }).click();
  await page.click("#game-files");
  await page.locator("#make").waitFor();
}

test("offline Files accepts a native save and refuses a foreign slot", async ({
  page,
  context,
}) => {
  await seed(page, newer);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller))
    .toBe(true);
  await context.setOffline(true);
  await files(page);
  const bad = JSON.parse(file(older).buffer.toString());
  bad.saves.doku[UNDO_KEY] = newer;
  await page.locator("#legacy summary").click();
  await page.fill("#code", JSON.stringify(bad));
  await page.click("#read");
  await expect(page.locator("#notice")).toContainText("Nothing changed");
  expect(await saved(page)).toBe(newer);
  await page.fill("#code", older);
  await page.click("#read");
  await expect(page.locator("#review")).toContainText("Here: 240");
  await page.click("#confirm");
  expect(await saved(page)).toBe(older);
  await page.click("#undo");
  await page.click("#confirm");
  expect(await saved(page)).toBe(newer);
});

test("a win in another tab survives opening Files and is in the download", async ({
  page,
  context,
}) => {
  await seed(page, newer);
  const play = await context.newPage();
  await play.goto("/?puzzle=241");
  await play.locator("#cell-" + boards[240].solution.at(-1)).dblclick();
  await play.getByRole("heading", { name: "everyone’s home." }).waitFor();
  const won = await saved(page);
  expect(JSON.parse(won!).completed).toHaveLength(241);
  await page.bringToFront();
  await files(page);
  expect(await saved(page)).toBe(won);
  await page.click("#make");
  const download = await page.evaluate(async () =>
    (
      await fetch(document.querySelector<HTMLAnchorElement>("#download")!.href)
    ).json(),
  );
  expect(download.saves.doku[SAVE_KEY]).toBe(won);
});

test("a stale tab cannot undo a restore, but the player can after reload", async ({
  page,
  context,
}) => {
  await seed(page, older);
  const other = await context.newPage();
  await other.goto("/transfer.html");
  await other.setInputFiles("#pick", file(newer));
  await other.click("#confirm");
  expect(await saved(other)).toBe(newer);
  await page.bringToFront();
  await files(page);
  expect(await saved(page)).toBe(newer);
  await page.reload();
  await page.click("#undo", { timeout: 3000 });
  await expect(page.locator("#review")).toContainText("Here: 240");
  await expect(page.locator("#review")).toContainText("Undo copy: 1");
  await page.click("#cancel");
  expect(await saved(page)).toBe(newer);
  await page.click("#undo");
  await page.click("#confirm");
  expect(await saved(page)).toBe(older);
});

test("an edit after preview blocks replacement even with the same win count", async ({
  page,
}) => {
  await seed(page, older);
  await files(page);
  await page.setInputFiles("#pick", file(newer));
  await expect(page.locator("#review")).toContainText("Here: 1");
  await expect(page.locator("#review")).toContainText("Backup: 240");
  const changed = JSON.stringify({ ...JSON.parse(older), labels: true });
  await page.evaluate(
    ([key, raw]) => localStorage.setItem(key, raw),
    [SAVE_KEY, changed],
  );
  await page.click("#confirm");
  await expect(page.locator("#notice")).toContainText("Progress changed");
  expect(await saved(page)).toBe(changed);
  expect(
    await page.evaluate((k) => localStorage.getItem(k), UNDO_KEY),
  ).toBeNull();
});

test("code import shows both counts and the previous save is recoverable from Files", async ({
  page,
}) => {
  await seed(page, newer);
  await page.getByRole("button", { name: "more", exact: true }).click();
  await page.getByRole("button", { name: "move saved progress" }).click();
  await page.getByRole("textbox").fill(older);
  await page.getByRole("button", { name: "import code" }).click();
  await expect(page.getByRole("dialog")).toContainText("Saved here: 240");
  await expect(page.getByRole("dialog")).toContainText("Code: 1");
  await page.getByRole("button", { name: "use this progress" }).click();
  expect(JSON.parse((await saved(page))!)).toEqual(JSON.parse(older));
  await files(page);
  await page.click("#undo");
  await page.click("#confirm");
  expect(await saved(page)).toBe(newer);
});

test("replacing unreadable progress keeps the last usable undo copy", async ({
  page,
}) => {
  await seed(page, "{broken");
  await files(page);
  await page.evaluate(
    ([key, value]) => localStorage.setItem(key, value),
    [UNDO_KEY, newer],
  );
  await page.setInputFiles("#pick", file(older));
  await expect(page.locator("#review")).toContainText("unreadable");
  await page.click("#confirm");
  expect(await saved(page)).toBe(older);
  await page.click("#undo");
  await expect(page.locator("#review")).toContainText("Undo copy: 240");
  await page.click("#confirm");
  expect(await saved(page)).toBe(newer);
});

for (const failure of [UNDO_KEY, SAVE_KEY]) {
  test(
    "out of space writing " + failure + " preserves the save and existing undo",
    async ({ page }) => {
      await seed(page, older);
      await files(page);
      const original = JSON.stringify(fresh());
      await page.evaluate(
        ([undo, previous, fail]) => {
          localStorage.setItem(undo, previous);
          const set = Storage.prototype.setItem;
          Storage.prototype.setItem = function (k, v) {
            if (k === fail)
              throw new DOMException("full", "QuotaExceededError");
            set.call(this, k, v);
          };
        },
        [UNDO_KEY, original, failure],
      );
      await page.setInputFiles("#pick", file(newer));
      await page.click("#confirm");
      await expect(page.locator("#notice")).toContainText("free space");
      expect(await saved(page)).toBe(older);
      expect(
        await page.evaluate((k) => localStorage.getItem(k), UNDO_KEY),
      ).toBe(original);
    },
  );
}
