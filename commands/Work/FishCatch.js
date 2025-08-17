const { ApplicationCommandType, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ComponentType, AttachmentBuilder } = require("discord.js");
const GProfile = require("../../settings/models/profile.js");
const GFish = require("../../settings/models/fishing.js");
const Shop = require("../../structures/shop/fishing.js");
const Canvas = require("@napi-rs/canvas");
const COOLDOWN_MS = 30 * 1000; // 30s ต่อครั้ง
const BUCKET_MAX = 10; // ความจุสูงสุดของ Bucket (deprecated - ใช้ bucketCapacity แทน)
const { buildBar10ByEmojiSet, buildEmojiProgressBar } = require("../../utils/emojiBar.js");
const MONEY = "<a:706219192923455549:1405961034404987023>";

// โอกาสเกิด Variant (เช่น hq) เพื่อไม่ให้สุ่มทุกครั้ง (ค่าเริ่มต้น 15%)
const VARIANT_CHANCE = 0.01;

// เก็บคอลเลกเตอร์ของมินิเกมต่อข้อความ เพื่อหยุดเมื่อเริ่มเกมใหม่
const activeGameCollectors = new Map(); // messageId -> { gameCollector, nonOwnerGameCollector }

// ป้องกันสแปม: บันทึกเวลาการใช้คำสั่งล่าสุดต่อผู้ใช้ และสถานะล็อกระหว่างเล่นมินิเกม
const userCommandThrottleTs = new Map(); // userId -> timestamp
const SPAM_WINDOW_MS = 3000; // 3s กันสแปมกดคำสั่งซ้ำๆ (ยาวขึ้น)
const activeUserGameLocks = new Map(); // userId -> true เมื่ออยู่ระหว่างมินิเกม

// per-guild rate limit แบบง่าย (sliding window)
const guildRateTs = new Map(); // guildId -> number[] timestamps
const GUILD_WINDOW_MS = 10000; // 10s ต่อหน้าต่าง
const GUILD_MAX_CALLS = 20; // อนุญาตไม่เกิน 20 ครั้งต่อหน้าต่างต่อ guild

// ตัดสิทธิ์ชั่วคราวถ้าสแปมมากเกินไป
const userAbuse = new Map(); // userId -> { hits: number[], bannedUntil: number }
const ABUSE_WINDOW_MS = 20000; // 20s เก็บสถิติ
const ABUSE_MAX_HITS = 10; // เกินนี้ในหน้าต่าง จะโดนแบนชั่วคราว
const ABUSE_BAN_MS = 60000; // แบน 60s

function isUserBanned(userId) {
  const st = userAbuse.get(userId);
  if (!st) return { banned: false };
  const now = Date.now();
  if (st.bannedUntil && now < st.bannedUntil) {
    return { banned: true, remainMs: st.bannedUntil - now };
  }
  return { banned: false };
}

function recordUserHit(userId) {
  const now = Date.now();
  const st = userAbuse.get(userId) || { hits: [], bannedUntil: 0 };
  // ล้าง hits เก่าที่พ้นหน้าต่าง
  st.hits = (st.hits || []).filter(t => now - t <= ABUSE_WINDOW_MS);
  st.hits.push(now);
  // ตรวจแบน
  if (st.hits.length > ABUSE_MAX_HITS) {
    st.bannedUntil = now + ABUSE_BAN_MS;
    st.hits = []; // reset นับใหม่หลังแบน
  }
  userAbuse.set(userId, st);
}

function checkAndRecordGuildRate(guildId) {
  const now = Date.now();
  const arr = guildRateTs.get(guildId) || [];
  const fresh = arr.filter(t => now - t <= GUILD_WINDOW_MS);
  if (fresh.length >= GUILD_MAX_CALLS) {
    guildRateTs.set(guildId, fresh);
    return { ok: false, remainMs: GUILD_WINDOW_MS - (now - fresh[0]) };
  }
  fresh.push(now);
  guildRateTs.set(guildId, fresh);
  return { ok: true };
}

// ฟังก์ชันสำหรับดึงความจุ bucket
function getBucketCapacity(doc) {
  return doc?.bucketCapacity || 10; // ค่าเริ่มต้น 10 ถ้าไม่มีการตั้งค่า
}

const POND_TILE_URL = "https://cdn.kitsxkorn.xyz/pond.png";
const POND_FISH_URL = "https://cdn.kitsxkorn.xyz/pondfish.png";
const POND_BOMB_URL = "https://cdn.kitsxkorn.xyz/pondbomb.png";
const HAND_CURSOR_URL = "https://cdn.kitsxkorn.xyz/hand.png";

// จำกัดจำนวนเกมที่เรนเดอร์กระดานแบบรูปภาพพร้อมกัน ถ้าเกินให้ fallback เป็นกริดตัวอักษร
const MAX_IMAGE_BOARD_GAMES = 20;
// ปิดการใช้ภาพในมินิเกม (ใช้กริดตัวอักษรเท่านั้น) ตามทางเลือกที่ 2
const IMAGE_BOARD_ENABLED = true;

// Custom emoji สำหรับปุ่มทิศทาง
const EMO_LEFT = '1404553344013303928';
const EMO_UP = '1404553351818907721';
const EMO_DOWN = '1404553365924347944';
const EMO_RIGHT = '1404553359188426822';

// แถบ Bucket แบบ 10 ขั้นด้วยอีโมจิที่ผู้ใช้ให้มา
const BucketBar10 = {
  left: {
    off:  "<:1067894172817821788:1404547420653748404>",
    p1:   "<:1068212769968631898:1404547466916921364>",
    full: "<:1068212774376849448:1404547496457404466>",
  },
  mid1: {
    off:  "<:1067894185597882419:1404547435824545982>",
    p1:   "<:1068212777623228516:1404547458692026480>",
    full: "<:1068212782639628308:1404547494192349454>",
  },
  mid2: {
    off:  "<:1067894185597882419:1404547435824545982>",
    p1:   "<:1068212777623228516:1404547458692026480>",
    full: "<:1068212782639628308:1404547494192349454>",
  },
  mid3: {
    off:  "<:1067894185597882419:1404547435824545982>",
    p1:   "<:1068212779267395715:1404547450903068732>",
    full: "<:1068212782639628308:1404547494192349454>",
  },
  right: {
    off:  "<:1067894195504820294:1404547428098506782>",
    p1:   "<:1068212785462399016:1404547442921443349>",
    full: "<:1068212789023363163:1404547480401612942>",
  },
};

