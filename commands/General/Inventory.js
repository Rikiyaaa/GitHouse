const { EmbedBuilder, ActionRowBuilder, StringSelectMenuBuilder, ButtonBuilder, ButtonStyle } = require("discord.js");
const GInv = require("../../settings/models/inventory.js");
const GProfile = require("../../settings/models/profile.js");

module.exports = {
    name: ["inventory"], // Base Commands! // Sub Commands!
    description: "Display your all items in inventory.",
    category: "General",
    run: async (client, interaction) => {
        await interaction.deferReply({ ephemeral: false });

        const inv = await GInv.findOne({ guild: interaction.guild.id, user: interaction.user.id });
        const profile = await GProfile.findOne({ guild: interaction.guild.id, user: interaction.user.id });

        if (!inv || !Array.isArray(inv.item)) {
            return interaction.editReply({ content: "ยังไม่มีไอเทมในกระเป๋า" });
        }

        // สรุปรายการแบบรวมของซ้ำ พร้อมนับจำนวนต่อประเภท
        const result = [...inv.item.reduce((mapByKey, item) => {
            const key = JSON.stringify([item.name, item.type]);
            if (!mapByKey.has(key)) mapByKey.set(key, { ...item, count: 0 });
            mapByKey.get(key).count++;
            return mapByKey;
        }, new Map()).values()];

        const sFood = [];
        const sFur = [];
        const sFloor = [];
        const sWall = [];

        for (let i = 0; i < result.length; i++) {
            const type = result[i].type;
            if (type === "furniture") {
                sFur.push(`${toOppositeCase(result[i].name)} (x${result[i].count})`);
            } else if (type === "food") {
                sFood.push(`${toOppositeCase(result[i].name)} (x${result[i].count})`);
            } else if (type === "floor") {
                sFloor.push(`${toOppositeCase(result[i].name)} (x${result[i].count})`);
            } else if (type === "wallpaper") {
                sWall.push(`${toOppositeCase(result[i].name)} (x${result[i].count})`);
            }
        }

        const totalBackpack = `${inv.item.length}/${profile?.inventory ?? 0}`;

        // เมนูเลือกหมวด House / Pet
        const selectRow = new ActionRowBuilder().addComponents([
            new StringSelectMenuBuilder()
                .setCustomId("inv_select")
                .setPlaceholder("เลือกหมวดไอเทมที่จะดู")
                .setMaxValues(1)
                .setMinValues(1)
                .setOptions([
                    { label: "🏠 House Items", description: "ดูไอเทมเกี่ยวกับบ้าน", value: "house" },
                    { label: "🐾 Pet Items", description: "ดูอาหารที่ใช้กับสัตว์เลี้ยง", value: "pet" },
                ])
        ]);

        // ปุ่มปิดหน้า inventory
        const closeRow = new ActionRowBuilder().addComponents([
            new ButtonBuilder()
                .setCustomId("inv_close")
                .setLabel("ปิด")
                .setEmoji("❌")
                .setStyle(ButtonStyle.Danger)
        ]);

        // Embed แรก: ให้ผู้ใช้เลือกหมวด
        const intro = new EmbedBuilder()
            .setAuthor({ name: `${interaction.user.username}'s Inventory`, iconURL: interaction.user.displayAvatarURL() })
            .setThumbnail(interaction.user.displayAvatarURL())
            .setDescription(`Backpack: (${totalBackpack})\nเลือกหมวดจากเมนูด้านล่างเพื่อแสดงรายการ`)
            .setColor(client.color);

        const msg = await interaction.editReply({ embeds: [intro], components: [selectRow, closeRow] });

        const filter = (i) => i.user.id === interaction.user.id && ["inv_select", "inv_close"].includes(i.customId);
        const collector = msg.createMessageComponentCollector({ filter, time: 300000 });

        collector.on("collect", async (menu) => {
            await menu.deferUpdate();

            if (menu.customId === "inv_close") {
                // ปิดคอมโพเนนต์ทั้งหมดและหยุดตัวเก็บ
                try {
                    await msg.edit({ components: [] });
                } catch {}
                collector.stop("closed");
                return;
            }

            const [selected] = menu.values || [];

            if (selected === "house") {
                const embed = new EmbedBuilder()
                    .setAuthor({ name: `${interaction.user.username}'s Inventory • House`, iconURL: interaction.user.displayAvatarURL() })
                    .setThumbnail(interaction.user.displayAvatarURL())
                    .setDescription(`Backpack: (${totalBackpack})`)
                    .addFields(
                        { name: "Wallpaper", value: `${sWall.join("\n") || "No items!"}`, inline: false },
                        { name: "Floor", value: `${sFloor.join("\n") || "No items!"}`, inline: false },
                        { name: "Furniture", value: `${sFur.join("\n") || "No items!"}`, inline: false },
                    )
                    .setColor(client.color);

                await msg.edit({ embeds: [embed], components: [selectRow, closeRow] });
            }

            if (selected === "pet") {
                const embed = new EmbedBuilder()
                    .setAuthor({ name: `${interaction.user.username}'s Inventory • Pet`, iconURL: interaction.user.displayAvatarURL() })
                    .setThumbnail(interaction.user.displayAvatarURL())
                    .setDescription(`Backpack: (${totalBackpack})`)
                    .addFields(
                        { name: "Food", value: `${sFood.join("\n") || "No items!"}`, inline: false },
                    )
                    .setColor(client.color);

                await msg.edit({ embeds: [embed], components: [selectRow, closeRow] });
            }
        });

        collector.on("end", async () => {
            // ปิดการโต้ตอบหลังหมดเวลา โดยคง embed ล่าสุดไว้
            const message = await interaction.fetchReply();
            if (!message.editable) return;
            try {
                await msg.edit({ components: [] });
            } catch {}
        });
    }
}

function toOppositeCase(char) {
    return char.charAt(0).toUpperCase() + char.slice(1);
}