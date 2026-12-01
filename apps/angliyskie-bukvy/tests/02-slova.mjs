// Слова: списки из вставленного текста, диктант с самопроверкой и с клавиатурой, трудные слова, общий список через db.

const st = (page) => page.evaluate(() => window.OT.state());
const click = (page, sel) => page.evaluate((s) => document.querySelector(s).click(), sel);
const words = (page) => click(page, '.tabs [data-tab="words"]');

// Подставной window.claude с db: документы в памяти, onSnapshot отдаёт текущее состояние и внешние записи через __db.push.
function mockDb({ readonly = false } = {}) {
  const store = {}, subs = {};
  const snap = (path) => (store[path]
    ? { exists: true, data: () => store[path], metadata: { fromCache: false } }
    : { exists: false, data: () => undefined, metadata: { fromCache: false } });
  window.__db = {
    store, writes: 0,
    push(path, data) { store[path] = data; (subs[path] || []).forEach((f) => f(snap(path))); },
  };
  const db = {
    doc(path) {
      return {
        path,
        set(d) {
          if (readonly) return Promise.reject({ code: "invalid_argument", message: "no write" });
          window.__db.writes++; store[path] = JSON.parse(JSON.stringify(d)); return Promise.resolve();
        },
        onSnapshot(next) { (subs[path] = subs[path] || []).push(next); setTimeout(() => next(snap(path)), 0); return () => {}; },
      };
    },
  };
  window.claude = { use: (n) => Promise.resolve(n === "db" ? db : null) };
}

async function setList(page, name, text) {
  await page.evaluate(({ name, text }) => {
    document.getElementById("e-new").click();
    document.getElementById("e-name").value = name;
    const t = document.getElementById("e-text"); t.value = text; t.dispatchEvent(new Event("input"));
    document.getElementById("e-save").click();
  }, { name, text });
}