module.exports = {
  name: ["fish", "catch"],
  description: "เริ่มตกปลา เลือกอุปกรณ์ สถานที่ และเล่นมินิเกม",
  type: ApplicationCommandType.ChatInput,
  options: [],
  run: async (client, interaction) => {
    // ตรวจการแบนชั่วคราวต่อผู้ใช้
    const ban = isUserBanned(interaction.user.id);
    if (ban.banned) {
      const remain = Math.max(1, Math.ceil((ban.remainMs || 0) / 1000));
      return await interaction.reply({ content: `คุณถูกจำกัดการใช้งานชั่วคราว ลองใหม่ใน ~${remain}s`, ephemeral: true });
    }

    // per-guild rate limit
    const gRate = checkAndRecordGuildRate(interaction.guild.id);
    if (!gRate.ok) {
      const remain = Math.max(1, Math.ceil((gRate.remainMs || 0) / 1000));
      return await interaction.reply({ content: `มีการใช้งานหนาแน่นในเซิร์ฟเวอร์นี้ โปรดลองใหม่ใน ~${remain}s`, ephemeral: true });
    }

    // บันทึกความพยายาม (เพื่อระบบแบน)
    recordUserHit(interaction.user.id);

    // กันสแปมคำสั่ง: ถ้าเพิ่งกดในช่วงสั้นๆ ให้ตอบแบบ ephemeral แล้วหยุด
    try {
      const last = userCommandThrottleTs.get(interaction.user.id) || 0;
      const now = Date.now();
      if (now - last < SPAM_WINDOW_MS) {
        return await interaction.reply({ content: `ช้าหน่อยนะ ใช้คำสั่งได้ใหม่ใน ${(SPAM_WINDOW_MS - (now - last))}ms`, ephemeral: true });
      }
      userCommandThrottleTs.set(interaction.user.id, now);
    } catch {}

    await interaction.deferReply();

    // ensure docs
    const [profile, fishDoc] = await Promise.all([
      GProfile.findOne({ guild: interaction.guild.id, user: interaction.user.id }),
      ensureFishingDoc(interaction.guild.id, interaction.user.id)
    ]);

    // main UI (หน้าแรก แค่ 3 ปุ่ม)
    const view = await renderMainEmbed(client, interaction, fishDoc);
    const msg = await interaction.editReply(view);

    const filter = (i) => i.user.id === interaction.user.id;
    const collector = msg.createMessageComponentCollector({ filter, time: 10 * 60 * 1000 });
    // บล็อคการกดจากคนอื่น: defer เฉยๆ ไม่ทำอะไร
    const nonOwnerCollector = msg.createMessageComponentCollector({ filter: (x) => x.user.id !== interaction.user.id, time: 10 * 60 * 1000 });
    nonOwnerCollector.on("collect", async (x) => {
      await safeDeferUpdate(x);
    });

    collector.on("collect", async (i) => {
      try {
        // เปิดหน้าลือกอุปกรณ์
        if (i.customId === "equipment_open") {
          await safeDeferUpdate(i);
          const doc = await GFish.findOne({ guild: interaction.guild.id, user: interaction.user.id });
          return i.message.edit(await renderEquipmentView(client, interaction, doc));
        }
        // กลับจากหน้าอุปกรณ์
        if (i.customId === "equipment_back") {
          await safeDeferUpdate(i);
          const doc = await GFish.findOne({ guild: interaction.guild.id, user: interaction.user.id });
          return i.message.edit(await renderMainEmbed(client, interaction, doc));
        }
        // เลือกอุปกรณ์/เหยื่อจากเมนูในหน้าอุปกรณ์
        if (i.customId === "fish_select_rods" || i.customId === "fish_select_baits") {
          await safeDeferUpdate(i);
          const val = i.values?.[0];
          if (!val) return;
          const [group, id] = val.split(":");
          const doc = await GFish.findOne({ guild: interaction.guild.id, user: interaction.user.id });
          if (!doc) return;
          if (group === "rod") {
            if (id === 'hand') {
              doc.selectedRodId = 'hand';
              await doc.save();
            } else {
              const has = doc.rods.find(r => r.id === id);
              if (!has) return safeEphemeral(i, { content: "คุณยังไม่มีเบ็ดนี้" });
              doc.selectedRodId = id;
              await doc.save();
            }
            try {
              const refreshedNow = await GFish.findOne({ guild: interaction.guild.id, user: interaction.user.id });
              const shopRod = Shop.rods.find(r => r.id === refreshedNow.selectedRodId);
              const summary = formatEffectsForDisplay(refreshedNow);
              const e = new EmbedBuilder().setColor(client.color).setTitle('อุปกรณ์ที่เลือก').setDescription(`${shopRod?.emoji || '🎣'} ${shopRod?.name || '-' }\n\n${summary}`);
              await safeEphemeral(i, { embeds: [e] });
            } catch {}
          }
          if (group === "bait") {
            const has = doc.baits.find(b => b.id === id && b.quantity > 0);
            if (!has) return safeEphemeral(i, { content: "คุณไม่มีเหยื่อชนิดนี้เพียงพอ" });
            // ห้ามเลือกเหยื่อถ้าใช้งานมือ
            if (doc.selectedRodId === 'hand') {
              return safeEphemeral(i, { content: "กำลังใช้งานมือ ไม่สามารถเลือกเหยื่อได้" });
            }
            doc.selectedBaitId = id;
            await doc.save();
            try {
              const refreshedNow = await GFish.findOne({ guild: interaction.guild.id, user: interaction.user.id });
              const shopBait = Shop.baits.find(b => b.id === refreshedNow.selectedBaitId);
              const summaryBait = formatBaitEffectsForDisplay(refreshedNow) || 'ไม่มีเอฟเฟกต์เหยื่อ';
              const e2 = new EmbedBuilder().setColor(client.color).setTitle('เหยื่อที่เลือก').setDescription(`${shopBait?.emoji || '🪱'} ${shopBait?.name || '-' }\n\n${summaryBait}`);
              await safeEphemeral(i, { embeds: [e2] });
            } catch {}
          }
          const refreshed = await GFish.findOne({ guild: interaction.guild.id, user: interaction.user.id });
          return i.message.edit(await renderEquipmentView(client, interaction, refreshed));
        }

        // เปิดหน้าเลือกสถานที่
        if (i.customId === "location_open" || i.customId === "fish_choose_place") {
          await safeDeferUpdate(i);
          const doc = await GFish.findOne({ guild: interaction.guild.id, user: interaction.user.id });
          return i.message.edit(await renderLocationView(client, interaction, doc));
        }
        // กลับจากหน้าสถานที่
        if (i.customId === "location_back") {
          await safeDeferUpdate(i);
          const doc = await GFish.findOne({ guild: interaction.guild.id, user: interaction.user.id });
          return i.message.edit(await renderMainEmbed(client, interaction, doc));
        }

        // เปลี่ยนสถานที่จริงจากเมนูในหน้า Location
        if (i.customId === "fish_place_menu") {
          await safeDeferUpdate(i);
          const placeId = i.values?.[0];
          const loc = Shop.locations.find(l => l.id === placeId);
          if (!loc) return;
          const now = new Date();
          const end = new Date(now.getTime() + loc.travelSeconds * 1000);
          await GFish.updateOne(
            { guild: interaction.guild.id, user: interaction.user.id },
            { $set: { locationId: placeId, travelEndAt: end } }
          );
          const doc = await GFish.findOne({ guild: interaction.guild.id, user: interaction.user.id });
          return i.message.edit(await renderLocationView(client, interaction, doc));
        }

        // ปุ่มควบคุมการเดินทางในหน้า Location
        if (i.customId === "fish_refresh") {
          await safeDeferUpdate(i);
          const doc = await GFish.findOne({ guild: interaction.guild.id, user: interaction.user.id });
          return i.message.edit(await renderLocationView(client, interaction, doc));
        }
        if (i.customId === "fish_cancel_travel") {
          await safeDeferUpdate(i);
          await GFish.updateOne({ guild: interaction.guild.id, user: interaction.user.id }, { $set: { travelEndAt: null } });
          const doc = await GFish.findOne({ guild: interaction.guild.id, user: interaction.user.id });
          return i.message.edit(await renderLocationView(client, interaction, doc));
        }
        if (i.customId === "fish_skip_travel") {
          await safeDeferUpdate(i);
          const price = 100; // ปรับได้
          const prof = await GProfile.findOne({ guild: interaction.guild.id, user: interaction.user.id });
          if ((prof?.money || 0) < price) return safeEphemeral(i, { content: `ต้องใช้เงิน ${price} เพื่อข้าม` });
          prof.money -= price; await prof.save();
          await GFish.updateOne({ guild: interaction.guild.id, user: interaction.user.id }, { $set: { travelEndAt: new Date() } });
          const doc = await GFish.findOne({ guild: interaction.guild.id, user: interaction.user.id });
          return i.message.edit(await renderLocationView(client, interaction, doc));
        }

        // เริ่มมินิเกมจากหน้าแรก
        if (i.customId === "fish_start_minigame") {
          await safeDeferUpdate(i);
          // กันสแปมเริ่มเกมหลายรอบพร้อมกันต่อผู้ใช้
          if (activeUserGameLocks.get(interaction.user.id)) {
            return safeEphemeral(i, { content: "คุณกำลังเล่นมินิเกมอยู่แล้ว รอให้รอบนี้จบก่อนนะ" });
          }
          const doc = await GFish.findOne({ guild: interaction.guild.id, user: interaction.user.id });
          const cd = checkCooldown(doc);
          if (!cd.ok) {
            const last = doc.lastCastAt ? new Date(doc.lastCastAt).getTime() : Date.now();
            const nextMs = last + getCooldownMs(doc);
            const nextSec = Math.floor(nextMs / 1000);
            return safeEphemeral(i, { content: `คุณสามารถตกปลาได้อีกครั้งใน <t:${nextSec}:R>` });
          }
          const ready = isReadyToFish(doc);
          if (!ready.ok) return safeEphemeral(i, { content: ready.reason });

          // หยุดคอลเลกเตอร์เกมเก่าของข้อความนี้ถ้ามี
          try {
            const prev = activeGameCollectors.get(i.message.id);
            if (prev) {
              try { prev.gameCollector?.stop('replaced'); } catch {}
              try { prev.nonOwnerGameCollector?.stop('replaced'); } catch {}
              activeGameCollectors.delete(i.message.id);
            }
          } catch {}

          // แสดง embed กำลังตกปลาก่อน
          const preparingView = renderPreparingFishingEmbed(client, doc, interaction);
          await i.message.edit(preparingView);

          // รอ 2.5 วินาที พร้อมอัปเดตข้อความ
          await new Promise(resolve => {
            let step = 0;
            const messages = [
              "🎣 กำลังเตรียมอุปกรณ์...",
              "🌊 กำลังหาจุดที่เหมาะสม...",
              "⏳ เริ่มตกปลาในอีกสักครู่..."
            ];
            
            const interval = setInterval(() => {
              step++;
              if (step >= 3) {
                clearInterval(interval);
                resolve();
                return;
              }
              
              // อัปเดตข้อความทุก 800ms
              const updatedView = renderPreparingFishingEmbed(client, doc, interaction, step);
              i.message.edit(updatedView).catch(() => {});
            }, 800);
          });

          const state = initMiniGameState();
          // รีเฟรช doc ก่อนเรนเดอร์มินิเกม เพื่อให้ Bucket ตรงกับฐานข้อมูล
          const freshAtStart = await GFish.findOne({ guild: interaction.guild.id, user: interaction.user.id });
          const payload = await renderMiniGameEmbed(client, freshAtStart, state);
          const gameMsg = await i.message.edit(payload);
          const docSnapshotForMovement = freshAtStart; // ใช้ snapshot เดิมระหว่างขยับ เพื่อลด DB load

          const gameCollector = gameMsg.createMessageComponentCollector({ time: 10 * 60 * 1000, componentType: ComponentType.Button, filter: (x) => x.user.id === interaction.user.id });
          // บล็อคการกดจากคนอื่นในมินิเกมด้วย
          const nonOwnerGameCollector = gameMsg.createMessageComponentCollector({ time: 10 * 60 * 1000, filter: (x) => x.user.id !== interaction.user.id });
          nonOwnerGameCollector.on("collect", async (x) => { await safeDeferUpdate(x); });

          // จดทะเบียนคอลเลกเตอร์ปัจจุบัน
          activeGameCollectors.set(gameMsg.id, { gameCollector, nonOwnerGameCollector });

          let keepComponentsOnEnd = false; // ถ้าเป็นผลลัพธ์ (bomb/miss/success) จะคงปุ่มไว้

          gameCollector.on("collect", async (btn) => {
            await safeDeferUpdate(btn);
            if (btn.customId.startsWith("m_move:")) {
              const dir = btn.customId.split(":")[1];
              moveCursor(state, dir);
              // ใช้ snapshot + กันผล out-of-order
              state.renderSeq = (state.renderSeq || 0) + 1;
              const seq = state.renderSeq;

              // ถ้าเลื่อนมาโดนระเบิด ให้ทำงานทันที
              if (state.cursor === state.bombPos) {
                try {
                  const latest = await GFish.findOne({ guild: interaction.guild.id, user: interaction.user.id });
                  // ตั้งคูลดาวน์เหมือนการกดตกปลา
                  latest.lastCastAt = new Date();
                  await latest.save();
                  await applyBombDamage(latest);
                  const after = await GFish.findOne({ guild: interaction.guild.id, user: interaction.user.id });
                  const failView = renderAfterFailEmbed(client, after);
                  if (seq === state.renderSeq) {
                    await btn.message.edit(failView);
                  }
                  // จบเกมรอบนี้
                  keepComponentsOnEnd = true;
                  try { gameCollector.stop('bomb'); } catch {}
                  try { nonOwnerGameCollector.stop('bomb'); } catch {}
                  activeGameCollectors.delete(gameMsg.id);
                  return;
                } catch (e) {
                  console.error(e);
                }
              }

              const snapshot = { cursor: state.cursor, fishPos: state.fishPos, bombPos: state.bombPos, renderSeq: seq };
              // ใช้เอกสาร snapshot เดิมระหว่างขยับ เพื่อลดภาระฐานข้อมูล (Bucket/Eq ไม่เปลี่ยนตอนขยับ)
              const payload = await renderMiniGameEmbed(client, docSnapshotForMovement, snapshot);
              if (seq === state.renderSeq) {
                return btn.message.edit(payload);
              }
              return; // มีเรนเดอร์ใหม่กว่ามาแล้ว ข้าม
            }
            if (btn.customId === "m_fish") {
              // ยกเลิกเรนเดอร์ movement ที่กำลังค้างอยู่ทั้งหมด
              state.renderSeq = (state.renderSeq || 0) + 1;
              const seq = state.renderSeq;
              // check cooldown again at cast
              const latest = await GFish.findOne({ guild: interaction.guild.id, user: interaction.user.id });
              const cd2 = checkCooldown(latest);
              if (!cd2.ok) {
                const last = latest.lastCastAt ? new Date(latest.lastCastAt).getTime() : Date.now();
                const nextMs = last + getCooldownMs(latest);
                const nextSec = Math.floor(nextMs / 1000);
                return safeEphemeral(btn, { content: `ยังติดคูลดาวน์ พร้อมอีก <t:${nextSec}:R>` });
              }

              if (latest.selectedRodId !== 'hand') {
                await applyWear(latest, 1); // -1 ทุกครั้งที่พยายาม
              }

              const result = resolveFishing(latest, state);

              // update lastCastAt
              latest.lastCastAt = new Date();
              await latest.save();

              if (result.type === "bomb") {
                await applyBombDamage(latest);
                const after = await GFish.findOne({ guild: interaction.guild.id, user: interaction.user.id });
                if (seq === state.renderSeq) {
                  await btn.message.edit(renderAfterFailEmbed(client, after));
                }
                keepComponentsOnEnd = true;
                try { gameCollector.stop('bomb'); } catch {}
                try { nonOwnerGameCollector.stop('bomb'); } catch {}
                activeGameCollectors.delete(gameMsg.id);
                return;
              } else if (result.type === "miss") {
                if (seq === state.renderSeq) {
                  await btn.message.edit(renderAfterMissEmbed(client, latest));
                }
                keepComponentsOnEnd = true;
                try { gameCollector.stop('miss'); } catch {}
                try { nonOwnerGameCollector.stop('miss'); } catch {}
                activeGameCollectors.delete(gameMsg.id);
                return;
              } else {
                const newItem = buildFishFromLoot(latest, result.lootId);
                // พยายามเพิ่มลง Bucket ก่อน
                try {
                  await addToBucket(latest, newItem);
                } catch (e) {
                  const msg = String(e?.message || "");
                  if (msg.includes("Bucket เต็มแล้ว")) {
                    if (seq === state.renderSeq) {
                      await btn.message.edit(renderBucketFullEmbed(client, latest, newItem));
                    }
                    keepComponentsOnEnd = true;
                    try { gameCollector.stop('success'); } catch {}
                    try { nonOwnerGameCollector.stop('success'); } catch {}
                    activeGameCollectors.delete(gameMsg.id);
                    return;
                  }
                  // ความผิดพลาดอื่น ๆ (ไม่ใช่ Bucket เต็ม): แจ้งเตือนและไม่จบรอบ
                  await safeEphemeral(btn, { content: `เกิดข้อผิดพลาดในการเพิ่มลง Bucket โปรดลองอีกครั้ง` });
                  return;
                }

                // เพิ่มสำเร็จ: ค่อยลองหักเหยื่อ (ถ้าเลือกไว้) โดยไม่ให้ล้มเหลวทั้งรอบ
                try { await maybeConsumeBait(latest); } catch (_) {}
                const after = await GFish.findOne({ guild: interaction.guild.id, user: interaction.user.id });
                if (seq === state.renderSeq) {
                  await btn.message.edit(renderAfterSuccessEmbed(client, after, newItem));
                }
                keepComponentsOnEnd = true;
                try { gameCollector.stop('success'); } catch {}
                try { nonOwnerGameCollector.stop('success'); } catch {}
                activeGameCollectors.delete(gameMsg.id);
                return;
              }
            }
          });

          gameCollector.on("end", async (_collected, reason) => {
            try {
              if (!keepComponentsOnEnd) {
                // เคลียร์เฉพาะกรณีหมดเวลา/ยกเลิก ไม่ใช่ผลลัพธ์เกม
                await gameMsg.edit({ components: [] });
              }
            } catch {}
            activeGameCollectors.delete(gameMsg.id);
            // ปลดล็อกผู้ใช้เมื่อจบรอบ
            try { activeUserGameLocks.delete(interaction.user.id); } catch {}
          })
        }

        // ปุ่มรีสถานะคูลดาวน์
        if (i.customId === "fish_cd_refresh") {
          await safeDeferUpdate(i);
          const doc = await GFish.findOne({ guild: interaction.guild.id, user: interaction.user.id });
          return i.message.edit(await renderCooldownView(client, interaction, doc));
        }

        if (i.customId === "fish_sell_all") {
          await safeDeferUpdate(i);
          const doc = await GFish.findOne({ guild: interaction.guild.id, user: interaction.user.id });
          const sum = (doc?.bucket || []).reduce((a, b) => a + (b.price || 0), 0);
          if (sum <= 0) return safeEphemeral(i, { content: "ไม่มีปลาใน Bucket" });
          const view = renderConfirmSellAllEmbed(client, doc);
          const eph = await safeEphemeral(i, { ...view });
          const ephCollector = eph.createMessageComponentCollector({ time: 60 * 1000, componentType: ComponentType.Button, filter: (x) => x.user.id === interaction.user.id });
          ephCollector.on("collect", async (btn2) => {
            try {
              await safeDeferUpdate(btn2);
              if (btn2.customId === "confirm_sell_all") {
                const freshDoc = await GFish.findOne({ guild: interaction.guild.id, user: interaction.user.id });
                const total = (freshDoc?.bucket || []).reduce((a, b) => a + (b.price || 0), 0);
                if (total <= 0) {
                  try { await btn2.editReply({ content: "ไม่มีปลาใน Bucket", components: [] }); } catch {}
                  return;
                }
                const prof = await GProfile.findOne({ guild: interaction.guild.id, user: interaction.user.id });
                prof.money = (prof.money || 0) + total;
                await prof.save();
                freshDoc.bucket = [];
                await freshDoc.save();
                try {
                  const soldEmbed = new EmbedBuilder().setColor(client.color).setDescription(`ขายทั้งหมด ได้ ${total} ${MONEY}`);
                  await btn2.editReply({ embeds: [soldEmbed], components: [] });
                } catch {}
                try { setTimeout(() => { try { btn2.webhook.deleteMessage(eph.id).catch(() => {}); } catch {} }, 6000); } catch {}
                const refreshed = await GFish.findOne({ guild: interaction.guild.id, user: interaction.user.id });
                return i.message.edit(await renderMainEmbed(client, interaction, refreshed));
              }
              if (btn2.customId === "cancel_sell_all") {
                try { await btn2.editReply({ content: "ยกเลิกการขายทั้งหมดแล้ว", components: [] }); } catch {}
                try { setTimeout(() => { try { btn2.webhook.deleteMessage(eph.id).catch(() => {}); } catch {} }, 2000); } catch {}
                return;
              }
            } catch (e) {
              console.error(e);
            }
          });
          return;
        }

        if (i.customId === "fish_sell_last") {
          await safeDeferUpdate(i);
          const doc = await GFish.findOne({ guild: interaction.guild.id, user: interaction.user.id });
          if (!doc || !doc.bucket?.length) return safeEphemeral(i, { content: "ไม่มีปลาให้ขาย" });
          const view = renderConfirmSellLastEmbed(client, doc);
          const eph = await safeEphemeral(i, { ...view });
          const ephCollector = eph.createMessageComponentCollector({ time: 60 * 1000, componentType: ComponentType.Button, filter: (x) => x.user.id === interaction.user.id });
          ephCollector.on("collect", async (btn2) => {
            try {
              await safeDeferUpdate(btn2);
              if (btn2.customId === "confirm_sell_last") {
                const freshDoc = await GFish.findOne({ guild: interaction.guild.id, user: interaction.user.id });
                if (!freshDoc || !freshDoc.bucket?.length) {
                  try { await btn2.editReply({ content: "ไม่มีปลาให้ขาย", components: [] }); } catch {}
                  return;
                }
                const last = freshDoc.bucket[freshDoc.bucket.length - 1];
                const prof = await GProfile.findOne({ guild: interaction.guild.id, user: interaction.user.id });
                prof.money = (prof.money || 0) + (last.price || 0);
                await prof.save();
                freshDoc.bucket = freshDoc.bucket.slice(0, -1);
                await freshDoc.save();
                try {
                  const soldOneEmbed = new EmbedBuilder().setColor(client.color).setDescription(`ขาย ${last.name} ได้ ${last.price} ${MONEY}`);
                  await btn2.editReply({ embeds: [soldOneEmbed], components: [] });
                } catch {}
                try { setTimeout(() => { try { btn2.webhook.deleteMessage(eph.id).catch(() => {}); } catch {} }, 2000); } catch {}
                const refreshed = await GFish.findOne({ guild: interaction.guild.id, user: interaction.user.id });
                return i.message.edit(await renderMainEmbed(client, interaction, refreshed));
              }
              if (btn2.customId === "cancel_sell_last") {
                try { await btn2.editReply({ content: "ยกเลิกการขายชิ้นล่าสุดแล้ว", components: [] }); } catch {}
                try { setTimeout(() => { try { btn2.webhook.deleteMessage(eph.id).catch(() => {}); } catch {} }, 2000); } catch {}
                return;
              }
            } catch (e) {
              console.error(e);
            }
          });
          return;
        }

        if (i.customId.startsWith("fish_open_bucket")) {
          await safeDeferUpdate(i);
          let returnFrom = 'prepare';
          try {
            const parts = i.customId.split(":");
            if (parts[1]) {
              const kv = parts[1].split("=");
              if (kv[0] === 'from' && kv[1]) returnFrom = kv[1];
            }
          } catch {}
          await openBucketFullUI(client, interaction, i, returnFrom);
          return;
        }
        if (i.customId === "fish_back_prepare") {
          await safeDeferUpdate(i);
          const doc = await GFish.findOne({ guild: interaction.guild.id, user: interaction.user.id });
          return i.message.edit(await renderMainEmbed(client, interaction, doc));
        }
      } catch (e) {
        try { await safeEphemeral(i, { content: "เกิดข้อผิดพลาด" }); } catch {}
        console.error(e);
      }
    });

    collector.on("end", async () => {
      try { const m = await interaction.fetchReply(); await m.edit({ components: [] }); } catch {}
    });
  }
}

