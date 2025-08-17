const DEFAULT_EMOTION = 'idle';

/**
 * คำนวณอารมณ์ของ pet จากค่านิยามใหม่และ legacy
 * feeling map: angry, happy, hungry, playing, sleep, smelly, unclean
 * - angry: affection ต่ำมาก
 * - happy: affection สูง + fullness ดี + dirtiness ต่ำ
 * - hungry: fullness ต่ำ
 * - playing: affection พอใช้ + fatigue ต่ำ
 * - sleep: fatigue สูง
 * - smelly: dirtiness สูงมาก (แมลงวันตอม)
 * - unclean: dirtiness สูง (มีฟองเขียว)
 */
function getEmotionKey(petDoc) {
  if (!petDoc) return DEFAULT_EMOTION;

  const affection = Number(petDoc.affection ?? 0);     // 0..20 สูง=เอ็นดูมาก
  const fullness = Number(petDoc.fullness ?? 0);       // 0..20 สูง=อิ่ม
  const dirtiness = Number(petDoc.dirtiness ?? 0);     // 0..20 สูง=สกปรก
  const fatigue = Number(petDoc.fatigue ?? 0);         // 0..20 สูง=ง่วง/ล้า

  // ลำดับการตัดสินใจ (สามารถปรับ fine-tune ได้ภายหลัง)
  if (fatigue >= 14) return 'sleep';
  if (dirtiness >= 16) return 'smelly';
  if (dirtiness >= 10) return 'unclean';
  if (fullness <= 6) return 'hungry';
  if (affection <= 4) return 'angry';

  if (affection >= 14 && fullness >= 10 && dirtiness <= 6) return 'happy';
  if (affection >= 8 && fatigue <= 6) return 'playing';

  return DEFAULT_EMOTION;
}

module.exports = { getEmotionKey }; 