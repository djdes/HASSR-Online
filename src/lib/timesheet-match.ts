/**
 * Загрузка табеля (2026-12-13): сопоставление строк табеля с людьми и
 * подразделений табеля с объектами организации.
 *
 * Модуль чистый (без Prisma и exceljs) — его читают и окно предпросмотра в
 * браузере (счётчики смен по объектам), и сервер (`/api/staff/timesheet/*`),
 * чтобы «что показали» и «что записали» считались одним кодом.
 *
 * Люди:
 *   • exact — те же слова без регистра, «ё», порядка слов; или в табеле нет
 *     отчества, которое есть в карточке (и наоборот). Только если такой
 *     человек один.
 *   • fuzzy — слово совпало началом («Влад» ≈ «Владислав») или с одной
 *     опечаткой («Андриянов» ≈ «Адриянов», «Камилла» ≈ «Камила»); хотя бы
 *     одно слово совпадает точно. Требует подтверждения в окне.
 *   • none — не нашли.
 * Объекты: подразделение «КУРУМ» → `Ресторан "Курум"`, «ВОЛКОВСКАЯ» →
 * `Бар "Волковский"`, «БЛИННАЯ (Асыр)» → `Блинная "Асыр"`. Все слова
 * подразделения должны найтись в названии объекта.
 */

export type TimesheetStaff = {
  id: string;
  name: string;
  positionTitle?: string | null;
  buildingIds?: readonly string[] | null;
};

export type TimesheetBuilding = {
  id: string;
  name: string;
  /** "office" — офис организации. */
  kind?: string | null;
};

export type NameMatchStatus = "exact" | "fuzzy" | "none";

export type NameMatch = {
  status: NameMatchStatus;
  /** Предложенный человек (для fuzzy — до подтверждения). */
  userId: string | null;
  /** Кандидаты, лучший первым (для fuzzy и неоднозначных exact). */
  candidateIds: string[];
};

const LATIN_DIGRAPHS: Array<[string, string]> = [
  ["sch", "щ"],
  ["sh", "ш"],
  ["ch", "ч"],
  ["zh", "ж"],
  ["kh", "х"],
  ["ts", "ц"],
  ["ya", "я"],
  ["yu", "ю"],
  ["yo", "е"],
];
const LATIN_LETTERS: Record<string, string> = {
  a: "а", b: "б", c: "к", d: "д", e: "е", f: "ф", g: "г", h: "х", i: "и", j: "й",
  k: "к", l: "л", m: "м", n: "н", o: "о", p: "п", q: "к", r: "р", s: "с", t: "т",
  u: "у", v: "в", w: "в", x: "кс", y: "й", z: "з",
};

/** «Montana» → «монтана»: латинское название объекта сравнимо с кириллицей. */
function latinToCyrillic(token: string): string {
  if (!/[a-z]/.test(token)) return token;
  let out = token;
  for (const [from, to] of LATIN_DIGRAPHS) out = out.split(from).join(to);
  return out.replace(/[a-z]/g, (letter) => LATIN_LETTERS[letter] ?? letter);
}

/** Слова без регистра, «ё», цифр, кавычек и знаков: «Багышова Рамзия070857» → [багышова, рамзия]. */
export function nameTokens(value: string | null | undefined): string[] {
  return (value ?? "")
    .toLocaleLowerCase("ru")
    .replace(/ё/g, "е")
    .replace(/[^\p{L}]+/gu, " ")
    .split(" ")
    .filter(Boolean)
    .map(latinToCyrillic);
}

/** Ключ человека без порядка слов: одинаковые ФИО в разных строках табеля — один человек. */
export function personKey(name: string): string {
  return [...nameTokens(name)].sort().join(" ");
}

/** Ключ подразделения в сопоставлении «подразделение → объект»; «—» и пусто — "". */
export function subdivisionKey(subdivision: string | null | undefined): string {
  return nameTokens(subdivision).join(" ");
}

/** Расстояние Дамерау — Левенштейна (перестановка соседних букв — одна правка). */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const rows = a.length + 1;
  const cols = b.length + 1;
  const d: number[][] = Array.from({ length: rows }, (_, i) => {
    const row = new Array<number>(cols).fill(0);
    row[0] = i;
    return row;
  });
  for (let j = 0; j < cols; j++) d[0][j] = j;
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[a.length][b.length];
}

/** Похожесть двух слов имени: 1 — то же слово, 0.85 — начало или опечатка, 0.7 — две опечатки в длинном слове. */
export function tokenSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  const shorter = a.length <= b.length ? a : b;
  const longer = shorter === a ? b : a;
  if (shorter.length >= 3 && longer.startsWith(shorter)) return 0.85;
  const distance = editDistance(a, b);
  if (distance === 1 && shorter.length >= 4) return 0.85;
  if (distance === 2 && shorter.length >= 8) return 0.7;
  return 0;
}

type PairScore = { matched: number; exactPairs: number; total: number };

/** Жадное сопоставление слов двух имён: лучшие пары, без повторного использования слова. */
function pairTokens(a: readonly string[], b: readonly string[]): PairScore {
  const pairs: Array<{ i: number; j: number; score: number }> = [];
  a.forEach((left, i) =>
    b.forEach((right, j) => {
      const score = tokenSimilarity(left, right);
      if (score > 0) pairs.push({ i, j, score });
    }),
  );
  pairs.sort((x, y) => y.score - x.score);
  const usedA = new Set<number>();
  const usedB = new Set<number>();
  let matched = 0;
  let exactPairs = 0;
  let total = 0;
  for (const pair of pairs) {
    if (usedA.has(pair.i) || usedB.has(pair.j)) continue;
    usedA.add(pair.i);
    usedB.add(pair.j);
    matched += 1;
    total += pair.score;
    if (pair.score === 1) exactPairs += 1;
  }
  return { matched, exactPairs, total };
}