async function safeDeferUpdate(i) {
  try {
    if (!i.deferred && !i.replied) {
      await i.deferUpdate();
    }
  } catch (_) { /* ignore Unknown interaction */ }
}

async function safeEphemeral(i, payload) {
  try {
    if (!i.deferred && !i.replied) {
      return await i.reply({ ...payload, ephemeral: true });
    }
    return await i.followUp({ ...payload, ephemeral: true });
  } catch (e1) {
    try {
      return await i.followUp({ ...payload, ephemeral: true });
    } catch (e2) {
      try {
        return await i.reply({ ...payload, ephemeral: true });
      } catch (_) {}
    }
  }
}

async function ensureFishingDoc(guild, user) {
  let doc = await GFish.findOne({ guild, user });
  if (!doc) {
    doc = await GFish.create({ 
      guild, 
      user, 
      rods: [], 
      baits: [], 
      bucket: [], 
      selectedRodId: 'hand', 
      locationId: 'camp_guillermo',
      bucketCapacity: 10,
      selectedBucketId: 'wooden_bucket'
    });
  }
  // ถ้ายังไม่เลือกอุปกรณ์ ให้ตั้งค่าเป็นมือ และสถานที่เริ่มต้น
  let changed = false;
  if (!doc.selectedRodId) { doc.selectedRodId = 'hand'; changed = true; }
  // migrate ค่าเดิม 'pond' ไปเป็น 'camp_guillermo'
  if (!doc.locationId || doc.locationId === 'pond') { doc.locationId = 'camp_guillermo'; changed = true; }
  // เพิ่ม bucketCapacity เริ่มต้นสำหรับผู้ใช้เก่า
  if (!doc.bucketCapacity) { doc.bucketCapacity = 10; changed = true; }
  // ตั้งค่า bucket เริ่มต้นเป็น wooden_bucket ถ้าไม่มี หรือ id ไม่ถูกต้อง
  const validBucketIds = (Shop.buckets || []).map(b => b.id);
  if (!doc.selectedBucketId || !validBucketIds.includes(doc.selectedBucketId)) { doc.selectedBucketId = 'wooden_bucket'; changed = true; }
  if (changed) await doc.save();
  return doc;
}

function isReadyToFish(doc) {
  if (!doc.locationId) return { ok: false, reason: "ยังไม่ได้เลือกสถานที่" };
  if (doc.travelEndAt && new Date(doc.travelEndAt) > new Date()) return { ok: false, reason: "กำลังเดินทาง ยังตกไม่ได้" };
  if (doc.selectedRodId === 'hand') return { ok: true }; // ใช้มือได้เสมอ
  const rod = doc.rods.find(r => r.id === doc.selectedRodId);
  if (!rod) return { ok: false, reason: "ยังไม่ได้เลือกเบ็ด" };
  if (rod.durability <= 0) return { ok: false, reason: "เบ็ดพัง ต้องซื้อใหม่" };
  return { ok: true };
}

async function renderMainEmbed(client, interaction, doc, notice) {
  const isHand = doc.selectedRodId === 'hand';
  const rod = doc.rods.find(r => r.id === doc.selectedRodId);
  const handInfo = Shop.rods.find(r => r.id === 'hand');
  const currentLocation = Shop.locations.find(l => l.id === (doc.locationId || 'camp_guillermo'));
  const bucketCount = (doc.bucket || []).length;
  const bucketMax = getBucketCapacity(doc);

  const bucketBar = (bucketMax === 10)
    ? buildBar10ByEmojiSet(bucketCount, BucketBar10)
    : buildEmojiProgressBar(bucketCount, bucketMax);

  // ดึงข้อมูล rod จาก Shop สำหรับ emoji
  let equipmentDisplay;
  if (isHand && handInfo) {
    equipmentDisplay = `${handInfo.emoji} ${handInfo.name}`;
  } else if (rod) {
    const shopRod = Shop.rods.find(r => r.id === rod.id);
    const emoji = shopRod?.emoji || '🎣';
    equipmentDisplay = `${emoji} ${rod.name} (${rod.durability}/${rod.maxDurability})`;
  } else {
    equipmentDisplay = 'มือ';
  }

  const locEmoji = currentLocation?.emoji ? `${currentLocation.emoji} ` : '';
  const currentBucket = Shop.buckets.find(b => b.id === (doc.selectedBucketId || 'wooden_bucket'));
  const bucketEmoji = currentBucket?.emoji || '🪣';

  // ตัดสินใจซ่อนปุ่มเริ่มตกปลาเมื่อยังไม่พร้อม/กำลังล็อก
  const cdState = checkCooldown(doc);
  const readyState = isReadyToFish(doc);
  const isLocked = !!activeUserGameLocks.get(doc.user);
  const canStartNow = cdState.ok && readyState.ok && !isLocked;

  const e = new EmbedBuilder()
    .setAuthor({ name: `เตรียมตกปลา • ${interaction.user.username}`, iconURL: interaction.user.displayAvatarURL() })
    .setThumbnail('https://cdn.kitsxkorn.xyz/fishing.png')
    .setColor(client.color)
    .setDescription([
      `> สวัสดีนักตกปลาทั้งหลาย! เช็คอุปกรณ์ให้พร้อม มุ่งหน้าไปยังจุดหมายของคุณ แล้วไปตกปลากันเถอะ`,
      notice ? `• ${notice}` : null,
      doc.travelEndAt && new Date(doc.travelEndAt) > new Date() ? `กำลังเดินทาง ถึงเวลา: <t:${Math.floor(new Date(doc.travelEndAt).getTime()/1000)}:R>` : null,
      !cdState.ok ? `คูลดาวน์: พร้อมใน <t:${Math.floor((new Date(doc.lastCastAt).getTime() + getCooldownMs(doc))/1000)}:R>` : null,
      isLocked ? `กำลังเล่นมินิเกมอยู่ รอให้รอบปัจจุบันจบก่อน` : null,
    ].filter(Boolean).join("\n"))
    .addFields(
      { name: "อุปกรณ์ปัจจุบัน", value: equipmentDisplay, inline: false },
      { name: "สถานที่ปัจจุบัน", value: currentLocation ? `${locEmoji}${currentLocation.name}` : 'หมู่บ้านบ่อน้ำ', inline: false },
      { name: "Bucket Space", value: `\`${bucketCount} / ${bucketMax}\` ${bucketBar}  ${bucketEmoji} Bucket Space`, inline: false },
    );
  
  const buttons = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("equipment_open").setLabel("อุปกรณ์...").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId("location_open").setLabel("สถานที่...").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId("fish_start_minigame").setLabel("เริ่มตกปลา").setEmoji("🎣").setStyle(ButtonStyle.Primary),
  );
  
  return { embeds: [e], components: [buttons], files: [] };
}

