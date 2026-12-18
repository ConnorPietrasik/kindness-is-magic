/**
 * Sticky-header e2e coverage for the list tables.
 *
 * The header row pins under the app's header bar while the page scrolls. These
 * specs check the promise — the header pins, and rows genuinely pass under it —
 * plus the two things that quietly break it: a wrapper that scrolls vertically
 * would pin the header to a box that never moves, and a header-cell rule that
 * wins the cascade over a per-cell class loses that class (the column drag
 * indicator's background and violet edge).
 *
 * Data: the seeded rows provide the list. The storageState context may carry a
 * saved view, so each test normalizes it via "Clear filters" first.
 */
import { expect, test, type Page } from "@playwright/test";

const STORAGE_ADMIN = "storage/admin.json";
const STORAGE_REFERRER = "storage/referrer.json";
const VIEWPORT = { width: 1280, height: 800 };
/** Scroll this far into the table — far enough that body rows pass under the pinned header. */
const INTO_TABLE = 600;

/** Open a list page with any saved view cleared. */
async function openList(page: Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState("networkidle");
  const clear = page.getByRole("button", { name: "Clear filters" });
  if (await clear.isVisible()) {
    await clear.click();
    await page.waitForLoadState("networkidle");
  }
  await expect(clear).not.toBeVisible();
}

/** The list table's geometry after scrolling as far down as `target` allows. */
function facts(page: Page, target: number) {
  return page.evaluate((y) => {
    const tables = document.querySelectorAll("table");
    // The spec measures "the table"; one table on the page is what makes that unambiguous.
    if (tables.length !== 1) throw new Error(`expected one table on the page, found ${tables.length}`);
    const table = tables[0];
    const area = table.closest("div.overflow-x-auto");
    if (!(area instanceof HTMLElement)) throw new Error("the list table has no scroll wrapper");

    const barBottom = Math.round(document.querySelector("header")!.getBoundingClientRect().bottom);
    const cells = Array.from(area.querySelectorAll("thead th"));
    if (cells.length === 0) throw new Error("the list table has no header cells");
    // `scroll-behavior: smooth` is set globally; an instant jump keeps the measurement off the animation.
    const max = document.documentElement.scrollHeight - window.innerHeight;
    window.scrollTo({ top: Math.max(0, Math.min(y, max)), behavior: "instant" });

    const headBottom = Math.round(cells[0].getBoundingClientRect().bottom);
    return {
      scrolled: Math.round(window.scrollY),
      // Scroll offset at which the header's resting position first reaches the bar.
      pinsAt: Math.round(table.getBoundingClientRect().top + window.scrollY) - barBottom + 1,
      barBottom,
      headTops: [...new Set(cells.map((cell) => Math.round(cell.getBoundingClientRect().top)))],
      headPosition: getComputedStyle(cells[0]).position,
      rowsUnderHead: Array.from(area.querySelectorAll("tbody tr")).filter(
        (row) => Math.round(row.getBoundingClientRect().top) < headBottom,
      ).length,
      overflowX: getComputedStyle(area).overflowX,
      overflowY: getComputedStyle(area).overflowY,
    };
  }, target);
}

/** A header cell's painted background and shadow, sampled by index. */
type HeadSample = { index: number; background: string; boxShadow: string };

/** Every header cell's painted background and shadow, by index. */
function headPaint(page: Page) {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll("table thead th")).map((cell) => {
      const style = getComputedStyle(cell);
      return { background: style.backgroundColor, boxShadow: style.boxShadow };
    }),
  );
}