export function register({ test, assert, eq }) {

  test("Слова 1: по умолчанию два списка-примера, диктант по первому с переводом, образец прописью", async ({ page }) => {
    await words(page);
    let s = await st(page);
    eq(s.words.lists.map((l) => l.id), ["sample-short", "sample-school"]);
    eq(s.words.store, "local");
    eq(await page.textContent("#w-start"), "Начать: 12 слов");
    await click(page, "#w-start");
    s = await st(page);
    eq(s.words.run.list[0], "cat", "по списку, первое слово cat");
    eq(await page.textContent("#w-hintline"), "кот", "подсказка — перевод");
    assert(await page.isHidden("#w-answer"), "образец скрыт до проверки");
    await click(page, "#w-check");
    eq(await page.textContent("#w-print"), "cat");
    const inked = await page.evaluate(() => {
      const c = document.getElementById("w-model"), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 200) n++; return n;
    });
    assert(inked > 500, "на образце нарисовано слово: " + inked);
    await click(page, "#w-no");
    await click(page, "#w-check"); await click(page, "#w-ok");
    s = await st(page);
    eq(s.words.run.res, [false, true]);
    eq(s.words.hard, { cat: 2 });
  });

  test("Слова 2: разбор вставленного текста — тире, дефис, таб, номера, перевёрнутые пары, запятые, мусор", async ({ page }) => {
    await words(page);
    await setList(page, "Unit 3", [
      "1. cat — кот",
      "dog - собака",
      "pen\tручка",
      "лиса — fox",
      "T-shirt = футболка",
      "don’t: не",
      "bus автобус",
      "red, big, small",
      "просто русская строка",
      "",
      "cat — кошка",
    ].join("\n"));
    const s = await st(page);
    const l = s.words.lists.find((x) => x.name === "Unit 3");
    assert(l, "список сохранён");
    eq(l.words, ["cat", "dog", "pen", "fox", "T-shirt", "don't", "bus", "red", "big", "small"]);
    eq(l.ru, ["кот", "собака", "ручка", "лиса", "футболка", "не", "автобус", "", "", ""]);
    eq(s.words.list, l.id, "новый список выбран для диктанта");
    const msg = await page.textContent("#e-msg");
    assert(/Сохранено: 10 слов\./.test(msg) && /строки 9/.test(msg), "сообщение: " + msg);
    eq(await page.inputValue("#e-text"), "cat — кот\ndog — собака\npen — ручка\nfox — лиса\nT-shirt — футболка\ndon't — не\nbus — автобус\nred\nbig\nsmall");
    await page.reload();
    await page.waitForFunction(() => window.OT && window.OT.state);
    eq((await st(page)).words.lists.find((x) => x.name === "Unit 3").words.length, 10, "список пережил перезагрузку");
    await page.fill("#e-text", "sun — солнце");
    await click(page, '.tabs [data-tab="abc"]'); await words(page);
    eq(await page.inputValue("#e-text"), "sun — солнце", "недописанный список не пропал при смене вкладки");
  });

  test("Слова 3: клавиатура — ошибочное написание нигде не остаётся, верное засчитано, трудные слова", async ({ page }) => {
    await words(page);
    await setList(page, "Два", "cat — кот\ndog — собака");
    await click(page, '#w-mode [data-v="type"]');
    await click(page, "#w-start");
    assert(await page.isHidden("#w-pad"), "в режиме клавиатуры поле для пера скрыто");
    await page.fill("#w-type", "kat");
    await page.press("#w-type", "Enter");
    eq(await page.inputValue("#w-type"), "", "поле очищено");
    const text = await page.evaluate(() => document.body.innerText);
    assert(!/\bkat\b/i.test(text), "ошибочное «kat» не показано");
    assert(/Здесь ошибка/.test(await page.textContent("#w-verdict")));
    eq(await page.textContent("#w-print"), "cat", "показано верное написание");
    await click(page, "#w-next");
    await page.fill("#w-type", " Dog ");
    await click(page, "#w-check");
    eq(await page.textContent("#w-verdict"), "Верно!", "регистр и пробелы не важны");
    await click(page, "#w-next");
    let s = await st(page);
    eq(s.words.run.done, true);
    eq(await page.textContent("#w-score"), "1 из 2");
    eq(await page.textContent("#w-mist .hw"), "cat");
    await click(page, "#w-new");
    eq(await page.locator('#w-lists button[data-id="hard"]').count(), 1, "появился список «Трудные слова»");
    await click(page, '#w-lists button[data-id="hard"]');
    await click(page, "#w-start");
    s = await st(page);
    eq(s.words.run.list, ["cat"]);
  });

  test("Слова 4: «По буквам» подсвечивает буквы слова, длинное слово целиком на линейках", async ({ page }) => {
    await words(page);
    await setList(page, "Длинное", "breakfast — завтрак");
    await click(page, "#w-start");
    await click(page, "#w-check");
    await click(page, "#w-spell");
    eq(await page.evaluate(() => [...document.querySelectorAll("#w-print span")].findIndex((x) => x.classList.contains("say"))), 0, "первая буква подсвечена");
    const edge = await page.evaluate(() => {
      const c = document.getElementById("w-model"), w = c.width, h = c.height, d = c.getContext("2d").getImageData(0, 0, w, h).data;
      const ink = (x) => { for (let y = 0; y < h; y++) { const i = (y * w + x) * 4; if (d[i + 3] > 200 && d[i + 2] > d[i] + 60) return true; } return false; };
      return { left: ink(2), right: ink(w - 3) };
    });
    eq(edge, { left: false, right: false }, "слово не упирается в края холста");
  });

  test("Слова 5: на claude.ai списки общие через db — запись, внешнее обновление, режим только чтения", async ({ page }) => {
    await page.addInitScript(mockDb);
    await page.reload();
    await page.waitForFunction(() => window.OT && window.OT.state().words.store === "db");
    await words(page);
    assert(/общие/.test(await page.textContent("#e-where")));
    await setList(page, "С телефона", "cat — кот");
    await page.waitForFunction(() => window.__db.store["bukvy/words"]);
    const saved = await page.evaluate(() => window.__db.store["bukvy/words"]);
    assert(saved.lists.some((l) => l.name === "С телефона" && l.words[0].w === "cat"), "список записан в bukvy/words");
    await page.evaluate(() => window.__db.push("bukvy/words", { lists: [{ id: "x1", name: "С планшета", words: [{ w: "sun", ru: "солнце" }] }], updatedAt: Date.now() + 60000 }));
    const s = await st(page);
    eq(s.words.lists.map((l) => l.name), ["С планшета"], "внешнее обновление пришло");
    eq(await page.textContent("#w-start"), "Начать: 1 слово");

    const ro = await page.context().newPage();
    await ro.addInitScript(mockDb, { readonly: true });
    await ro.goto(page.url());
    await ro.waitForFunction(() => window.OT && window.OT.state().words.store === "db");
    await ro.evaluate(() => document.querySelector('.tabs [data-tab="words"]').click());
    await setList(ro, "Нельзя", "dog");
    await ro.waitForFunction(() => window.OT.state().words.readonly === true);
    assert(/только смотреть/.test(await ro.textContent("#e-where")));
    eq(await ro.isDisabled("#e-save"), true);
    await ro.close();
  });
}