// ฟังก์ชันสำหรับ emoji ของ Select Menu (รองรับ custom และ unicode)
function toOptionEmoji(raw) {
  if (!raw) return undefined;
  const m = /^<a?:([^:]+):(\d+)>$/.exec(raw);
  if (m) {
    return { id: m[2], name: m[1], animated: raw.startsWith('<a:') };
  }
  return { name: raw };
}

async function renderEquipmentView(client, interaction, doc) {
  const isHand = doc.selectedRodId === 'hand';
  const rod = doc.rods.find(r => r.id === doc.selectedRodId);
  const handInfo = Shop.rods.find(r => r.id === 'hand');

  const { equipLine, bucketLine } = buildEquipAndBucketLines(doc);
  const effectsLine = formatEffectsForDisplay(doc);
  const baitEffectsLine = formatBaitEffectsForDisplay(doc);

  // สร้างข้อความแสดงอุปกรณ์ปัจจุบัน
  let currentEquipDisplay;
  if (isHand && handInfo) {
    currentEquipDisplay = `${handInfo.emoji} ${handInfo.name}`;
  } else if (rod) {
    const shopRod = Shop.rods.find(r => r.id === rod.id);
    const emoji = shopRod?.emoji || '🎣';
    currentEquipDisplay = `${emoji} ${rod.name} (${rod.durability}/${rod.maxDurability})`;
  } else {
    currentEquipDisplay = '-';
  }

  const e = new EmbedBuilder()
    .setColor(client.color)
    .setTitle("เลือกอุปกรณ์/เหยื่อ")
    .setDescription([
      `อุปกรณ์ปัจจุบัน: ${currentEquipDisplay}`,
      `เลือกจากเมนูด้านล่าง`,
      "",
      equipLine,
      bucketLine,
      "",
      effectsLine,
      baitEffectsLine ? `\n${baitEffectsLine}` : null,
    ].filter(Boolean).join("\n"));

  // เมนู Rods: แสดงทุกรายการจากร้าน พร้อมบอกจำนวนที่เป็นเจ้าของ
  const ownedRodCounts = (id) => (doc.rods || []).filter(r => r.id === id).length;
  const rodsMenu = new StringSelectMenuBuilder()
    .setCustomId("fish_select_rods")
    .setPlaceholder("เลือกอุปกรณ์ (Rod)")
    .addOptions([
      { label: `${handInfo ? handInfo.name : 'มือ'}`, value: `rod:hand`, description: `ใช้งานมือ (ไม่มีทนทาน/โบนัส)`, emoji: toOptionEmoji(handInfo?.emoji || '✋') },
      ...Shop.rods.filter(r => r.id !== 'hand').map(r => ({
        label: `${r.name}`,
        value: `rod:${r.id}`,
        description: ownedRodCounts(r.id) > 0 ? `เป็นเจ้าของ x${ownedRodCounts(r.id)}` : `ยังไม่ได้เป็นเจ้าของ`,
        emoji: toOptionEmoji(r.emoji || '🎣'),
      })),
    ].slice(0, 25));

  // เมนู Baits: แสดงทุกรายการจากร้าน พร้อมบอกจำนวน
  const baitQty = (id) => (doc.baits || []).find(b => b.id === id)?.quantity || 0;
  const baitsMenu = new StringSelectMenuBuilder()
    .setCustomId("fish_select_baits")
    .setPlaceholder("เลือกเหยื่อ (Bait)")
    .setDisabled(doc.selectedRodId === 'hand')
    .addOptions([
      ...Shop.baits.map(b => ({
        label: `${b.name}`,
        value: `bait:${b.id}`,
        description: baitQty(b.id) > 0 ? `เป็นเจ้าของ x${baitQty(b.id)}` : `ยังไม่ได้เป็นเจ้าของ`,
        emoji: toOptionEmoji(b.emoji || '🪱'),
      }))
    ].slice(0, 25));

  const row1 = new ActionRowBuilder().addComponents(rodsMenu);
  const rowBaits = new ActionRowBuilder().addComponents(baitsMenu);
  const rowBack = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("equipment_back").setLabel("ย้อนกลับ").setStyle(ButtonStyle.Secondary)
  );

  return { embeds: [e], components: [row1, rowBaits, rowBack], files: [] };
}

async function renderLocationView(client, interaction, doc) {
  const loc = Shop.locations.find(l => l.id === doc.locationId);
  const { equipLine, bucketLine } = buildEquipAndBucketLines(doc);
  const e = new EmbedBuilder()
    .setColor(client.color)
    .setTitle("เลือกสถานที่")
    .setDescription([
      `สถานที่ปัจจุบัน: ${loc ? loc.name : '-'}`,
      doc.travelEndAt && new Date(doc.travelEndAt) > new Date() ? `กำลังเดินทาง ถึงเวลา: <t:${Math.floor(new Date(doc.travelEndAt).getTime()/1000)}:R>` : `ยังไม่เดินทาง`,
      "",
      equipLine,
      bucketLine,
    ].join("\n"));
  if (loc?.thumbnail) { e.setThumbnail(loc.thumbnail); }

  const placeMenu = new StringSelectMenuBuilder()
    .setCustomId("fish_place_menu")
    .setPlaceholder("เลือกสถานที่")
    .addOptions(Shop.locations.map(l => ({ label: l.name, value: l.id, emoji: toOptionEmoji(l.emoji) })));

  const row1 = new ActionRowBuilder().addComponents(placeMenu);
  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("fish_refresh").setLabel("รีสถานะ").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId("fish_cancel_travel").setLabel("ยกเลิกเดินทาง").setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId("fish_skip_travel").setLabel("ข้าม (ใช้ตัง)").setStyle(ButtonStyle.Success),
  );
  const row3 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("location_back").setLabel("ย้อนกลับ").setStyle(ButtonStyle.Secondary)
  );
  return { embeds: [e], components: [row1, row2, row3], files: [] };
}

function initMiniGameState() {
  // 3x3 grid positions 0..8, start bottom-center (index 7)
  const cursor = 7;
  const pickPos = (exclude) => {
    const pool = Array.from({ length: 9 }, (_, i) => i).filter(i => !exclude.includes(i));
    return pool[Math.floor(Math.random() * pool.length)];
  };
  const fishPos = pickPos([cursor]);
  const bombPos = pickPos([cursor, fishPos]);
  return { cursor, fishPos, bombPos, renderSeq: 0 };
}

function moveCursor(state, dir) {
  const r = Math.floor(state.cursor / 3), c = state.cursor % 3;
  if (dir === "up" && r > 0) state.cursor -= 3;
  if (dir === "down" && r < 2) state.cursor += 3;
  if (dir === "left" && c > 0) state.cursor -= 1;
  if (dir === "right" && c < 2) state.cursor += 1;
}

function renderGrid(state) {
  const cells = Array.from({ length: 9 }, (_, idx) => idx === state.cursor ? "🔶" : "🔷");
  // ซ่อนปลา/ระเบิดจากผู้ใช้
  return `${cells.slice(0,3).join(" ")}\n${cells.slice(3,6).join(" ")}\n${cells.slice(6,9).join(" ")}`;
}

const imageCache = new Map(); // url -> Image
let cachedPondBase = null; // Canvas ของพื้นน้ำ 3x3 ต้นฉบับ (ไม่มีปลา/ระเบิด/เคอร์เซอร์)
async function getImage(url) {
  if (imageCache.has(url)) return imageCache.get(url);
  try {
    const img = await Canvas.loadImage(url);
    imageCache.set(url, img);
    return img;
  } catch (e) {
    console.warn(`[fishing] load image failed ${url}: ${e?.message || e}`);
    imageCache.set(url, null);
    return null;
  }
}

async function buildBoardImage(state, opts = { isHand: false }) {
  const TILE = 128; // ขนาดช่อง
  const COLS = 3, ROWS = 3;
  const W = TILE * COLS, H = TILE * ROWS;
  const canvas = Canvas.createCanvas(W, H);
  const ctx = canvas.getContext("2d");

  const tile = await getImage(POND_TILE_URL);
  const fishImg = await getImage(POND_FISH_URL);
  const bombImg = await getImage(POND_BOMB_URL);
  const handImg = await getImage(HAND_CURSOR_URL);

  // วาดพื้นบ่อ: ใช้ base cache ถ้ามี เพื่อลดการวาดซ้ำทุกช่อง
  if (cachedPondBase) {
    ctx.drawImage(cachedPondBase, 0, 0, W, H);
  } else {
    const base = Canvas.createCanvas(W, H);
    const bctx = base.getContext("2d");
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const x = c * TILE, y = r * TILE;
        if (tile) {
          bctx.drawImage(tile, x, y, TILE, TILE);
        } else {
          const grd = bctx.createLinearGradient(x, y, x, y + TILE);
          grd.addColorStop(0, "#3baaf5");
          grd.addColorStop(1, "#1862a6");
          bctx.fillStyle = grd;
          bctx.fillRect(x, y, TILE, TILE);
          bctx.strokeStyle = "#0e3e69";
          bctx.strokeRect(x + 0.5, y + 0.5, TILE - 1, TILE - 1);
        }
      }
    }
    cachedPondBase = base;
    ctx.drawImage(cachedPondBase, 0, 0, W, H);
  }

  // วางปลา/ระเบิด
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const x = c * TILE, y = r * TILE;
      const idx = r * 3 + c;
      if (idx === state.fishPos) {
        if (fishImg) ctx.drawImage(fishImg, x, y, TILE, TILE);
        else {
          ctx.font = `${Math.floor(TILE * 0.6)}px sans-serif`;
          ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillStyle = "#ffffff";
          ctx.fillText("🐟", x + TILE/2, y + TILE/2);
        }
      }
      if (idx === state.bombPos) {
        if (bombImg) ctx.drawImage(bombImg, x, y, TILE, TILE);
        else {
          ctx.font = `${Math.floor(TILE * 0.6)}px sans-serif`;
          ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillStyle = "#ffffff";
          ctx.fillText("💣", x + TILE/2, y + TILE/2);
        }
      }
    }
  }
  // ไฮไลต์ตำแหน่ง cursor
  const cx = (state.cursor % 3) * TILE;
  const cy = Math.floor(state.cursor / 3) * TILE;
  if (opts.isHand) {
    // วาดรูปมือเป็นตัวชี้ตรงกลางช่อง
    if (handImg) {
      const scale = 0.7; // ขนาดรูปมือเทียบกับช่อง
      const hw = TILE * scale; const hh = TILE * scale;
      const ox = cx + (TILE - hw) / 2; const oy = cy + (TILE - hh) / 2;
      ctx.drawImage(handImg, ox, oy, hw, hh);
    } else {
      ctx.font = `${Math.floor(TILE * 0.6)}px sans-serif`;
      ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillStyle = "#ffd54f";
      ctx.fillText("✋", cx + TILE/2, cy + TILE/2);
    }
  } else {
    ctx.lineWidth = 6; ctx.strokeStyle = "#FFD54F"; ctx.strokeRect(cx + 3, cy + 3, TILE - 6, TILE - 6);
  }

  return canvas.toBuffer("image/png");
}