test.describe("Sticky table headers", () => {
  for (const [label, path, storage] of [
    ["families", "/admin/families", STORAGE_ADMIN],
    ["wishes", "/admin/wishes", STORAGE_ADMIN],
    ["referrer families", "/referrer/families", STORAGE_REFERRER],
  ] as const) {
    test(`${label} — the column headers stay pinned under the header bar down a long list`, async ({ browser }) => {
      const context = await browser.newContext({ storageState: storage });
      const page = await context.newPage();
      await page.setViewportSize(VIEWPORT);
      await openList(page, path);

      // At the top of the page the header is not stuck anywhere — it sits where
      // the table starts, below the fold of controls.
      const atTop = await facts(page, 0);
      expect(atTop.headPosition).toBe("sticky");
      // One header row: every cell shares a top edge.
      expect(atTop.headTops).toHaveLength(1);
      expect(atTop.headTops[0]).toBeGreaterThan(atTop.barBottom);

      const scrolled = await facts(page, INTO_TABLE);
      // The page was tall enough to pin the header, not just to scroll.
      expect(scrolled.scrolled).toBeGreaterThanOrEqual(scrolled.pinsAt);
      expect(scrolled.headTops).toEqual([scrolled.barBottom]);
      // Body rows pass under the header's own bottom edge, so it is genuinely
      // covering content rather than sitting above the end of the list.
      expect(scrolled.rowsUnderHead).toBeGreaterThan(0);

      await context.close();
    });
  }

  test("the wrapper stays a horizontal-only scroller", async ({ browser }) => {
    const context = await browser.newContext({ storageState: STORAGE_ADMIN });
    const page = await context.newPage();
    await page.setViewportSize(VIEWPORT);
    await openList(page, "/admin/families");

    const state = await facts(page, 0);
    // The y axis is clipped rather than scrolled: the wrapper keeps its
    // horizontal scroller but is not a vertical scroll container.
    expect(state.overflowX).toBe("auto");
    expect(state.overflowY).toBe("clip");

    await context.close();
  });

  test("the column drag indicator still paints over the pinned header", async ({ browser }) => {
    const context = await browser.newContext({ storageState: STORAGE_ADMIN });
    const page = await context.newPage();
    await page.setViewportSize(VIEWPORT);
    await openList(page, "/admin/families");

    const resting = await headPaint(page);
    // The browser's own serialization of the indicator violet (the literal
    // DraggableTh paints its edge with), so the assertion tracks the palette
    // instead of hardcoding an oklab/rgb string.
    const violet = await page.evaluate(() => {
      const probe = document.createElement("div");
      probe.style.boxShadow = "0 0 0 1px #8b5cf6";
      document.body.append(probe);
      const serialized = getComputedStyle(probe).boxShadow;
      probe.remove();
      return serialized.split(" 0px")[0];
    });
    // Sample every header's background and shadow whenever a class changes
    // during the drag: a header-cell rule that outranks DraggableTh's
    // indicator classes leaves every sample equal to the resting paint —
    // including the shadow-color variable leaking into the indicator's edge.
    await page.evaluate(() => {
      const cells = Array.from(document.querySelectorAll("table thead th"));
      const samples: HeadSample[] = [];
      const record = () => {
        cells.forEach((cell, index) => {
          const style = getComputedStyle(cell);
          samples.push({ index, background: style.backgroundColor, boxShadow: style.boxShadow });
        });
      };
      new MutationObserver(record).observe(document.querySelector("table")!, {
        subtree: true,
        attributes: true,
        attributeFilter: ["class"],
      });
      (window as unknown as { samples: HeadSample[] }).samples = samples;
    });

    const heads = page.locator("table thead th");
    // Aim at the target's left edge so the drop is a deterministic "before"
    // insertion (same pattern as column-order.spec.ts); the source cells are
    // plain-text headers, so a center grab can't land on a control that
    // cancels the drag.
    await heads.nth(1).dragTo(heads.nth(3), { targetPosition: { x: 4, y: 8 } });

    const samples = await page.evaluate(() => (window as unknown as { samples: HeadSample[] }).samples);
    const repainted = samples.filter(
      (sample) => sample.background !== resting[sample.index].background || sample.boxShadow !== resting[sample.index].boxShadow,
    );
    expect(repainted.length).toBeGreaterThan(0);
    // The repainted sample must carry the indicator's violet edge, not just a
    // changed background: the hairline gray must not leak into it via
    // --tw-shadow-color.
    expect(samples.some((sample) => sample.boxShadow.includes(violet))).toBe(true);

    await context.close();
  });
});
