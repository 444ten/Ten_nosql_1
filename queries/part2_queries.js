const db = db.getSiblingDB("spotify");

print("\n=== Завдання 1. Треки для вечірки ===");

const partyFilter = {
  "audio_features.danceability": { $gt: 0.7 },
  "audio_features.energy": { $gt: 0.7 },
  duration_ms: { $gte: 180000, $lte: 300000 }
};

print("Знайдено треків: " + db.tracks.countDocuments(partyFilter));
printjson(
  db.tracks.find(
    partyFilter,
    { _id: 0, track_name: 1, artists: 1, duration_sec: 1,
      "audio_features.danceability": 1, "audio_features.energy": 1 }
  ).limit(5).toArray()
);

print("\n=== Завдання 2. Виконавці, у яких усі треки популярні ===");

const allPopularArtists = db.tracks.aggregate([
  { $unwind: "$artists" },
  { $group: {
      _id: "$artists",
      track_count:    { $sum: 1 },
      min_popularity: { $min: "$popularity" },
      avg_popularity: { $avg: "$popularity" }
  }},
  { $match: { track_count: { $gte: 3 }, min_popularity: { $gte: 60 } } },
  { $sort: { avg_popularity: -1 } },
  { $limit: 20 },
  { $project: {
      _id: 0,
      artist: "$_id",
      track_count: 1,
      min_popularity: 1,
      avg_popularity: { $round: ["$avg_popularity", 1] }
  }}
]).toArray();

printjson(allPopularArtists);

print("\n=== Завдання 3. Нетипові треки за темпом ===");

const tempoOutliers = db.tracks.aggregate([
  { $group: {
      _id: "$track_genre",
      avg_tempo: { $avg: "$audio_features.tempo" },
      std_tempo: { $stdDevPop: "$audio_features.tempo" },
      tracks: { $push: {
          _id: "$_id",
          track_name: "$track_name",
          popularity: "$popularity",
          artists: "$artists",
          audio_features: { tempo: "$audio_features.tempo" }
      }}
  }},
  { $addFields: {
      outlier_threshold: { $add: ["$avg_tempo", { $multiply: [2, "$std_tempo"] }] }
  }},
  { $project: {
      _id: 0,
      genre: "$_id",
      avg_tempo: { $round: ["$avg_tempo", 0] },
      outlier_threshold: { $round: ["$outlier_threshold", 1] },
      outlier_tracks: {
        $filter: {
          input: "$tracks",
          as: "t",
          cond: { $gt: ["$$t.audio_features.tempo", "$outlier_threshold"] }
        }
      }
  }},
  { $match: { "outlier_tracks.0": { $exists: true } } },
  { $sort: { genre: 1 } }
]).toArray();

print("Жанрів з нетиповими треками: " + tempoOutliers.length);
printjson(tempoOutliers.slice(0, 2));

print("\n=== Завдання 4. Треки для фонової роботи ===");

const backgroundFilter = {
  "audio_features.loudness": { $lt: -10 },
  "audio_features.speechiness": { $lt: 0.1 },
  "audio_features.instrumentalness": { $gt: 0.5 },
  explicit: false
};

print("Знайдено треків: " + db.tracks.countDocuments(backgroundFilter));
printjson(
  db.tracks.find(
    backgroundFilter,
    { _id: 0, track_name: 1, artists: 1, track_genre: 1,
      "audio_features.loudness": 1, "audio_features.instrumentalness": 1 }
  ).limit(5).toArray()
);
