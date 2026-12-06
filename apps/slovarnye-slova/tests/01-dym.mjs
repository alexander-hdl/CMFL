// Дым: вкладки, размеры кнопок, раунд «Вставь букву» со штрафом и бонусами, «Запомни и напиши», обмен звёзд на приз.

const st = (page) => page.evaluate(() => window.OT.state());
const click = (page, sel) => page.evaluate((s) => document.querySelector(s).click(), sel);

export function register({ test, assert, eq }) {

  test("Дым 1: загрузка — 97 слов, открыта тренировка, звёзд 0", async ({ page }) => {
    const s = await st(page);
    eq(s.words.length, 97); eq(s.S.stars, 0); eq(s.round, null);
    assert(s.words.includes("до свидания") && s.words.includes("Москва"), "слова из словаря на месте");
  });

  test("Дым 2: четыре вкладки на 1280 и 390 — виден один раздел, без горизонтальной прокрутки, кнопки от 48 px", async ({ page }) => {
    for (const [w, h] of [[1280, 800], [390, 844]]) {
      await page.setViewportSize({ width: w, height: h });
      for (const t of ["train", "dict", "prize", "rules"]) {
        await click(page, `.tabs [data-tab="${t}"]`);
        const r = await page.evaluate(() => ({
          visible: ["train", "dict", "prize", "rules"].filter((k) => !document.getElementById("p-" + k).hidden),
          small: [...document.querySelectorAll("button")].filter((b) => b.offsetParent)
            .map((b) => [b.textContent.trim(), Math.round(b.getBoundingClientRect().height)]).filter(([, hgt]) => hgt < 48),
          scroll: document.documentElement.scrollWidth <= document.documentElement.clientWidth,
        }));
        eq(r.visible, [t], `${w}: виден только p-${t}`);
        eq(r.small, [], `${w}/${t}: кнопки от 48 px`);
        assert(r.scroll, `${w}/${t}: нет горизонтальной прокрутки`);
      }
    }
  });

  test("Дым 3: «Вставь букву» — серия ×2, штраф −5, работа над ошибками +2, итог сходится со счётом", async ({ page }) => {
    await click(page, '.mode[data-v="gaps"]');
    await click(page, "#r-start");
    for (let i = 0; i < 10; i++) {
      for (;;) {
        const s = await st(page);
        if (s.round.phase !== "ask") break;
        const opts = await page.evaluate(() => [...document.querySelectorAll(".opt")].map((o) => o.dataset.o));
        assert(opts.includes(s.round.gap), "верная буква есть среди вариантов");
        const pick = i === 4 ? opts.find((o) => o !== s.round.gap) : s.round.gap; // пятое слово — нарочно с ошибкой
        await click(page, `.opt[data-o="${pick}"]`);
      }
      const s = await st(page);
      if (i === 4) {
        eq(s.round.phase, "fix"); eq(s.round.streak, 0);
        eq(s.S.stars, 5 + 5 + 10 + 10 - 5, "5+5, потом серия ×2, потом штраф");
        await page.fill("#r-type", "абвгд"); await page.keyboard.press("Enter");
        eq((await st(page)).round.phase, "fix", "с ошибкой дальше не пускает");
        await page.fill("#r-type", s.round.word); await page.keyboard.press("Enter");
      } else { eq(s.round.phase, "ok"); await click(page, "#r-next"); }
    }
    const s = await st(page);
    assert(s.round.done, "раунд закончен");
    eq(s.S.stars, 25 + 2 + 5 + 5 + 10 + 10 + 10 + 25, "слова 70, штраф 5, работа над ошибками 2, медаль 25");
    eq(s.S.rounds, 1); eq(s.S.clean, 0);
    const total = await page.evaluate(() => document.querySelector("#r-gains .total b").textContent.trim());
    eq(total, "+92");
    eq(Object.values(s.S.words).filter((w) => w.h > 0).length, 1, "одно слово стало трудным");
  });

  test("Дым 4: «Запомни и напиши» — слово прячется, е вместо ё и регистр", async ({ page }) => {
    await click(page, '.mode[data-v="look"]');
    await click(page, "#r-start");
    const s = await st(page);
    await page.waitForSelector("#r-type", { timeout: 9000 });
    eq(await page.evaluate(() => document.querySelector(".page .word").textContent), "?", "слово спрятано");
    await page.fill("#r-type", s.round.word.replace("ё", "е")); await page.keyboard.press("Enter");
    eq((await st(page)).round.phase, "ok");
    eq((await st(page)).S.stars, 8);
  });

  test("Дым 6: буквы при вводе — верные зелёные, неверная красная и сразу ошибка; рамки слов в словаре", async ({ page }) => {
    await click(page, '.mode[data-v="look"]');
    await click(page, "#r-start");
    const w = (await st(page)).round.word;
    await page.waitForSelector("#r-type", { timeout: 9000 });
    await page.locator("#r-type").pressSequentially(w.slice(0, 2));
    eq(await page.evaluate(() => [...document.querySelectorAll("#r-echo span")].map((x) => x.className)), ["g", "g"]);
    await page.locator("#r-type").pressSequentially("ъ");
    eq(await page.evaluate(() => document.querySelector("#r-echo span:last-child").className), "r");
    await page.waitForFunction(() => window.OT.state().round.phase === "fix");
    let s = await st(page);
    eq(s.S.words[w.toLowerCase()].h, 1, "после ошибки рамка красная");
    await page.fill("#r-type", w); await page.keyboard.press("Enter");
    await click(page, "#r-stop");
    await click(page, '.tabs [data-tab="dict"]');
    eq(await page.locator("#d-list .w.red").count(), 1); eq(await page.locator("#d-list .w.green").count(), 0);
    // три верных ответа подряд после ошибки: рамка зеленеет, +5 за победу и +15 за выученное слово
    await page.evaluate((k) => { const d = JSON.parse(localStorage.getItem("rus-slova-v1")); d.words[k].b = 2; d.updatedAt += 1; localStorage.setItem("rus-slova-v1", JSON.stringify(d)); }, w.toLowerCase());
    await page.reload(); await page.waitForFunction(() => window.OT);
    await click(page, '.tabs [data-tab="train"]');
    await click(page, '#r-set [data-v="hard"]');
    await click(page, "#r-start");
    await page.waitForSelector("#r-type", { timeout: 9000 });
    const before = (await st(page)).S.stars;
    await page.fill("#r-type", w); await page.keyboard.press("Enter");
    s = await st(page);
    eq(s.S.words[w.toLowerCase()].h, 0); eq(s.S.stars - before, 8 + 5 + 15);
    await click(page, "#r-next");
    await click(page, '.tabs [data-tab="dict"]');
    eq(await page.locator("#d-list .w.green").count(), 1); eq(await page.locator("#d-list .w.red").count(), 0);
    eq(await page.evaluate(() => getComputedStyle(document.querySelector("#d-list .orf")).fontWeight), "700");
  });

  test("Дым 5: призы — обмен звёзд, список призов от родителей", async ({ page }) => {
    await page.evaluate(() => { localStorage.setItem("rus-slova-v1", JSON.stringify({ stars: 600, total: 600, updatedAt: 1 })); });
    await page.reload(); await page.waitForFunction(() => window.OT);
    await click(page, '.tabs [data-tab="prize"]');
    await click(page, "#z-list button:not([disabled])");
    await click(page, "#z-yes");
    let s = await st(page);
    eq(s.S.stars, 100); eq(s.S.total, 600, "звание не падает от покупки"); eq(s.S.got.length, 1);
    await page.evaluate(() => { document.querySelector("details").open = true; });
    await page.fill("#z-text", "Новая книга — 300\nбез цены");
    await click(page, "#z-save");
    eq((await st(page)).S.prizes.length, 4, "строка без цены не сохраняется");
    await page.fill("#z-text", "Новая книга — 300");
    await click(page, "#z-save");
    eq((await st(page)).S.prizes.map((p) => [p.name, p.cost]), [["Новая книга", 300]]);
  });
}