async function renderMiniGameEmbed(client, doc, state) {
  const isHand = doc.selectedRodId === 'hand';
  const rod = doc.rods.find(r => r.id === doc.selectedRodId);
  const handInfo = Shop.rods.find(r => r.id === 'hand');
  const bait = doc.baits.find(b => b.id === doc.selectedBaitId);
  const bucketCount = (doc.bucket || []).length;
  const bucketMax = getBucketCapacity(doc);
  const bucketBar = (bucketMax === 10)
    ? buildBar10ByEmojiSet(bucketCount, BucketBar10)
    : buildEmojiProgressBar(bucketCount, bucketMax);

  // ภายใต้โหลดสูง ให้ fallback เป็นกริดตัวอักษรเพื่อลดภาระ CPU/IO
  const shouldUseImage = IMAGE_BOARD_ENABLED && (activeGameCollectors.size <= MAX_IMAGE_BOARD_GAMES);
  let file = null; let fileName = null;
  if (shouldUseImage) {
    const buffer = await buildBoardImage(state, { isHand });
    const seqSafe = typeof state.renderSeq === 'number' ? state.renderSeq : 0;
    fileName = `fishing_board_${seqSafe}_${state.cursor}_${state.fishPos}_${state.bombPos}.png`;
    file = new AttachmentBuilder(buffer, { name: fileName });
  }

  // อุปกรณ์: ถ้าเป็นมือ ให้ถือว่าเต็ม 10/10 และใช้หลอด custom emoji
  let equipLine;
  if (isHand) {
    const equipBarFull = buildBar10ByEmojiSet(10, BucketBar10);
    equipLine = `\` ∞ / ∞ \` ${equipBarFull}  ${handInfo ? `${handInfo.emoji} ${handInfo.name}` : 'Bare Hand'}`;
  } else if (rod) {
    const shopRod = Shop.rods.find(r => r.id === rod.id);
    const emoji = shopRod?.emoji || '🎣';
    const max = Math.max(1, Number(rod.maxDurability) || 1);
    const val10 = Math.max(0, Math.min(10, Math.round((rod.durability / max) * 10)));
    const equipBarNow = buildBar10ByEmojiSet(val10, BucketBar10);
    equipLine = `${rod.durability} / ${rod.maxDurability}  ${equipBarNow}  ${emoji} ${rod.name}`;
  } else {
    const equipBarEmpty = buildBar10ByEmojiSet(0, BucketBar10);
    equipLine = `0 / 0  ${equipBarEmpty}  -`;
  }

  const eBoard = new EmbedBuilder()
    .setColor(client.color)
    .setTitle("Fishing...");
  if (fileName) {
    eBoard.setImage(`attachment://${fileName}`);
  } else {
    // โหมด fallback: กริดตัวอักษร
    eBoard.setDescription(renderGrid(state));
  }

  const statsLines = [];
  // บรรทัดอุปกรณ์ (durability bar)
  statsLines.push(equipLine);
  // บรรทัด Bucket (เพิ่ม emoji)
  const currentBucket = Shop.buckets.find(b => b.id === (doc.selectedBucketId || 'wooden_bucket'));
  const bucketEmoji = currentBucket?.emoji || '🪣';
  statsLines.push(`\` ${bucketCount} / ${bucketMax} \`  ${bucketBar}  ${bucketEmoji} Bucket Space`);

  const eStats = new EmbedBuilder()
    .setColor(client.color)
    .setDescription(statsLines.join("\n\n"));

  // ปุ่มแถวเดียว: ซ้าย • ขึ้น • พยายามตก • ลง • ขวา
  const r = Math.floor(state.cursor / 3), c = state.cursor % 3;
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("m_move:left").setEmoji(EMO_LEFT).setStyle(ButtonStyle.Secondary).setDisabled(c === 0),
    new ButtonBuilder().setCustomId("m_move:up").setEmoji(EMO_UP).setStyle(ButtonStyle.Secondary).setDisabled(r === 0),
    new ButtonBuilder().setCustomId("m_fish").setEmoji("🎣").setLabel("Catch").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId("m_move:down").setEmoji(EMO_DOWN).setStyle(ButtonStyle.Secondary).setDisabled(r === 2),
    new ButtonBuilder().setCustomId("m_move:right").setEmoji(EMO_RIGHT).setStyle(ButtonStyle.Secondary).setDisabled(c === 2),
  );
  const files = file ? [file] : [];
  return { embeds: [eBoard, eStats], files, components: [row] };
}

function buildEquipAndBucketLines(doc) {
  const isHand = doc.selectedRodId === 'hand';
  const rod = doc.rods.find(r => r.id === doc.selectedRodId);
  const handInfo = Shop.rods.find(r => r.id === 'hand');
  const bucketCount = (doc.bucket || []).length;
  const bucketMax = getBucketCapacity(doc);
  const bucketBar = (bucketMax === 10)
    ? buildBar10ByEmojiSet(bucketCount, BucketBar10)
    : buildEmojiProgressBar(bucketCount, bucketMax);

  // ดึง emoji ถังปัจจุบัน
  const currentBucket = Shop.buckets.find(b => b.id === (doc.selectedBucketId || 'wooden_bucket'));
  const bucketEmoji = currentBucket?.emoji || '🪣';

  let equipLine;
  if (isHand) {
    const equipBarFull = buildBar10ByEmojiSet(10, BucketBar10);
    equipLine = `\` ∞ / ∞ \` ${equipBarFull}  ${handInfo ? `${handInfo.emoji} ${handInfo.name}` : 'Bare Hand'}`;
  } else if (rod) {
    const shopRod = Shop.rods.find(r => r.id === rod.id);
    const emoji = shopRod?.emoji || '🎣';
    const max = Math.max(1, Number(rod.maxDurability) || 1);
    const val10 = Math.max(0, Math.min(10, Math.round((rod.durability / max) * 10)));
    const equipBarNow = buildBar10ByEmojiSet(val10, BucketBar10);
    equipLine = `${rod.durability} / ${rod.maxDurability}  ${equipBarNow}  ${emoji} ${rod.name}`;
  } else {
    const equipBarEmpty = buildBar10ByEmojiSet(0, BucketBar10);
    equipLine = `0 / 0  ${equipBarEmpty}  -`;
  }
  const bucketLine = `\` ${bucketCount} / ${bucketMax} \`  ${bucketBar}  ${bucketEmoji} Bucket Space`;
  return { equipLine, bucketLine };
}

function resolveFishing(doc, state) {
  const bait = doc.baits.find(b => b.id === doc.selectedBaitId);
  if (state.cursor === state.bombPos) return { type: "bomb" };

  const loc = Shop.locations.find(l => l.id === (doc.locationId || 'camp_guillermo'));
  if (!loc || !Array.isArray(loc.lootTable) || !loc.lootTable.length) return { type: "miss" };

  const eff = getRodEffects(doc);
  const onSpotBase = 90 + (eff.onSpotSuccessBonusPercent || 0);
  const offSpotBase = 10 + (eff.offSpotSuccessBonusPercent || 0);
  const baitMeta = bait ? (Shop.baits.find(x => x.id === bait.id)?.effects || {}) : {};
  const phase = getTimePhase();
  const onSpotChance = clamp(onSpotBase + (baitMeta.onSpotSuccessBonusPercent || 0) + (baitMeta.phaseSuccessBonus?.[phase] || 0), 0, 100);
  const offSpotChance = clamp(offSpotBase + (baitMeta.offSpotSuccessBonusPercent || 0) + (baitMeta.phaseSuccessBonus?.[phase] || 0), 0, 100);

  if (state.cursor === state.fishPos) {
    const roll = Math.random() * 100;
    if (roll < onSpotChance) {
      const lootId = weightedPick(eligibleLoots(loc.lootTable, bait, doc), baitMeta);
      if (!lootId) return { type: "miss" };
      return { type: "success", lootId };
    }
    return { type: "miss" };
  }

  const offRoll = Math.random() * 100;
  if (offRoll >= offSpotChance) return { type: "miss" };
  const lootId = weightedPick(eligibleLoots(loc.lootTable, bait, doc), baitMeta);
  if (!lootId) return { type: "miss" };
  return { type: "success", lootId };
}

function eligibleLoots(items, bait, doc) {
  const eff = getRodEffects(doc);
  const bossRarities = new Set(["Mythic", "Divine"]);
  let pool = filterByTime(items).filter(x => !x.requiresBait || (bait && bait.id === x.requiresBait));
  if (!eff.canCatchBosses) {
    pool = pool.filter(x => !bossRarities.has(String(x.rarity || "").trim()));
  }
  return pool.length ? pool : [];
}

function weightedPick(items, baitEffects = {}) {
  if (!items.length) return null;
  const pool = filterByTime(items);
  // ปรับน้ำหนักตามเหยื่อ เช่น เพิ่มน้ำหนักตาม rarity
  const rarityMul = baitEffects.rarityWeightMultipliers || {};
  const phaseMul = baitEffects.phaseWeightMultiplier || {};
  const phase = getTimePhase();
  const weights = pool.map(x => {
    let w = x.weight || 1;
    const r = String(x.rarity || '').trim();
    if (r && typeof rarityMul[r] === 'number') w *= rarityMul[r];
    if (typeof phaseMul[phase] === 'number') w *= phaseMul[phase];
    return w;
  });
  const total = weights.reduce((a,b)=>a+b,0) || 1;
  let rnd = Math.random() * total;
  for (let i = 0; i < pool.length; i++) {
    rnd -= weights[i];
    if (rnd <= 0) return pool[i].id;
  }
  return pool[0].id;
}

function filterByTime(items) {
  const phase = getTimePhase(); // 'day' | 'night'
  return items.filter(i => (i.time === 'any' || !i.time) ? true : i.time === phase);
}

function getTimePhase() {
  const h = new Date().getHours();
  return (h >= 6 && h < 18) ? 'day' : 'night';
}

function buildFishFromLoot(doc, lootId) {
  const loc = Shop.locations.find(l => l.id === (doc.locationId));
  const loot = loc.lootTable.find(x => x.id === lootId);
  const sizeLbs = +(loot.minLbs + Math.random() * (loot.maxLbs - loot.minLbs)).toFixed(2);
  const sizeIn = Math.floor(loot.minIn + Math.random() * (loot.maxIn - loot.minIn + 1));
  const rarity = loot.rarity || 'Common';
  const mult = (Shop.rarities[rarity]?.multiplier || 1.0);
  let price = loot.fixedPrice ? loot.fixedPrice : Math.max(1, Math.floor(sizeLbs * (loot.pricePerLb || 50) * mult));
  // สุ่ม variant ถ้ามี และคูณราคาตาม priceMultiplier
  let variant = null;
  const eff = getRodEffects(doc);
  const bait = doc.baits.find(b => b.id === doc.selectedBaitId);
  const baitMeta = bait ? (Shop.baits.find(x => x.id === bait.id)?.effects || {}) : {};
  const allVariants = Array.isArray(loot.variants) ? loot.variants.slice() : [];
  const isHQ = (name) => /\bhq\b/i.test(String(name || ""));
  const isChroma = (name) => /chroma/i.test(String(name || ""));
  let allowedVariants = allVariants.filter(v => {
    if (isHQ(v.name) && eff.allowHQVariants === false) return false;
    if (isChroma(v.name) && eff.allowChromaVariants === false) return false;
    return true;
  });
  const variantChanceRaw = VARIANT_CHANCE + (eff.variantChanceBonus || 0) + (eff.hqVariantChanceBonus || 0) + (baitMeta.variantChanceBonus || 0) + (baitMeta.hqVariantChanceBonus || 0);
  const variantChance = Math.max(0, Math.min(0.9, variantChanceRaw));
  if (allowedVariants.length && Math.random() < variantChance) {
    // เลือกตามน้ำหนัก พร้อม bonus สำหรับ HQ ถ้ามี
    const weights = allowedVariants.map(v => {
      let w = typeof v.weight === 'number' && v.weight > 0 ? v.weight : 1;
      if (isHQ(v.name)) {
        if (typeof eff.variantWeightMultiplierHQ === 'number' && eff.variantWeightMultiplierHQ > 0) w *= eff.variantWeightMultiplierHQ;
      }
      return w;
    });
    const total = weights.reduce((a,b)=>a+b,0) || 1;
    let rnd = Math.random() * total;
    let pick = allowedVariants[0];
    for (let i = 0; i < allowedVariants.length; i++) {
      rnd -= weights[i];
      if (rnd <= 0) { pick = allowedVariants[i]; break; }
    }
    if (pick) {
      // สร้างรหัส variant แบบ base + '_' + key เช่น goldendorado_hq
      const base = String(loot.id || loot.name || "").toLowerCase().replace(/[^a-z0-9]+/g, "").trim();
      let modifierSrc = String(pick.name || "").toLowerCase();
      // ตัดชื่อปลาออกจากชื่อ variant (เช่น remove "golden dorado" จาก "hq golden dorado")
      const fishName = String(loot.name || "").toLowerCase();
      // ลบชื่อปลาแบบคำทั้งหมด
      const fishWords = fishName.split(/\s+/).filter(Boolean);
      for (const w of fishWords) {
        const re = new RegExp(`\\b${w.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&")}\\b`, "g");
        modifierSrc = modifierSrc.replace(re, " ");
      }
      // ลบคำทั่วไปที่เจอบ่อย เช่น fish, squid, tuna
      for (const w of ["fish","squid","tuna","bass","eel","whale","dragon","sunfish","sardine","starfish","parrotfish","pufferfish","jellyfish","skeleton","ghost","zombie","koi","shark"]) {
        const re = new RegExp(`\\b${w}\\b`, "g");
        modifierSrc = modifierSrc.replace(re, " ");
      }
      // ทำให้เหลือเฉพาะตัวอักษร/ตัวเลข แล้วต่อเป็นคีย์
      const modifier = modifierSrc.replace(/[^a-z0-9]+/g, "").trim() || "variant";
      variant = `${base}_${modifier}`;

      if (typeof pick.priceMultiplier === 'number' && pick.priceMultiplier > 0) {
        price = Math.floor(price * pick.priceMultiplier);
      }
    }
  }
  // ปรับขนาด/ราคาโดยเอฟเฟกต์ของเบ็ด + เหยื่อ
  const lbsAdjusted = +(Math.max(0.01, sizeLbs * (eff.sizeLbsMultiplier || 1) * (baitMeta.sizeLbsMultiplier || 1))).toFixed(2);
  const inchesAdjusted = Math.max(1, Math.round(sizeIn * (eff.sizeInMultiplier || 1) * (baitMeta.sizeInMultiplier || 1)));
  if (!loot.fixedPrice) {
    price = Math.max(1, Math.floor(lbsAdjusted * (loot.pricePerLb || 50) * mult));
  }
  price = Math.max(1, Math.floor(price * (eff.priceMultiplier || 1) * (baitMeta.priceMultiplier || 1)));
  const finalName = variant ? variant : loot.name;
  return { id: loot.id, name: finalName, locationId: doc.locationId, rarity, sizeLbs: lbsAdjusted, sizeIn: inchesAdjusted, price, thumbnail: loot.thumbnail, emoji: loot.emoji || null, variant };
}