function isSubset(small: readonly string[], big: readonly string[]): boolean {
  const pool = [...big];
  for (const token of small) {
    const index = pool.indexOf(token);
    if (index < 0) return false;
    pool.splice(index, 1);
  }
  return true;
}

/** Подготовленный список людей для многократного поиска. */
export type StaffIndex = Array<{ id: string; tokens: string[]; key: string }>;

export function buildStaffIndex(staff: readonly TimesheetStaff[]): StaffIndex {
  return staff
    .map((person) => {
      const tokens = nameTokens(person.name);
      return { id: person.id, tokens, key: [...tokens].sort().join(" ") };
    })
    .filter((person) => person.tokens.length > 0);
}

/** Человек из табеля → сотрудник организации (`index` — `buildStaffIndex(staff)`). */
export function matchStaffName(name: string, index: StaffIndex): NameMatch {
  const tokens = nameTokens(name);
  if (tokens.length === 0) return { status: "none", userId: null, candidateIds: [] };
  const key = [...tokens].sort().join(" ");

  // Те же слова в любом порядке.
  const same = index.filter((person) => person.key === key).map((person) => person.id);
  if (same.length === 1) return { status: "exact", userId: same[0], candidateIds: same };
  if (same.length > 1) return { status: "fuzzy", userId: same[0], candidateIds: same };

  // Без отчества в одном из имён: «Иванов Иван» ↔ «Иванов Иван Петрович».
  if (tokens.length >= 2) {
    const nested = index
      .filter(
        (person) =>
          person.tokens.length >= 2 &&
          Math.abs(person.tokens.length - tokens.length) === 1 &&
          (isSubset(tokens, person.tokens) || isSubset(person.tokens, tokens)),
      )
      .map((person) => person.id);
    if (nested.length === 1) return { status: "exact", userId: nested[0], candidateIds: nested };
    if (nested.length > 1) return { status: "fuzzy", userId: nested[0], candidateIds: nested };
  }

  // Похожие: каждое слово короткого имени нашло пару, хотя бы одно — точную.
  const scored: Array<{ id: string; score: number }> = [];
  for (const person of index) {
    const need = Math.min(tokens.length, person.tokens.length);
    const pair = pairTokens(tokens, person.tokens);
    if (pair.matched < need) continue;
    if (need >= 2 && pair.exactPairs === 0) continue;
    // Остальные слова не на пару — штраф, чтобы полное совпадение шло выше.
    const extra = Math.abs(tokens.length - person.tokens.length);
    scored.push({ id: person.id, score: pair.total / need - extra * 0.05 });
  }
  if (scored.length === 0) return { status: "none", userId: null, candidateIds: [] };
  scored.sort((a, b) => b.score - a.score);
  const candidateIds = scored.slice(0, 5).map((item) => item.id);
  return { status: "fuzzy", userId: candidateIds[0], candidateIds };
}

/** Похожие слова названий: то же, общий корень («волковская» ≈ «волковский») или одна опечатка. */
function stemMatch(a: string, b: string): boolean {
  if (a === b) return true;
  const shorter = Math.min(a.length, b.length);
  let prefix = 0;
  while (prefix < shorter && a[prefix] === b[prefix]) prefix += 1;
  if (prefix >= 4 && prefix >= shorter - 3) return true;
  return shorter >= 5 && editDistance(a, b) === 1;
}

/** Подразделение табеля → объект: все слова подразделения есть в названии объекта. */
export function suggestBuildingForSubdivision(
  subdivision: string | null | undefined,
  buildings: readonly TimesheetBuilding[],
): string | null {
  const tokens = nameTokens(subdivision);
  if (tokens.length === 0) return null;
  let best: { id: string; extra: number } | null = null;
  let tie = false;
  for (const building of buildings) {
    const buildingTokens = nameTokens(building.name);
    const pool = [...buildingTokens];
    let ok = true;
    for (const token of tokens) {
      const index = pool.findIndex((candidate) => stemMatch(token, candidate));
      if (index < 0) {
        ok = false;
        break;
      }
      pool.splice(index, 1);
    }
    if (!ok) continue;
    const extra = pool.length;
    if (!best || extra < best.extra) {
      best = { id: building.id, extra };
      tie = false;
    } else if (extra === best.extra) {
      tie = true;
    }
  }
  return best && !tie ? best.id : null;
}

export function isOfficeKind(building: Pick<TimesheetBuilding, "kind"> | null | undefined): boolean {
  return building?.kind === "office";
}

/**
 * Объект смены строки: сопоставленное подразделение, иначе единственный
 * объект (не офис) человека, иначе без объекта.
 */
export function resolveRowBuildingId(params: {
  subdivisionBuildingId: string | null | undefined;
  user: Pick<TimesheetStaff, "buildingIds"> | null | undefined;
  buildings: readonly TimesheetBuilding[];
}): string | null {
  if (params.subdivisionBuildingId) return params.subdivisionBuildingId;
  const own = (params.user?.buildingIds ?? []).filter((id) => {
    const building = params.buildings.find((item) => item.id === id);
    return building !== undefined && !isOfficeKind(building);
  });
  const unique = [...new Set(own)];
  return unique.length === 1 ? unique[0] : null;
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** «2026-11» */
export function monthKeyOf(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, "0")}`;
}
