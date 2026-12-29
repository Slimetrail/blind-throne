// Bridge to internal-only features. In store builds, scripts/build-web.mjs replaces
// this file with a tiny no-op stub and omits internal-features.js completely.
export {
  LEARNING_BOUNDS,
  loadBotWeights,
  resetAllBotLearning,
  recordBotChoice,
  recordBotMoveLog,
  updateBotLearningAfterMatch,
  recordAnonymousMatchStats,
  downloadStatsExportJson,
} from "./internal-features.js";