async function addToBucket(doc, fish) {
  const bucketMax = getBucketCapacity(doc);
  const currentCount = (doc.bucket || []).length;
  
  if (currentCount >= bucketMax) {
    throw new Error(`Bucket เต็มแล้ว! (${currentCount}/${bucketMax})`);
  }
  
  await GFish.updateOne({ guild: doc.guild, user: doc.user }, { $push: { bucket: fish } });
}

async function maybeConsumeBait(doc) {
  if (!doc.selectedBaitId) return;
  if (doc.selectedRodId === 'hand') return; // มือห้ามใช้เหยื่อ
  const idx = doc.baits.findIndex(b => b.id === doc.selectedBaitId);
  if (idx === -1) return;
  const eff = getRodEffects(doc);
  const bait = doc.baits.find(b => b.id === doc.selectedBaitId);
  const baitMeta = bait ? (Shop.baits.find(x => x.id === bait.id)?.effects || {}) : {};
  const preserve = Math.random() < ((eff.baitPreserveChance || 0) + (baitMeta.preserveChance || 0));
  if (!preserve) {
    doc.baits[idx].quantity = Math.max(0, (doc.baits[idx].quantity || 0) - 1);
  }
  await doc.save();
}

async function applyBombDamage(doc) {
  if (!doc.selectedRodId || doc.selectedRodId === 'hand') return;
  const idx = doc.rods.findIndex(r => r.id === doc.selectedRodId);
  if (idx === -1) return;
  const eff = getRodEffects(doc);
  const raw = 3 * (eff.bombDamageTakenMultiplier || 1);
  const dmg = Math.max(1, Math.round(raw));
  doc.rods[idx].durability = Math.max(0, (doc.rods[idx].durability || 0) - dmg);
  await doc.save();
}

async function applyWear(doc, amount) {
  if (!doc.selectedRodId || doc.selectedRodId === 'hand') return;
  const idx = doc.rods.findIndex(r => r.id === doc.selectedRodId);
  if (idx === -1) return;
  const eff = getRodEffects(doc);
  const wear = Math.max(0, Math.round((amount || 0) * (eff.durabilityWearMultiplier || 1)));
  doc.rods[idx].durability = Math.max(0, (doc.rods[idx].durability || 0) - wear);
  await doc.save();
}

function checkCooldown(doc) {
  if (!doc?.lastCastAt) return { ok: true, remain: 0 };
  const now = Date.now();
  const next = new Date(doc.lastCastAt).getTime() + getCooldownMs(doc);
  if (now >= next) return { ok: true, remain: 0 };
  return { ok: false, remain: Math.ceil((next - now)/1000) };
}

async function renderCooldownView(client, interaction, doc) {
  const last = doc.lastCastAt ? new Date(doc.lastCastAt).getTime() : 0;
  const nextMs = last + getCooldownMs(doc);
  const nextSec = Math.floor(nextMs / 1000);
  const now = Date.now();
  const remain = Math.max(0, Math.ceil((nextMs - now) / 1000));
  const { equipLine, bucketLine } = buildEquipAndBucketLines(doc);
  const e = new EmbedBuilder()
    .setColor(client.color)
    .setTitle("คูลดาวน์การตกปลา")
    .setDescription([
      remain > 0 ? `ต้องรอจนถึง: <t:${nextSec}:R>\nเหลืออีก ~${remain}s` : `พร้อมตกปลาแล้ว`,
      "",
      equipLine,
      bucketLine,
    ].join("\n"));
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("fish_cd_refresh").setLabel("รีสถานะ").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId("fish_back_prepare").setLabel("ย้อนกลับ").setStyle(ButtonStyle.Secondary),
  );
  return { embeds: [e], components: [row], files: [] };
}

function renderAfterFailEmbed(client, doc) {
  const rod = doc.rods.find(r => r.id === doc.selectedRodId);
  const shopRod = rod ? Shop.rods.find(r => r.id === rod.id) : null;
  const emoji = shopRod?.emoji || '🎣';
  const { equipLine, bucketLine } = buildEquipAndBucketLines(doc);
  // คำนวณความเสียหายที่เกิดขึ้นตามเอฟเฟกต์เบ็ด เพื่อแสดงผลที่ถูกต้อง
  const eff = getRodEffects(doc);
  const raw = 3 * (eff.bombDamageTakenMultiplier || 1);
  const dmg = Math.max(1, Math.round(raw));
  const e = new EmbedBuilder().setColor(client.color)
    .setTitle("พลาด! โดนระเบิด💥")
    .setDescription(`${emoji} เบ็ดเสียหาย -${dmg} ทนทานคงเหลือ ${rod ? `${rod.durability}/${rod.maxDurability}` : 0}`);
  const eStats = new EmbedBuilder().setColor(client.color)
    .setDescription(`${equipLine}\n${bucketLine}`);
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("fish_start_minigame").setLabel("ตกใหม่").setEmoji("🎣").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId("fish_back_prepare").setLabel("ย้อนกลับ").setStyle(ButtonStyle.Secondary),
  );
  return { embeds: [e, eStats], components: [row], files: [] };
}

function renderAfterMissEmbed(client, doc) {
  const last = doc.lastCastAt ? new Date(doc.lastCastAt).getTime() : Date.now();
  const nextMs = last + getCooldownMs(doc);
  const nextSec = Math.floor(nextMs / 1000);
  const { equipLine, bucketLine } = buildEquipAndBucketLines(doc);
  const e = new EmbedBuilder().setColor(client.color)
    .setTitle("ไม่มีอะไรให้จับเลย")
    .setDescription(`> ตกปลาได้อีกครั้งใน <t:${nextSec}:R>\n\nแม้แต่นักตกปลาที่เก่งที่สุดก็เคยเจอเหมือนกัน บางครั้งไม่มีปลาให้จับเลย! ลองใหม่อีกครั้งหลังจากคูลดาวน์`)
    .setThumbnail("https://cdn.kitsxkorn.xyz/fish/nothing.png")
  const eStats = new EmbedBuilder().setColor(client.color)
    .setDescription(`${equipLine}\n${bucketLine}`);
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("fish_back_prepare").setLabel("ย้อนกลับ").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId("fish_start_minigame").setLabel("ตกใหม่").setStyle(ButtonStyle.Primary),
  );
  return { embeds: [e, eStats], components: [row], files: [] };
}

function renderAfterSuccessEmbed(client, doc, fish) {
  const rarityInfo = Shop.rarities[fish.rarity] || { emoji: "", multiplier: 1 };
  const { equipLine, bucketLine } = buildEquipAndBucketLines(doc);
  const last = doc.lastCastAt ? new Date(doc.lastCastAt).getTime() : Date.now();
  const nextMs = last + getCooldownMs(doc);
  const nextSec = Math.floor(nextMs / 1000);
  const e = new EmbedBuilder().setColor(client.color)
    .setTitle(`คุณจับ ${fish.name} ได้`)
    .setThumbnail(fish.thumbnail)
    .setDescription(`> คุณสามารถตกปลาได้อีกครั้งใน <t:${nextSec}:R> \n\nRandom message\n\n**ขนาด**\n ${fish.sizeLbs} lbs ${fish.sizeIn} in`);
  const eStats = new EmbedBuilder().setColor(client.color)
    .setDescription(`${equipLine}\n${bucketLine}`);
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("fish_back_prepare").setLabel("ย้อนกลับ").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId("fish_start_minigame").setLabel("ตกปลาต่อ").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId("fish_sell_last").setLabel("ขาย").setEmoji("<a:socialwalletcard:1405935156099022909>").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId("fish_open_bucket:from=success").setEmoji("<:wooden_bucket:1405879717709615144>").setStyle(ButtonStyle.Secondary),
  );
  return { embeds: [e, eStats], components: [row], files: [] };
}

function renderBucketFullEmbed(client, doc, fish) {
  const rarityInfo = Shop.rarities[fish.rarity] || { emoji: "", multiplier: 1 };
  const { equipLine, bucketLine } = buildEquipAndBucketLines(doc);
  const bucketMax = getBucketCapacity(doc);
  const e = new EmbedBuilder().setColor("#ff9800")
    .setTitle(`🎣 ได้ปลา: ${fish.name} [${fish.rarity}] แต่ Bucket เต็ม!`)
    .setThumbnail(fish.thumbnail)
    .setDescription([
      `ขนาด ${fish.sizeLbs} lbs ${fish.sizeIn} in • มูลค่า ${fish.price} 💰`,
      ``,
      `❌ Bucket เต็มแล้ว! (${bucketMax}/${bucketMax})`,
      `กรุณาขายปลาหรืออัปเกรด Bucket ในร้านก่อนตกปลาต่อ`
    ].join("\n"));
  const eStats = new EmbedBuilder().setColor("#ff9800")
    .setDescription(`${equipLine}\n${bucketLine}`);
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("fish_sell_all").setLabel("ขายทั้งหมด").setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId("fish_open_bucket:from=full").setLabel("ดู Bucket").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId("fish_back_prepare").setLabel("ย้อนกลับ").setStyle(ButtonStyle.Secondary),
  );
  return { embeds: [e, eStats], components: [row], files: [] };
}

function renderBucketEmbed(client, doc) {
  const items = doc.bucket || [];
  const sum = items.reduce((a, b) => a + (b.price || 0), 0);
  const { equipLine, bucketLine } = buildEquipAndBucketLines(doc);
  const e = new EmbedBuilder().setColor(client.color)
    .setTitle(`Bucket ของคุณ (ทั้งหมด ${items.length} ชิ้น)`) 
    .setDescription([
      equipLine,
      bucketLine,
      "",
      items.length ? items.map((f, idx) => `${idx+1}. [${f.rarity}] ${f.name} — ${f.sizeLbs} lbs ${f.sizeIn} in — ${f.price}��`).join("\n") : "ว่างเปล่า"
    ].join("\n"));
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("fish_sell_all").setLabel(`ขายทั้งหมด (${sum}💰)`).setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId("fish_back_prepare").setLabel("ย้อนกลับ").setStyle(ButtonStyle.Secondary),
  );
  return { embeds: [e], components: [row], files: [] };
}

function renderConfirmSellAllEmbed(client, doc) {
  const items = doc.bucket || [];
  const sum = items.reduce((a, b) => a + (b.price || 0), 0);
  const { equipLine, bucketLine } = buildEquipAndBucketLines(doc);
  const e = new EmbedBuilder()
    .setColor(client.color)
    .setTitle("ยืนยันการขายทั้งหมด?")
    .setDescription([
      items.length ? `รายการทั้งหมด ${items.length} ชิ้น` : "ไม่มีอะไรใน Bucket",
      `มูลค่ารวม ${sum} 💰`,
      "",
      equipLine,
      bucketLine,
    ].join("\n"));
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("confirm_sell_all").setLabel("ยืนยันขาย").setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId("cancel_sell_all").setLabel("ยกเลิก").setStyle(ButtonStyle.Secondary),
  );
  return { embeds: [e], components: [row], files: [] };
}

