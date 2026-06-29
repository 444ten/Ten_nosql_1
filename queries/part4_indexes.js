const db = db.getSiblingDB("spotify");

function summarize(label, exp) {
  const es = exp.executionStats;
  print("\n--- " + label + " ---");
  printjson({
    winningPlan: exp.queryPlanner.winningPlan,
    nReturned:           es.nReturned,
    totalKeysExamined:   es.totalKeysExamined,
    totalDocsExamined:   es.totalDocsExamined,
    executionTimeMillis: es.executionTimeMillis
  });
}

print("\n========== ЗАВДАННЯ 1 ==========");

const q1 = { track_genre: "pop", "audio_features.danceability": { $gte: 0.7 } };
const q1sort = { popularity: -1 };

db.tracks.dropIndexes();

summarize("ДО індексу",
  db.tracks.find(q1).sort(q1sort).explain("executionStats"));

db.tracks.createIndex(
  { track_genre: 1, popularity: -1, "audio_features.danceability": 1 },
  { name: "genre_pop_dance_ESR" }
);

summarize("ПІСЛЯ індексу",
  db.tracks.find(q1).sort(q1sort).explain("executionStats"));

print("\n========== ЗАВДАННЯ 2 ==========");

db.tracks.createIndex(
  { explicit: 1, "audio_features.instrumentalness": 1, "audio_features.speechiness": 1 },
  { name: "work_music_idx" }
);

const q2 = {
  explicit: false,
  "audio_features.instrumentalness": { $gt: 0.5 },
  "audio_features.speechiness": { $lt: 0.1 }
};

summarize("Запит 'музика для роботи' (з індексом work_music_idx)",
  db.tracks.find(q2).explain("executionStats"));

print("\n========== ЗАВДАННЯ 3 ==========");

const q3 = { track_genre: "pop", popularity: { $gte: 70 } };

summarize("3a. find() без проєкції — НЕ covered (є стадія FETCH)",
  db.tracks.find(q3).explain("executionStats"));

summarize("3b. проєкція {_id:0, track_genre:1, popularity:1} — covered",
  db.tracks.find(q3, { _id: 0, track_genre: 1, popularity: 1 }).explain("executionStats"));

print("\n=== Поточні індекси колекції tracks ===");
printjson(db.tracks.getIndexes());
