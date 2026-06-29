# Аналітична платформа для музичного стрімінгового сервісу (MongoDB)

Документо-орієнтована модель даних на базі [Spotify Tracks Dataset](https://www.kaggle.com/datasets/maharshipandya/-spotify-tracks-dataset)
(~114 000 треків). Проєкт демонструє проєктування схеми, запити з фільтрацією та
операторами масивів, аналітичні Aggregation Pipeline та оптимізацію через індекси.

---

## 1. Налаштування оточення (запуск з нуля)

1. Створити віртуальне середовище та встановити залежності:
   ```bash
   python3 -m venv venv
   source venv/bin/activate
   pip install -r requirements.txt
   ```
2. Завантажити [Spotify Tracks Dataset](https://www.kaggle.com/datasets/maharshipandya/-spotify-tracks-dataset)
   з Kaggle і покласти `dataset.csv` у корінь проєкту.
3. Створити безкоштовний кластер MongoDB Atlas (M0), створити у корені проєкту файл `.env`
   і вписати в нього свій рядок підключення `MONGO_URI`.
4. Завантажити сирі дані та трансформувати схему:
   ```bash
   python scripts/01_load_data.py
   mongosh "$MONGO_URI" --file scripts/02_transform.js
   ```
5. Виконати запити та аналітику:
   ```bash
   mongosh "$MONGO_URI" --file queries/part2_queries.js
   mongosh "$MONGO_URI" --file queries/part3_aggregations.js
   mongosh "$MONGO_URI" --file queries/part4_indexes.js
   ```

Порядок запуску важливий: кожен крок спирається на результат попереднього
(`tracks_raw` → `tracks` → запити та індекси).

---

## 2. Схема даних (колекція `tracks`)

Сирий CSV — плоский. Після трансформації кожен документ має таку структуру:

```json
{
  "_id": { "$oid": "6a4188f6294f8995caa9c09f" },
  "track_id": "5SuOikwiRyPMVoIQDJUgSV",
  "track_name": "Comedy",
  "album_name": "Comedy",
  "artists": ["Gen Hoshino"],
  "explicit": false,
  "popularity": 73,
  "duration_ms": 230666,
  "duration_sec": 230.7,
  "track_genre": "acoustic",
  "popularity_tier": "high",
  "audio_features": {
    "danceability": 0.676,
    "energy": 0.461,
    "loudness": -6.746,
    "speechiness": 0.143,
    "acousticness": 0.0322,
    "instrumentalness": 0.00000101,
    "liveness": 0.358,
    "valence": 0.715,
    "tempo": 87.917,
    "key": 1,
    "mode": 0,
    "time_signature": 4
  }
}
```

Ключові рішення схеми:
- усі аудіо-характеристики згруповані у вкладений об'єкт `audio_features`;
- `artists` — **масив** (трек може мати кількох виконавців);
- обчислювані поля `duration_sec` (тривалість у секундах) та `popularity_tier`
  (`high` ≥ 70, `medium` 40–69, `low` < 40).

---

## 3. Відповіді на теоретичні питання

### Частина 1 — схема

**1. Чому аудіо-характеристики винесені в окремий об'єкт `audio_features`, а не плоско?**

Я зібрав усі аудіофічі (danceability, energy, tempo та інші) в один вкладений об'єкт,
бо це одна логічна група — параметри звучання треку. Так документ читається простіше:
зверху метадані (назва, артисти, жанр), технічні метрики — окремим блоком. У запитах
теж зручно: `{ audio_features: 1 }` витягує весь блок, `{ audio_features: 0 }` ховає його.

Таке вкладення вигідне, коли поля майже завжди йдуть разом і їх кількість обмежена — це
мій випадок. Мінуси з'являються, якщо часто фільтрувати окремі під-поля (треба писати
довші шляхи типу `audio_features.tempo`) або якщо об'єкт безконтрольно росте — тоді є
ризик упертися в ліміт документа 16 МБ.

**2. Чому виконавці зберігаються як масив, а не як рядок? Які запити стають простішими?**

Бо в треку може бути кілька виконавців, і масив описує це чесно. З масивом простіше:
- шукати за артистом: `{ artists: "Harry Styles" }` сам матчить елемент масиву; з рядком
  `"A;B"` довелося б городити regex;
- рахувати аналітику через `$unwind` (топ-артисти, кількість треків) — це я роблю в частинах 2–3;
- користуватись операторами `$in`, `$all`, `$size`, `$elemMatch`;
- побудувати multikey-індекс по `artists`, що для рядка з роздільниками неможливо.

**3. Що таке `$out` і чим відрізняється від `$merge`? Коли який?**

Якщо коротко: `$out` перезаписує цільову колекцію цілком, `$merge` дописує або оновлює
в ній окремі документи.

| | `$out` | `$merge` |
|---|---|---|
| Що робить | замінює колекцію повністю | вставляє/оновлює окремі документи |
| Наявні дані | стираються | можна лишити, оновити або замінити (`whenMatched`/`whenNotMatched`) |
| Шардована ціль | ні | так |
| Коли беру | повна перебудова з нуля | періодичне оновлення, матеріалізовані view, upsert |

Я взяв `$out`, бо `tracks` щоразу будується заново з `tracks_raw` — мені потрібна чиста
заміна, а не злиття.

### Частина 2 — запити

**1. Для чого використовується `$unwind`?**

`$unwind` розкладає масив на окремі документи: з одного документа, де масив має N
елементів, виходить N документів — по одному на елемент. Мені це треба, щоб працювати
з кожним артистом окремо (наприклад, згрупувати треки по виконавцю).

**2. Чим `$stdDevPop` відрізняється від `$stdDevSamp`?**

Обидва рахують стандартне відхилення, різниця в дільнику:
- `$stdDevPop` ділить на N — коли в тебе вся сукупність даних;
- `$stdDevSamp` ділить на N−1 — коли це лише вибірка з більшої сукупності.

У задачі про викиди я рахую відхилення темпу по всіх треках жанру, тобто маю всю
сукупність — тому беру `$stdDevPop`.

### Частина 3 — аналітика

**1. Поріг «≥ 5 треків» у запиті 1: що буде при 1 і при > 50?**

При порозі 1 проходять усі артисти, навіть з одним треком. Тоді в топ лізуть
«однохітові» виконавці, де середня дорівнює популярності єдиного треку — це ненадійно:
на одному значенні розкид величезний, і випадковий хіт усе спотворює.

При порозі > 50 лишаються тільки дуже плідні артисти, їх мало. Середні стають
стабільнішими, але так можна викинути реально популярних виконавців з меншою кількістю
треків, та й самі середні тягнуться до загального середнього по базі.

**2. Поріг «≥ 100 треків» у запиті 3: що при зниженні до 50?**

У цьому датасеті в кожному жанрі ~1000 треків, тому і при 100, і при 50 проходять усі
жанри — результат не зміниться. Поріг тут потрібен для надійності: він відсікає дрібні
жанри, де середнє рахується на кількох треках і легко вилітає в крайнощі. На зовсім
малому порозі в рейтинг могли б пролізти нішеві жанри з нестабільним середнім.

---

## 4. Частина 4 — індекси та оптимізація

> Метрики `explain()` зняті на повному датасеті (113 999 треків) у MongoDB Atlas.

### Завдання 1. `find({ track_genre, danceability ≥ 0.7 }).sort({ popularity: -1 })`

Створений індекс (за правилом **ESR**: Equality → Sort → Range):
```js
db.tracks.createIndex({ track_genre: 1, popularity: -1, "audio_features.danceability": 1 })
```

| Метрика explain | ДО індексу | ПІСЛЯ індексу |
|---|---|---|
| `winningPlan` | **COLLSCAN** + **SORT** | **IXSCAN** + FETCH (без SORT) |
| `totalDocsExamined` | 113 999 | 354 |
| `totalKeysExamined` | 0 | 412 |
| `nReturned` | 354 | 354 |
| `executionTimeMillis` | 74 | 2 |

**Що змінилося:** до індексу MongoDB сканувала **всю колекцію** (COLLSCAN, 113 999 docs) і
сортувала результат у пам'яті (стадія SORT, обмеження 100 МБ). Після створення індексу
вона читає лише потрібний діапазон (IXSCAN), `totalDocsExamined` падає 113 999 → 354,
час — з 74 мс до 2 мс, а **стадія SORT зникає повністю** — індекс уже зберігає дані у
порядку `popularity`.

**Як зрозуміти, що індекс використовується:**
- стадія `IXSCAN` з `indexName: "genre_pop_dance_ESR"` замість `COLLSCAN`;
- `totalDocsExamined` ≈ `nReturned` (немає зайвого читання документів);
- немає окремої стадії `SORT`.

Вивід `explain("executionStats")`:

```text
ДО індексу
{
  winningPlan: {
    stage: 'SORT',
    sortPattern: { popularity: -1 },
    inputStage: { stage: 'COLLSCAN' }
  },
  nReturned: 354,
  totalKeysExamined: 0,
  totalDocsExamined: 113999,
  executionTimeMillis: 74
}

ПІСЛЯ індексу
{
  winningPlan: {
    stage: 'FETCH',
    inputStage: { stage: 'IXSCAN', indexName: 'genre_pop_dance_ESR' }
  },
  nReturned: 354,
  totalKeysExamined: 412,
  totalDocsExamined: 354,
  executionTimeMillis: 2
}
```

### Завдання 2. Складений індекс для «музики для роботи»

```js
db.tracks.createIndex({ explicit: 1, "audio_features.instrumentalness": 1, "audio_features.speechiness": 1 })
```
ESR: `explicit` — рівність (першим), `instrumentalness`/`speechiness` — діапазони (далі).
`explain()` запиту `{ explicit:false, instrumentalness>0.5, speechiness<0.1 }` показує
`IXSCAN` по `work_music_idx` (nReturned 16 141, totalDocsExamined ≈ nReturned, без COLLSCAN).

Вивід `explain("executionStats")`:

```text
{
  winningPlan: {
    stage: 'FETCH',
    inputStage: { stage: 'IXSCAN', indexName: 'work_music_idx' }
  },
  nReturned: 16141,
  totalKeysExamined: 16602,
  totalDocsExamined: 16141,
  executionTimeMillis: 36
}
```

### Завдання 3. Чи є `find({ track_genre:"pop", popularity:{$gte:70} })` покривним?

**Ні, у наведеному вигляді запит НЕ покривний.** Хоча обидва поля фільтра (`track_genre`,
`popularity`) входять до індексу `{ track_genre, popularity, danceability }`, метод
`find()` **без проєкції** повертає **весь документ** — усі поля (`track_name`,
`audio_features`, …) **та `_id`**, яких в індексі немає. Тому MongoDB змушена дістати
документи з диску — у плані з'являється стадія **FETCH**, а `totalDocsExamined > 0`.

Емпіричне підтвердження (explain):

| Варіант | Стадія | `totalDocsExamined` | Covered? |
|---|---|---|---|
| `find(q3)` без проєкції | `FETCH` → IXSCAN | **317** | ❌ ні |
| `find(q3, { _id:0, track_genre:1, popularity:1 })` | **`PROJECTION_COVERED`** → IXSCAN | **0** | ✅ так |

Щоб зробити запит покривним, треба обмежити проєкцію лише полями індексу й **вимкнути
`_id`**: тоді план переходить у `PROJECTION_COVERED`, а `totalDocsExamined = 0` —
відповідь повністю формується з індексу, без звернення до документів.

Вивід `explain("executionStats")`:

```text
3a) find(q3) без проєкції
{
  winningPlan: {
    stage: 'FETCH',
    inputStage: { stage: 'IXSCAN', indexName: 'genre_pop_dance_ESR' }
  },
  nReturned: 317,
  totalKeysExamined: 317,
  totalDocsExamined: 317
}

3b) find(q3, { _id: 0, track_genre: 1, popularity: 1 })
{
  winningPlan: {
    stage: 'PROJECTION_COVERED',
    inputStage: { stage: 'IXSCAN', indexName: 'genre_pop_dance_ESR' }
  },
  nReturned: 317,
  totalKeysExamined: 317,
  totalDocsExamined: 0
}
```

---

## Структура репозиторію

```
.
├── .env                        (локально, не комітиться)
├── .gitignore
├── requirements.txt
├── scripts/
│   ├── 01_load_data.py
│   └── 02_transform.js
├── queries/
│   ├── part2_queries.js
│   ├── part3_aggregations.js
│   └── part4_indexes.js
└── README.md
```

- `scripts/01_load_data.py` — завантаження CSV у колекцію `tracks_raw` (pandas + pymongo).
- `scripts/02_transform.js` — трансформація `tracks_raw` → `tracks` (Aggregation Pipeline, `$out`).
- `queries/part2_queries.js` — фільтрація, оператори масивів, викиди за темпом.
- `queries/part3_aggregations.js` — топ-виконавці, настрій, танцювальність жанрів.
- `queries/part4_indexes.js` — `explain()` до/після, складені індекси, covered query.