function renderConfirmSellLastEmbed(client, doc) {
  const last = doc?.bucket?.[doc.bucket.length - 1];
  const { equipLine, bucketLine } = buildEquipAndBucketLines(doc);
  const e = new EmbedBuilder()
    .setColor(client.color)
    .setTitle("ยืนยันขายชิ้นล่าสุด?")
    .setDescription([
      last ? `[${last.rarity}] ${last.name} — ${last.sizeLbs} lbs ${last.sizeIn} in — ${last.price}💰` : "ไม่มีปลาให้ขาย",
      "",
      equipLine,
      bucketLine,
    ].join("\n"));
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("confirm_sell_last").setLabel("ยืนยันขาย").setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId("cancel_sell_last").setLabel("ยกเลิก").setStyle(ButtonStyle.Secondary),
  );
  return { embeds: [e], components: [row], files: [] };
}

function renderPreparingFishingEmbed(client, doc, interaction, step = 0) {
  const selectedId = doc?.selectedRodId || 'hand';
  const shopRod = Shop.rods.find(r => r.id === selectedId) || Shop.rods.find(r => r.id === 'hand') || {};
  const defaultThumb = 'https://cdn.kitsxkorn.xyz/fish/rod/hand.gif';

  const metaByRod = {
    hand: {
      desc: 'You wiggle and waggle your fingers in the water...',
    },
    fishing_rod: {
      desc: 'You cast your line into the water...',
    },
    fishingbow: {
      desc: 'You draw your bow and take aim at the ripples...',
    },
    magnetfishingrope: {
      desc: 'You toss your magnet rope into the depths...',
    },
  };

  const meta = metaByRod[selectedId] || { desc: 'You prepare your gear and get ready to fish...' };
  const thumb = (shopRod && shopRod.thumbnail) || defaultThumb;

  const e = new EmbedBuilder()
    .setColor(client.color)
    .setTitle('Fishing...')
    .setDescription(meta.desc)
    .setThumbnail(thumb);
  return { embeds: [e], components: [], files: [] };
}

function formatEffectsForDisplay(doc) {
  const eff = getRodEffects(doc);
  const asPct = (v) => `${(v * 100).toFixed(0)}%`;
  const list = [];
  // Buffs
  const buffs = [];
  if ((eff.cooldownMsMultiplier || 1) < 1) buffs.push(`คูลดาวน์เร็วขึ้น ${asPct(1 - eff.cooldownMsMultiplier)}`);
  if ((eff.onSpotSuccessBonusPercent || 0) > 0) buffs.push(`โอกาสจับสำเร็จ (ตำแหน่งปลา) +${eff.onSpotSuccessBonusPercent}%`);
  if ((eff.offSpotSuccessBonusPercent || 0) > 0) buffs.push(`โอกาสลุ้นสำเร็จ (นอกตำแหน่ง) +${eff.offSpotSuccessBonusPercent}%`);
  if ((eff.durabilityWearMultiplier || 1) < 1) buffs.push(`สึกหรอน้อยลง ${asPct(1 - eff.durabilityWearMultiplier)}`);
  if ((eff.bombDamageTakenMultiplier || 1) < 1) buffs.push(`ความเสียหายจากระเบิดลดลง ${asPct(1 - eff.bombDamageTakenMultiplier)}`);
  if ((eff.baitPreserveChance || 0) > 0) buffs.push(`มีโอกาสไม่เสียเหยื่อ ${asPct(eff.baitPreserveChance)}`);
  if ((eff.priceMultiplier || 1) > 1) buffs.push(`ราคาขายปลาเพิ่มขึ้น ${asPct(eff.priceMultiplier - 1)}`);
  if ((eff.sizeLbsMultiplier || 1) > 1) buffs.push(`น้ำหนักปลาเพิ่มขึ้น ${asPct(eff.sizeLbsMultiplier - 1)}`);
  if ((eff.sizeInMultiplier || 1) > 1) buffs.push(`ความยาวปลาเพิ่มขึ้น ${asPct(eff.sizeInMultiplier - 1)}`);
  if ((eff.variantChanceBonus || 0) > 0) buffs.push(`โอกาสเจอ Variant พิเศษ +${asPct(eff.variantChanceBonus)}`);
  if ((eff.hqVariantChanceBonus || 0) > 0) buffs.push(`โอกาสเจอ HQ Variant +${asPct(eff.hqVariantChanceBonus)}`);
  // Debuffs
  const debuffs = [];
  if ((eff.cooldownMsMultiplier || 1) > 1) debuffs.push(`คูลดาวน์ช้าลง ${asPct(eff.cooldownMsMultiplier - 1)}`);
  if ((eff.onSpotSuccessBonusPercent || 0) < 0) debuffs.push(`โอกาสจับสำเร็จ (ตำแหน่งปลา) ${eff.onSpotSuccessBonusPercent}%`);
  if ((eff.offSpotSuccessBonusPercent || 0) < 0) debuffs.push(`โอกาสลุ้นสำเร็จ (นอกตำแหน่ง) ${eff.offSpotSuccessBonusPercent}%`);
  if ((eff.durabilityWearMultiplier || 1) > 1) debuffs.push(`สึกหรอเพิ่มขึ้น ${asPct(eff.durabilityWearMultiplier - 1)}`);
  if ((eff.bombDamageTakenMultiplier || 1) > 1) debuffs.push(`โดนระเบิดแรงขึ้น ${asPct(eff.bombDamageTakenMultiplier - 1)}`);
  if ((eff.priceMultiplier || 1) < 1) debuffs.push(`ราคาขายปลาลดลง ${asPct(1 - eff.priceMultiplier)}`);
  if ((eff.sizeLbsMultiplier || 1) < 1) debuffs.push(`น้ำหนักปลาลดลง ${asPct(1 - eff.sizeLbsMultiplier)}`);
  if ((eff.sizeInMultiplier || 1) < 1) debuffs.push(`ความยาวปลาลดลง ${asPct(1 - eff.sizeInMultiplier)}`);
  if (eff.allowHQVariants === false) debuffs.push(`ไม่สามารถจับ HQ Variant`);
  if (eff.allowChromaVariants === false) debuffs.push(`ไม่สามารถจับ Chroma Variant`);
  if (eff.canCatchBosses === false) debuffs.push(`ไม่สามารถจับบอส (Mythic/Divine)`);
  if (eff.canCatchBosses === true) buffs.push(`สามารถจับบอสได้`);
 
  if (!buffs.length && !debuffs.length) return "ไม่มีบัฟ/ดีบัฟ";
  const buffLine = buffs.length ? `Buffs: ${buffs.join(", ")}` : null;
  const debuffLine = debuffs.length ? `Debuffs: ${debuffs.join(", ")}` : null;
  return [buffLine, debuffLine].filter(Boolean).join("\n");
}

function formatBaitEffectsForDisplay(doc) {
  const bait = doc.baits.find(b => b.id === doc.selectedBaitId);
  if (!bait) return '';
  const shopBait = Shop.baits.find(b => b.id === bait.id);
  const e = (shopBait && shopBait.effects) || {};
  const asPct = (v) => `${(v * 100).toFixed(0)}%`;
  const buffs = [];
  const debuffs = [];
  if (typeof e.priceMultiplier === 'number' && e.priceMultiplier > 1) buffs.push(`ราคาขายปลาเพิ่มขึ้น ${asPct(e.priceMultiplier - 1)}`);
  if (typeof e.sizeLbsMultiplier === 'number' && e.sizeLbsMultiplier > 1) buffs.push(`น้ำหนักปลาเพิ่มขึ้น ${asPct(e.sizeLbsMultiplier - 1)}`);
  if (typeof e.sizeInMultiplier === 'number' && e.sizeInMultiplier > 1) buffs.push(`ความยาวปลาเพิ่มขึ้น ${asPct(e.sizeInMultiplier - 1)}`);
  if (typeof e.variantChanceBonus === 'number' && e.variantChanceBonus > 0) buffs.push(`โอกาสเจอ Variant พิเศษ +${asPct(e.variantChanceBonus)}`);
  if (typeof e.hqVariantChanceBonus === 'number' && e.hqVariantChanceBonus > 0) buffs.push(`โอกาสเจอ HQ Variant +${asPct(e.hqVariantChanceBonus)}`);
  if (typeof e.preserveChance === 'number' && e.preserveChance > 0) buffs.push(`มีโอกาสไม่เสียเหยื่อ ${asPct(e.preserveChance)}`);
  if (typeof e.onSpotSuccessBonusPercent === 'number' && e.onSpotSuccessBonusPercent > 0) buffs.push(`โอกาสสำเร็จ (ตำแหน่งปลา) +${e.onSpotSuccessBonusPercent}%`);
  if (typeof e.offSpotSuccessBonusPercent === 'number' && e.offSpotSuccessBonusPercent > 0) buffs.push(`โอกาสสำเร็จ (นอกตำแหน่ง) +${e.offSpotSuccessBonusPercent}%`);
  if (e.phaseSuccessBonus && (e.phaseSuccessBonus.day || e.phaseSuccessBonus.night)) {
    const d = e.phaseSuccessBonus.day || 0, n = e.phaseSuccessBonus.night || 0;
    if (d) buffs.push(`กลางวัน +${d}% โอกาสสำเร็จ`);
    if (n) buffs.push(`กลางคืน +${n}% โอกาสสำเร็จ`);
  }
  if (e.rarityWeightMultipliers && Object.keys(e.rarityWeightMultipliers).length) {
    const parts = Object.entries(e.rarityWeightMultipliers).map(([k, v]) => `${k}+${asPct((v||1)-1)}`).join(', ');
    buffs.push(`ถ่วงน้ำหนัก: ${parts}`);
  }
  if (e.phaseWeightMultiplier && Object.keys(e.phaseWeightMultiplier).length) {
    const parts = Object.entries(e.phaseWeightMultiplier).map(([k, v]) => `${k}+${asPct((v||1)-1)}`).join(', ');
    buffs.push(`ช่วงเวลา: ${parts}`);
  }
  if (!buffs.length && !debuffs.length) return '';
  const title = shopBait ? `${shopBait.emoji || '🪱'} ${shopBait.name}` : 'เหยื่อ';
  const buffLine = buffs.length ? `Bait Buffs: ${buffs.join(', ')}` : null;
  const debuffLine = debuffs.length ? `Bait Debuffs: ${debuffs.join(', ')}` : null;
  return [title, buffLine, debuffLine].filter(Boolean).join('\n');
}

function getRodEffects(doc) {
  try {
    if (!doc) {
      return {
        cooldownMsMultiplier: 1,
        onSpotSuccessBonusPercent: 0,
        offSpotSuccessBonusPercent: 0,
        bombDamageTakenMultiplier: 1,
        durabilityWearMultiplier: 1,
        baitPreserveChance: 0,
        priceMultiplier: 1,
        sizeLbsMultiplier: 1,
        sizeInMultiplier: 1,
        // defaults for new flags
        canCatchBosses: true,
        allowHQVariants: true,
        allowChromaVariants: true,
        variantChanceBonus: 0,
        hqVariantChanceBonus: 0,
        variantWeightMultiplierHQ: 1,
      };
    }
    const rod = doc.rods.find(r => r.id === doc.selectedRodId);
    const shopRod = Shop.rods.find(r => r.id === (rod?.id || doc.selectedRodId));
    const e = (shopRod && shopRod.effects) || {};
    return {
      cooldownMsMultiplier: typeof e.cooldownMsMultiplier === 'number' ? e.cooldownMsMultiplier : 1,
      onSpotSuccessBonusPercent: typeof e.onSpotSuccessBonusPercent === 'number' ? e.onSpotSuccessBonusPercent : 0,
      offSpotSuccessBonusPercent: typeof e.offSpotSuccessBonusPercent === 'number' ? e.offSpotSuccessBonusPercent : 0,
      bombDamageTakenMultiplier: typeof e.bombDamageTakenMultiplier === 'number' ? e.bombDamageTakenMultiplier : 1,
      durabilityWearMultiplier: typeof e.durabilityWearMultiplier === 'number' ? e.durabilityWearMultiplier : 1,
      baitPreserveChance: typeof e.baitPreserveChance === 'number' ? e.baitPreserveChance : 0,
      priceMultiplier: typeof e.priceMultiplier === 'number' ? e.priceMultiplier : 1,
      sizeLbsMultiplier: typeof e.sizeLbsMultiplier === 'number' ? e.sizeLbsMultiplier : 1,
      sizeInMultiplier: typeof e.sizeInMultiplier === 'number' ? e.sizeInMultiplier : 1,
      // new flags with defaults
      canCatchBosses: typeof e.canCatchBosses === 'boolean' ? e.canCatchBosses : true,
      allowHQVariants: typeof e.allowHQVariants === 'boolean' ? e.allowHQVariants : true,
      allowChromaVariants: typeof e.allowChromaVariants === 'boolean' ? e.allowChromaVariants : true,
      variantChanceBonus: typeof e.variantChanceBonus === 'number' ? e.variantChanceBonus : 0,
      hqVariantChanceBonus: typeof e.hqVariantChanceBonus === 'number' ? e.hqVariantChanceBonus : 0,
      variantWeightMultiplierHQ: typeof e.variantWeightMultiplierHQ === 'number' ? e.variantWeightMultiplierHQ : 1,
    };
  } catch (_) {
    return { 
      cooldownMsMultiplier: 1, onSpotSuccessBonusPercent: 0, offSpotSuccessBonusPercent: 0, bombDamageTakenMultiplier: 1, durabilityWearMultiplier: 1, baitPreserveChance: 0, priceMultiplier: 1, sizeLbsMultiplier: 1, sizeInMultiplier: 1,
      canCatchBosses: true, allowHQVariants: true, allowChromaVariants: true, variantChanceBonus: 0, hqVariantChanceBonus: 0, variantWeightMultiplierHQ: 1,
    };
  }
}

