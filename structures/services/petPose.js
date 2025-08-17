const { getEmotionKey } = require('./petEmotion');

const DEFAULT_POSE = 'idle';

/**
 * ตัดสิน pose โดยตรงจากค่าความล้า/ความเอ็นดู ฯลฯ
 * - sleep: fatigue >= 14
 * - angry: emotion === 'angry'
 * - seep: ซึมๆ (fatigue >= 8 หรือ affection <= 10) แต่ยังไม่ถึง sleep/angry
 * - อื่นๆ: idle
 */
function getPoseKey(petDoc) {
  if (!petDoc) return DEFAULT_POSE;

  const emotion = getEmotionKey(petDoc);
  const affection = Number(petDoc.affection ?? 0);
  const fatigue = Number(petDoc.fatigue ?? 0);

  if (fatigue >= 14) return 'sleep';
  if (emotion === 'angry') return 'angry';
  if ((fatigue >= 8 && fatigue < 14) || affection <= 10) return 'seep';
  return DEFAULT_POSE;
}

module.exports = { getPoseKey }; 