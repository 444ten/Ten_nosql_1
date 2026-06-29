const db = db.getSiblingDB("spotify");

db.tracks.drop();

db.tracks_raw.aggregate([
  {
    $project: {
      track_id: 1,
      track_name: 1,
      album_name: 1,
      explicit: 1,
      popularity: 1,
      duration_ms: 1,
      track_genre: 1,
      artists_raw: "$artists",
      audio_features: {
        danceability:     "$danceability",
        energy:           "$energy",
        loudness:         "$loudness",
        speechiness:      "$speechiness",
        acousticness:     "$acousticness",
        instrumentalness: "$instrumentalness",
        liveness:         "$liveness",
        valence:          "$valence",
        tempo:            "$tempo",
        key:              "$key",
        mode:             "$mode",
        time_signature:   "$time_signature"
      }
    }
  },
  {
    $addFields: {
      artists: {
        $map: {
          input: { $split: ["$artists_raw", ";"] },
          as: "a",
          in: { $trim: { input: "$$a" } }
        }
      },
      duration_sec: { $round: [{ $divide: ["$duration_ms", 1000] }, 1] },
      popularity_tier: {
        $switch: {
          branches: [
            { case: { $gte: ["$popularity", 70] }, then: "high" },
            { case: { $gte: ["$popularity", 40] }, then: "medium" }
          ],
          default: "low"
        }
      }
    }
  },
  { $project: { artists_raw: 0 } },
  { $out: "tracks" }
]);

print("Документів у tracks: " + db.tracks.countDocuments({}));
print("Приклад документа:");
printjson(db.tracks.findOne());