function getCooldownMs(doc) {
  const eff = getRodEffects(doc);
  const ms = Math.round(COOLDOWN_MS * (eff.cooldownMsMultiplier || 1));
  return Math.max(5000, ms); // กันไม่ให้ต่ำเกินไป
}

function clamp(n, min, max) { return Math.max(min, Math.min(max, n)); }

// แสดง UI Bucket แบบเดียวกับคำสั่ง /bucket บนข้อความปัจจุบัน
async function openBucketFullUI(client, interaction, i, returnFrom) {
  const doc = await GFish.findOne({ guild: interaction.guild.id, user: interaction.user.id });
  if (!doc) {
    try { await i.message.edit({ content: "ยังไม่มีข้อมูลตกปลา", embeds: [], components: [] }); } catch {}
    return;
  }
  const items = (doc.bucket || []).slice();
  const capacity = doc.bucketCapacity || 10;
  const currentBucketId = doc.selectedBucketId || "wooden_bucket";
  const bucketInfo = Shop.buckets.find(b => b.id === currentBucketId) || Shop.buckets[0];

  const PAGE_SIZE = 5;
  const totalPages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const formatMoney = (n) => (Number(n || 0)).toLocaleString();
  const calcSum = () => items.reduce((a, b) => a + (b.price || 0), 0);

  const buildItemLines = (page) => {
    if (!items.length) return "ว่างเปล่า";
    const start = page * PAGE_SIZE;
    return items.slice(start, start + PAGE_SIZE).map((f) => [
      `${f.emoji || "🐟"} ${f.name}`,
      `└ ${f.sizeLbs} lbs ${f.sizeIn} in`,
      `└ ${formatMoney(f.price)}${MONEY}`
    ].join("\n")).join("\n\n");
  };

  const buildEmbed = (page) => {
    const sum = calcSum();
    const filled = items.length;
    const bar = (capacity === 10)
      ? buildBar10ByEmojiSet(filled, BucketBar10)
      : buildEmojiProgressBar(filled, capacity);

    const e = new EmbedBuilder().setColor(client.color)
      .setTitle(`Viewing Bucket Slot #${page + 1}`)
      .setThumbnail(bucketInfo?.thumbnail || null)
      .setDescription([
        `> Bucket Value: ${formatMoney(sum)} ${MONEY}`,
        `> Bucket Space:`,
        `> ${bar}  ${filled} / ${capacity}`,
        "",
        buildItemLines(page)
      ].join("\n"));
    return e;
  };

  const buildNavRow = (page) => {
    return new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId("bucket_first").setEmoji("⏮").setStyle(ButtonStyle.Primary).setDisabled(page <= 0),
      new ButtonBuilder().setCustomId("bucket_prev").setEmoji("◀").setStyle(ButtonStyle.Primary).setDisabled(page <= 0),
      new ButtonBuilder().setCustomId("bucket_page").setLabel(`${page + 1} / ${totalPages}`).setStyle(ButtonStyle.Secondary).setDisabled(true),
      new ButtonBuilder().setCustomId("bucket_next").setEmoji("▶").setStyle(ButtonStyle.Primary).setDisabled(page >= totalPages - 1),
      new ButtonBuilder().setCustomId("bucket_last").setEmoji("⏭").setStyle(ButtonStyle.Primary).setDisabled(page >= totalPages - 1),
    );
  };

  // Manage Fish Mode
  let manageMode = false;
  let selectedSet = new Set();
  const getPageSlice = (page) => {
    const start = page * PAGE_SIZE;
    return { start, slice: items.slice(start, start + PAGE_SIZE) };
  };
  const buildManageMenuRow = (page) => {
    const { start, slice } = getPageSlice(page);
    const menu = new StringSelectMenuBuilder()
      .setCustomId("bucket_select")
      .setPlaceholder("เลือกปลาในหน้านี้ (เลือกได้หลายตัว)")
      .setMinValues(0)
      .setMaxValues(Math.max(0, slice.length));
    slice.forEach((f, idx) => {
      const absIdx = start + idx;
      menu.addOptions({
        label: `${f.name} (${f.sizeLbs} lbs ${f.sizeIn} in)`.slice(0, 100),
        description: `${formatMoney(f.price)}`.slice(0, 100),
        value: String(absIdx),
        default: selectedSet.has(absIdx),
        emoji: toOptionEmoji(f.emoji || "🐟"),
      });
    });
    return new ActionRowBuilder().addComponents(menu);
  };
  const buildManageActionRow = (page) => {
    const hasSelected = selectedSet.size > 0;
    return new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId("bucket_select_all").setLabel("เลือกทั้งหมด (หน้านี้)").setStyle(ButtonStyle.Secondary).setDisabled(items.length === 0),
      new ButtonBuilder().setCustomId("bucket_clear").setLabel("ล้างที่เลือก").setStyle(ButtonStyle.Secondary).setDisabled(selectedSet.size === 0),
      new ButtonBuilder().setCustomId("bucket_sell_selected").setLabel("ขายที่เลือก").setStyle(ButtonStyle.Success).setDisabled(!hasSelected),
      new ButtonBuilder().setCustomId("bucket_manage_back").setLabel("กลับ").setStyle(ButtonStyle.Danger),
    );
  };
  const buildManageEntryRow = (returnFrom) => {
    return new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId("bucket_manage").setLabel("Manage Fish").setStyle(ButtonStyle.Secondary).setDisabled(items.length === 0),
      new ButtonBuilder().setCustomId(`bucket_back:from=${returnFrom || 'prepare'}`).setLabel("ย้อนกลับ").setStyle(ButtonStyle.Secondary),
    );
  };

  let page = 0;
  try {
    await i.message.edit({ embeds: [buildEmbed(page)], components: [buildNavRow(page), buildManageEntryRow(returnFrom)] });
  } catch {}

  const collector = i.message.createMessageComponentCollector({ time: 5 * 60 * 1000, filter: x => x.user.id === interaction.user.id });
  const nonOwnerCollector = i.message.createMessageComponentCollector({ time: 5 * 60 * 1000, filter: x => x.user.id !== interaction.user.id });
  nonOwnerCollector.on("collect", async (x) => { await safeEphemeral(x, { content: "เฉพาะผู้ใช้ที่เรียกคำสั่งเท่านั้น" }); });
  collector.on("collect", async (btn) => {
    try {
      // Manage mode entry
      if (btn.customId === "bucket_manage") {
        await safeDeferUpdate(btn);
        manageMode = true;
        selectedSet = new Set();
        return btn.message.edit({ embeds: [buildEmbed(page)], components: [buildManageMenuRow(page), buildManageActionRow(page), buildNavRow(page)] });
      }
      if (btn.customId === "bucket_manage_back") {
        await safeDeferUpdate(btn);
        manageMode = false;
        selectedSet = new Set();
        return btn.message.edit({ embeds: [buildEmbed(page)], components: [buildManageEntryRow(returnFrom), buildNavRow(page)] });
      }
      // Navigation
      if (["bucket_prev", "bucket_next", "bucket_first", "bucket_last"].includes(btn.customId)) {
        await safeDeferUpdate(btn);
        if (btn.customId === "bucket_prev") page = Math.max(0, page - 1);
        if (btn.customId === "bucket_next") page = Math.min(totalPages - 1, page + 1);
        if (btn.customId === "bucket_first") page = 0;
        if (btn.customId === "bucket_last") page = totalPages - 1;
        return btn.message.edit({
          embeds: [buildEmbed(page)],
          components: manageMode
            ? [buildManageMenuRow(page), buildManageActionRow(page), buildNavRow(page)]
            : [buildManageEntryRow(returnFrom), buildNavRow(page)]
        });
      }
      // Back to previous view (success/full/prepare)
      if (btn.customId.startsWith("bucket_back")) {
        await safeDeferUpdate(btn);
        const freshDoc = await GFish.findOne({ guild: interaction.guild.id, user: interaction.user.id });
        let backTo = 'prepare';
        try {
          const parts = btn.customId.split(":");
          if (parts[1]) {
            const kv = parts[1].split("=");
            if (kv[0] === 'from' && kv[1]) backTo = kv[1];
          }
        } catch {}
        try { collector.stop('back'); } catch {}
        try { nonOwnerCollector.stop('back'); } catch {}
        if (backTo === 'success') {
          const lastFish = (freshDoc.bucket || [])[Math.max(0, (freshDoc.bucket || []).length - 1)];
          if (lastFish) {
            return btn.message.edit(renderAfterSuccessEmbed(client, freshDoc, lastFish));
          }
        }
        return btn.message.edit(await renderMainEmbed(client, interaction, freshDoc));
      }
      // Select menu
      if (btn.customId === "bucket_select") {
        await safeDeferUpdate(btn);
        const { start, slice } = getPageSlice(page);
        const pageIdxs = slice.map((_, j) => start + j);
        for (const idx of pageIdxs) selectedSet.delete(idx);
        for (const val of btn.values) selectedSet.add(parseInt(val, 10));
        return btn.message.edit({ embeds: [buildEmbed(page)], components: [buildManageMenuRow(page), buildManageActionRow(page), buildNavRow(page)] });
      }
      // Select all toggle
      if (btn.customId === "bucket_select_all") {
        await safeDeferUpdate(btn);
        const { start, slice } = getPageSlice(page);
        const pageIdxs = slice.map((_, j) => start + j);
        const allSelected = pageIdxs.every(idx => selectedSet.has(idx));
        if (allSelected) { pageIdxs.forEach(idx => selectedSet.delete(idx)); }
        else { pageIdxs.forEach(idx => selectedSet.add(idx)); }
        return btn.message.edit({ embeds: [buildEmbed(page)], components: [buildManageMenuRow(page), buildManageActionRow(page), buildNavRow(page)] });
      }
      // Clear selection
      if (btn.customId === "bucket_clear") {
        await safeDeferUpdate(btn);
        selectedSet.clear();
        return btn.message.edit({ embeds: [buildEmbed(page)], components: [buildManageMenuRow(page), buildManageActionRow(page), buildNavRow(page)] });
      }
      // Sell selected
      if (btn.customId === "bucket_sell_selected") {
        await safeDeferUpdate(btn);
        if (selectedSet.size === 0) {
          return safeEphemeral(btn, { content: "ยังไม่ได้เลือกรายการ" });
        }
        const fresh = await GFish.findOne({ guild: interaction.guild.id, user: interaction.user.id });
        const before = fresh.bucket || [];
        const selectedIdxs = Array.from(selectedSet).sort((a,b) => a-b);
        const toSell = before.filter((_, idx) => selectedIdxs.includes(idx));
        const remain = before.filter((_, idx) => !selectedIdxs.includes(idx));
        const total = toSell.reduce((a, b) => a + (b.price || 0), 0);
        if (total <= 0 || toSell.length === 0) {
          return safeEphemeral(btn, { content: "ไม่มีรายการที่ขายได้" });
        }
        const prof = await GProfile.findOne({ guild: interaction.guild.id, user: interaction.user.id });
        prof.money = (prof.money || 0) + total; await prof.save();
        fresh.bucket = remain; await fresh.save();
        // อัปเดต local
        items.splice(0, items.length, ...remain);
        selectedSet.clear();
        manageMode = false;
        page = Math.min(page, Math.max(0, Math.ceil(items.length / PAGE_SIZE) - 1));
        const sold = new EmbedBuilder().setColor(client.color).setDescription(`ขายสำเร็จ ${toSell.length} รายการ ได้เงิน ${formatMoney(total)} ${MONEY}`);
        return btn.message.edit({ embeds: [sold], components: [] });
      }
    } catch (err) {
      console.error("Bucket UI error:", err);
      try { await safeEphemeral(btn, { content: "เกิดข้อผิดพลาด" }); } catch {}
    }
  });
}