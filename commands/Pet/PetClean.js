const { EmbedBuilder, AttachmentBuilder } = require("discord.js");
const GPet = require("../../settings/models/pet.js");
const { getEmotionKey } = require("../../structures/services/petEmotion");
const { getPoseKey } = require("../../structures/services/petPose");
const { getRenderQueue } = require("../../structures/services/renderQueueSingleton");
const { fetchBuffer } = require("../../structures/services/discordUpload");
const { withUserLock } = require("../../structures/services/userLock");

// CDN helpers (เลียนแบบจากคำสั่งแสดงการ์ด)
const PET_ASSET_BASE_URL = (process.env.PET_ASSET_BASE_URL || 'https://cdn.kitsxkorn.xyz').replace(/\/$/, '');
const PET_ASSET_PATH_PREFIX = (process.env.PET_ASSET_PATH_PREFIX || '').replace(/^\/+|\/+$/g, '');
function buildCdnUrl(...segs) {
  const parts = [PET_ASSET_BASE_URL];
  if (PET_ASSET_PATH_PREFIX) parts.push(PET_ASSET_PATH_PREFIX);
  for (const s of segs) {
    const v = String(s || '').trim().replace(/^\/+|\/+$/g, '');
    if (v) parts.push(v);
  }
  return parts.join('/');
}
function cdnPetStaticUrl(state, type) { return buildCdnUrl('pet', state, `${type}.png`); }

async function makePetThumbAttachment(petDoc, state, poseKey) {
  try {
    // ใช้ GIF จากฐานข้อมูลก่อน ถ้ามี ให้โหลดเป็น Attachment เลย
    const dbGif = String(petDoc?.spriteGifUrl || '').trim();
    if (dbGif) {
      try {
        const buf = await fetchBuffer(dbGif);
        if (Buffer.isBuffer(buf)) return new AttachmentBuilder(buf, { name: 'pet_thumb.gif' });
      } catch (_) { /* ถ้าโหลดไม่ได้ ค่อยเรนเดอร์ใหม่ */ }
    }

    const queue = getRenderQueue();
    const size = { width: 96, height: 96 };
    const staticUrl = cdnPetStaticUrl(state, petDoc.type);
    const bounce = [0, -2, 0, 2, 0, 0];
    const frames = bounce.map(dy => ({ url: staticUrl, draw: { x: 20, y: 15 + dy, w: 56, h: 60 } }));
    const payload = {
      guild: 'g', user: 'u', size, format: 'gif',
      gifOptions: { delayMs: parseInt(process.env.PET_GIF_DELAY_MS || '210'), repeat: 0, quality: parseInt(process.env.PET_GIF_QUALITY || '10'), transparent: true },
      layers: [{ type: 'pet_gif_frames', frames }]
    };
    const { jobId } = await queue.enqueue(payload);
    const result = await queue.waitForResult(jobId);
    const buf = await fetchBuffer(result.url);
    return new AttachmentBuilder(buf, { name: 'pet_thumb.gif' });
  } catch (_) {
    return null;
  }
}

module.exports = {
  name: ["pet", "clean"],
  description: "Clean your pet.",
  category: "Pet",
  run: async (client, interaction) => {
    await interaction.deferReply({ ephemeral: false });

    await withUserLock(interaction.guild.id, interaction.user.id, async () => {
      const pet = await GPet.findOne({ guild: interaction.guild.id, user: interaction.user.id }).lean();
      if (!pet) return interaction.editReply("คุณยังไม่มีสัตว์เลี้ยง");

      const clamp = (n, lo = 0, hi = 20) => Math.max(lo, Math.min(hi, Number(n || 0)));
      const fmtDelta = (label, before, after, max = 20) => {
        const d = Number(after) - Number(before);
        if (d === 0) return null;
        const sign = d >= 0 ? `+${d}` : `${d}`;
        return `${label}: ${after} / ${max} (\`${sign}\`)`;
      };

      const before = {
        affection: Number(pet.affection ?? 0),
        fullness: Number(pet.fullness ?? pet.hungry ?? 0),
        fatigue: Number(pet.fatigue ?? 0),
        dirtiness: Number(pet.dirtiness ?? (20 - Number(pet.cleanliness ?? 20)))
      };

      if (before.dirtiness <= 0) {
        return interaction.editReply("สัตว์เลี้ยงสะอาดอยู่แล้ว (Dirtiness = 0)");
      }

      // คำนวณค่าใหม่
      const next = {
        dirtiness: clamp(before.dirtiness - 6),
        fatigue: clamp(before.fatigue - 1),
        affection: clamp(before.affection + 1),
        exp: Number(pet.exp || 0) + 2
      };

      // อัปเดตแบบ atomic
      const updated = await GPet.findOneAndUpdate(
        { guild: interaction.guild.id, user: interaction.user.id },
        {
          $set: {
            dirtiness: next.dirtiness,
            fatigue: next.fatigue,
            affection: next.affection,
            health: clamp(next.affection),
            cleanliness: clamp(20 - next.dirtiness),
            sleep: clamp(20 - next.fatigue)
          },
          $inc: { exp: 2 }
        },
        { new: true }
      ).lean();

      // level up check
      let leveledUp = false;
      let exp = Number(updated.exp || 0);
      let level = Number(updated.level || 1);
      let nextexp = Number(updated.nextexp || Math.floor(level * level * 1.5));
      if (exp >= nextexp) {
        const diff = exp - nextexp;
        level += 1;
        nextexp = Math.floor(level * level * 1.5);
        await GPet.updateOne(
          { guild: interaction.guild.id, user: interaction.user.id },
          { $set: { level, nextexp, exp: diff } }
        );
        exp = diff;
        leveledUp = true;
      }

      const state = getEmotionKey(updated);
      const poseKey = getPoseKey(updated);
      const thumbAtt = await makePetThumbAttachment(updated, state, poseKey);

      const lines = ["คุณลูบและดูแลอย่างอ่อนโยน มันส่งเสียงอย่างมีความสุข!", "", "อัปเดตค่าสถานะ"];
      const parts = [
        fmtDelta("ความสะอาด (Dirtiness)", before.dirtiness, updated.dirtiness),
        fmtDelta("ความล้า (Fatigue)", before.fatigue, updated.fatigue),
        fmtDelta("เอ็นดู (Affection)", before.affection, updated.affection)
      ].filter(Boolean);
      lines.push(...parts);
      lines.push(`EXP: ${exp} / ${nextexp} (\`+2\`)`);
      if (leveledUp) lines.push(`เลเวลอัป! → เลเวล ${level}`);

      const embed = new EmbedBuilder().setColor(client.color).setTitle("ทำความสะอาดสัตว์เลี้ยง").setDescription(lines.join("\n"));
      const files = [];
      if (thumbAtt) { files.push(thumbAtt); embed.setThumbnail('attachment://pet_thumb.gif'); }

      await interaction.editReply({ embeds: [embed], files });
    });
  }
}; 