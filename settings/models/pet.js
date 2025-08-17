const { Schema, model } = require('mongoose');

const pet = Schema({
    guild: String,
    user: String,
    name: String,
    type: String,
    id: String,
    price: Number,
    exp: {
        type: Number,
        default: 0
    },
    level: {
        type: Number,
        default: 1
    },
    nextexp: Number,
    // ค่ารุ่นเก่า (คงไว้เพื่อ backward compatibility)
    health: { type: Number, default: 20 },
    hungry: { type: Number, default: 20 },
    sleep: { type: Number, default: 20 },
    cleanliness: { type: Number, default: 20 },
    // ค่ารุ่นใหม่
    affection: { type: Number, default: 20 },      // 0..20 (สูง = เอ็นดูมาก)
    fullness: { type: Number, default: 20 },       // 0..20 (ต่ำ = หิว)
    dirtiness: { type: Number, default: 0 },       // 0..20 (สูง = สกปรก)
    fatigue: { type: Number, default: 0 },          // 0..20 (สูง = ง่วง/ล้า)
    // media
    spriteGifUrl: { type: String, default: '' }
});

// ดัชนีเพื่อให้ค้นหา pet ต่อผู้ใช้ในกิลด์ได้เร็วขึ้น และป้องกันสร้างซ้ำ
pet.index({ guild: 1, user: 1 }, { unique: true });

module.exports = model('pets', pet);

