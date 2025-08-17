const { AttachmentBuilder } = require("discord.js");
const GHome = require("../../settings/models/house.js")
const { fetchBuffer } = require("../../structures/services/discordUpload");
const { getRenderQueue } = require("../../structures/services/renderQueueSingleton");
const { buildHouseLayers } = require("../../structures/services/layout");
const { stableHash } = require("../../structures/utils/hash");

module.exports = {
    name: ["house", "display"],
    description: "Display my home.",
    category: "House",
    run: async (client, interaction) => {
        await interaction.deferReply({ ephemeral: false });

        const home = await GHome.findOne({ guild: interaction.guild.id, user: interaction.user.id }).lean();
        if (!home) {
            return interaction.editReply({ content: "ยังไม่มีบ้านของคุณ ลองใช้ /house edit ก่อนนะ" });
        }

        // ใช้รูปที่แคชแล้วถ้ามี ลดภาระเรนเดอร์ภายใต้โหลดสูง
        if (home.house) {
            try {
                const buf = await fetchBuffer(home.house);
                const att = new AttachmentBuilder(buf, { name: 'house.png' });
                const displayName = interaction.member?.displayName || interaction.user.username;
                const content = `> **เเสดงบ้านของคุณ • [** ${displayName} **]**`;
                return interaction.editReply({ content, files: [att] });
            } catch (_) {
                // ถ้าดึงรูปไม่ได้ ค่อยเรนเดอร์ใหม่เป็น fallback
            }
        }

        try {
            const queue = getRenderQueue();
            const payloadLayers = buildHouseLayers(home);
            const newHash = stableHash(payloadLayers);

            const payload = {
                guild: interaction.guild.id,
                user: interaction.user.id,
                size: { width: 300, height: 300 },
                format: 'png',
                layers: payloadLayers,
            };
            const { jobId } = await queue.enqueue(payload);
            const result = await queue.waitForResult(jobId);
            const buf = await fetchBuffer(result.url);
            const att = new AttachmentBuilder(buf, { name: 'house.png' });
            const displayName = interaction.member?.displayName || interaction.user.username;
            const content = `> **เเสดงบ้านของคุณ • [** ${displayName} **]**`;

            // อัปเดตค่า house + houseHash แบบ background
            GHome.updateOne(
                { guild: interaction.guild.id, user: interaction.user.id },
                { $set: { house: result.url, houseHash: newHash } }
            ).catch(() => {});

            return interaction.editReply({ content, files: [att] });
        } catch (e) {
            return interaction.editReply({ content: "ไม่สามารถเรนเดอร์บ้านได้ กรุณาลอง /house fix หรือ /house edit อีกครั้ง" });
        }
    }
}
