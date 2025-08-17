const { EmbedBuilder, ActionRowBuilder, StringSelectMenuBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder, MessageFlags } = require("discord.js");
const { selectFurniture } = require("../../structures/select/furniture.js");
const { selectFloor } = require("../../structures/select/floor.js");
const Canvas = require("@napi-rs/canvas");
const GHome = require("../../settings/models/house.js");
const GInv = require("../../settings/models/inventory.js");
const { selectWallSide } = require("../../structures/select/wallpaper.js");
const { imageCache } = require("../../structures/utils/imageCache.js");
const defaults = require("../../settings/default.js");
const { getRenderQueue } = require("../../structures/services/renderQueueSingleton");
const { fetchBuffer } = require("../../structures/services/discordUpload");
const { buildHouseLayers } = require("../../structures/services/layout");
const { stableHash } = require("../../structures/utils/hash");
const mongoose = require("mongoose");
const { withLock } = require("../../structures/utils/locks");
const { shouldThrottle } = require("../../structures/utils/throttle");

function generateID() {
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    let id = "";
    for (let i = 0; i < 12; i++) id += chars[Math.floor(Math.random() * chars.length)];
    return id;
}

function findItemDefByName(name) {
    let item = defaults.furniture.find(x => x.name === name);
    if (item) return { ...item };
    item = defaults.wallpaper.find(x => x.name === name);
    if (item) return { ...item };
    item = defaults.floor.find(x => x.name === name);
    if (item) return { ...item };
    return null;
}

async function returnItemToInventory(inv, name, hintType) {
    const def = findItemDefByName(name) || { name, type: hintType, price: 0, level: 1 };
    const payload = { name: def.name, type: def.type, price: def.price || 0, level: def.level || 1, id: generateID() };
    if (def.type === 'furniture') payload.area = def.area || 1;
    if (def.type === 'wallpaper') payload.side = def.side || undefined;
    if (def.emoji) payload.emoji = def.emoji;
    inv.item.push(payload);
}

function buildRemoveOptions(home) {
    const opts = [];
    const rows = ['A','B','C','D'];
    for (const r of rows) {
        for (let c = 1; c <= 4; c++) {
            const itemName = home[`${r}_DATA`][`${r}${c}I`];
            if (!itemName) continue; // เฉพาะช่องต้นทาง (มีชื่อของ)
            const def = findItemDefByName(itemName);
            let label;
            if (def && def.area === 2 && c < 4) {
                label = `${r}${c}-${r}${c+1} • ${itemName}`;
            } else {
                label = `${r}${c} • ${itemName}`;
            }
            opts.push({ label: `ถอด ${label}`, value: `rm:${r}${c}` });
        }
    }
    const sides = [['L','ซ้าย'], ['R','ขวา']];
    for (const [s, sideName] of sides) {
        for (let i = 1; i <= 4; i++) {
            const itemName = home.WALL_DATA[`${s}${i}I`];
            if (!itemName) continue;
            const label = `${s}${i} • ${itemName}`;
            opts.push({ label: `ถอดวอลเปเปอร์ด้าน${sideName} ${label}`, value: `rm:${s}${i}` });
        }
    }
    if (home.FLOOR_DATA?.FLOORI) {
        const name = home.FLOOR_DATA.FLOORI;
        opts.push({ label: `ถอดพื้น • ${name}`, value: `rm:FLOOR` });
    }
    opts.push({ label: 'ถอดทั้งหมด', value: 'rm:ALL' });
    return opts.slice(0, 25);
}

async function removeFurnitureSlot(home, inv, row, col) {
    const keyFlag = `${row}${col}`;
    const keyItem = `${row}${col}I`;
    let itemName = home[`${row}_DATA`][keyItem];
    if (!itemName) {
        const leftCol = Math.max(1, col - 1);
        const leftItem = home[`${row}_DATA`][`${row}${leftCol}I`];
        if (leftItem && home[`${row}_DATA`][`${row}${leftCol}`]) {
            itemName = leftItem;
        }
    }
    if (!itemName) return false;
    const def = findItemDefByName(itemName);
    await returnItemToInventory(inv, itemName, 'furniture');
    const area = (def && def.area) || 1;
    if (area === 2) {
        if (home[`${row}_DATA`][`${row}${col}I`] === itemName && col < 4) {
            home[`${row}_DATA`][`${row}${col}`] = false;
            home[`${row}_DATA`][`${row}${col}I`] = "";
            home[`${row}_DATA`][`${row}${col+1}`] = false;
            if (home[`${row}_DATA`][`${row}${col+1}I`] === itemName) home[`${row}_DATA`][`${row}${col+1}I`] = "";
        } else {
            const origin = Math.max(1, col - 1);
            home[`${row}_DATA`][`${row}${origin}`] = false;
            home[`${row}_DATA`][`${row}${origin}I`] = "";
            home[`${row}_DATA`][`${row}${origin+1}`] = false;
            if (home[`${row}_DATA`][`${row}${origin+1}I`] === itemName) home[`${row}_DATA`][`${row}${origin+1}I`] = "";
        }
    } else {
        home[`${row}_DATA`][keyFlag] = false;
        home[`${row}_DATA`][keyItem] = "";
    }
    return true;
}

async function removeWallpaperSlot(home, inv, side, idx) {
    const keyF = `${side}${idx}`;
    const keyI = `${side}${idx}I`;
    const name = home.WALL_DATA[keyI];
    if (!name) return false;
    await returnItemToInventory(inv, name, 'wallpaper');
    home.WALL_DATA[keyF] = false;
    home.WALL_DATA[keyI] = "";
    return true;
}

async function removeFloor(home, inv) {
    const name = home.FLOOR_DATA?.FLOORI;
    if (!name) return false;
    await returnItemToInventory(inv, name, 'floor');
    home.FLOOR_DATA.FLOOR = false;
    home.FLOOR_DATA.FLOORI = "";
    return true;
}

module.exports = {
    name: ["house", "edit"],
    description: "แก้ไขบ้านของฉัน",
    category: "House",
    run: async (client, interaction) => {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const msg = await interaction.editReply("กำลังโหลด โปรดรอสักครู่...");

        try {
            const canvas = Canvas.createCanvas(300, 300);
            const ctx = canvas.getContext("2d");

            const home = await GHome.findOne({ guild: interaction.guild.id, user: interaction.user.id });

            const homeedit = await imageCache.getImage("./assests/modify.png");
            if (homeedit) {
                ctx.drawImage(homeedit, 0, 0, canvas.width, canvas.height);
            } else {
                return interaction.editReply({ content: "❌ ไม่สามารถโหลดรูปภาพได้ กรุณาลองใหม่", embeds: [], components: [] });
            }

            const homeatt = new AttachmentBuilder(await canvas.encode("png"), { name: "modify.png" });

            const embed = new EmbedBuilder()
                .setDescription(`แก้ไขบ้านของ: ${interaction.user}`)
                .addFields(
                    { name: "1️⃣ เฟอร์นิเจอร์", value: "วาง/ถอดเฟอร์นิเจอร์ในห้องนี้" },
                    { name: "2️⃣ วอลเปเปอร์", value: "วาง/ถอดวอลเปเปอร์ในห้องนี้" },
                    { name: "3️⃣ พื้นห้อง", value: "วาง/ถอดพื้นในห้องนี้" },
                    { name: "4️⃣ ถอดของ", value: "ถอดของตกแต่งทีละตำแหน่งหรือถอดทั้งหมด" }
                )
                .setImage("attachment://modify.png")
                .setColor(client.color);

            const select = new ActionRowBuilder()
                .addComponents(
                    new StringSelectMenuBuilder()
                        .setCustomId("house")
                        .setPlaceholder("เลือกเมนู")
                        .setMaxValues(1)
                        .setMinValues(1)
                        .setOptions([
                            { label: "1️⃣ เฟอร์นิเจอร์", description: "แก้ไขเฟอร์นิเจอร์", value: "fur" },
                            { label: "2️⃣ วอลเปเปอร์", description: "แก้ไขวอลเปเปอร์", value: "wall" },
                            { label: "3️⃣ พื้นห้อง", description: "แก้ไขพื้นห้อง", value: "floor" },
                            { label: "4️⃣ ถอดของ", description: "ถอดของตกแต่ง", value: "remove" },
                        ]),
                );

            const navButtons = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('back_edit').setLabel('ย้อนกลับ').setStyle(ButtonStyle.Secondary).setDisabled(true),
                new ButtonBuilder().setCustomId('close_edit').setLabel('ปิด').setStyle(ButtonStyle.Danger)
            );
            const navButtonsActive = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('back_edit').setLabel('ย้อนกลับ').setStyle(ButtonStyle.Secondary),
                new ButtonBuilder().setCustomId('close_edit').setLabel('ปิด').setStyle(ButtonStyle.Danger)
            );

            await interaction.editReply({ content: " ", embeds: [embed], components: [select, navButtons], files: [homeatt] });

            let filter = (m) => m.user.id === interaction.user.id;
            let collector = await msg.createMessageComponentCollector({ filter, time: 180000 });

            collector.on('collect', async (menu) => {
                if(menu.isStringSelectMenu()) {
                    if(menu.customId === "house") {
                        await menu.deferUpdate();
                        let [directory] = menu.values;

                        if (directory === "fur") {
                            selectFurniture(client, interaction, msg);
                            collector.stop();
                        } else if (directory === "wall") {
                            selectWallSide(client, interaction, msg);
                            collector.stop();
                        } else if (directory === "floor") {
                            selectFloor(client, interaction, msg);
                            collector.stop();
                        } else if (directory === "remove") {
                            const homeCurrent = await GHome.findOne({ guild: interaction.guild.id, user: interaction.user.id }).lean();
                            const options = buildRemoveOptions(homeCurrent);
                            const selectRemove = new ActionRowBuilder().addComponents(
                                new StringSelectMenuBuilder()
                                    .setCustomId('remove_select')
                                    .setPlaceholder('เลือกตำแหน่งที่จะถอด')
                                    .setMaxValues(1)
                                    .setMinValues(1)
                                    .setOptions(options)
                            );
                            let embedsToShow = [];
                            let filesToAttach = [];
                            try {
                                if (homeCurrent.house) {
                                    const buf = await fetchBuffer(homeCurrent.house);
                                    const att = new AttachmentBuilder(buf, { name: 'house.png' });
                                    const houseEmbed = new EmbedBuilder().setTitle('บ้านของคุณตอนนี้').setImage('attachment://house.png').setColor(client.color);
                                    embedsToShow = [houseEmbed];
                                    filesToAttach = [att];
                                } else {
                                    const queue = getRenderQueue();
                                    const payload = {
                                        guild: interaction.guild.id,
                                        user: interaction.user.id,
                                        size: { width: 300, height: 300 },
                                        format: 'png',
                                        layers: buildHouseLayers(homeCurrent),
                                    };
                                    const { jobId } = await queue.enqueue(payload);
                                    const result = await queue.waitForResult(jobId);
                                    const buf = await fetchBuffer(result.url);
                                    const att = new AttachmentBuilder(buf, { name: 'house.png' });
                                    const houseEmbed = new EmbedBuilder().setTitle('บ้านของคุณตอนนี้').setImage('attachment://house.png').setColor(client.color);
                                    embedsToShow = [houseEmbed];
                                    filesToAttach = [att];
                                }
                            } catch (e) {
                                embedsToShow = [embed];
                                filesToAttach = [homeatt];
                            }
                            await interaction.editReply({ content: 'เลือกตำแหน่งที่ต้องการถอด หรือเลือกถอดทั้งหมด', embeds: embedsToShow, components: [selectRemove, navButtonsActive], files: filesToAttach });
                        }
                    } else if (menu.customId === 'remove_select') {
                        await menu.deferUpdate();
                        const [value] = menu.values;
                        // per-user lock + throttle เพื่อกัน spam/ race conditions
                        const lockKey = `house-edit:${interaction.guild.id}:${interaction.user.id}`;
                        if (shouldThrottle(lockKey, parseInt(process.env.HOUSE_EDIT_THROTTLE_MS || '2000'))) {
                            return menu.followUp({ content: '⏳ โปรดลองอีกครั้งในอีกสักครู่', flags: MessageFlags.Ephemeral });
                        }
                        await withLock(lockKey, async () => {
                            const session = await mongoose.startSession();
                            session.startTransaction();
                            try {
                                const inv = await GInv.findOne({ guild: interaction.guild.id, user: interaction.user.id }).session(session);
                                const homeNow = await GHome.findOne({ guild: interaction.guild.id, user: interaction.user.id }).session(session);
                                let removedCount = 0;
                                if (value === 'rm:ALL') {
                                    for (const r of ['A','B','C','D']) {
                                        for (let c = 1; c <= 4; c++) {
                                            const name = homeNow[`${r}_DATA`][`${r}${c}I`];
                                            if (name) {
                                                const ok = await removeFurnitureSlot(homeNow, inv, r, c);
                                                if (ok) removedCount++;
                                            }
                                        }
                                    }
                                    for (const s of ['L','R']) {
                                        for (let i = 1; i <= 4; i++) {
                                            if (homeNow.WALL_DATA[`${s}${i}`] || homeNow.WALL_DATA[`${s}${i}I`]) {
                                                const ok = await removeWallpaperSlot(homeNow, inv, s, i);
                                                if (ok) removedCount++;
                                            }
                                        }
                                    }
                                    if (homeNow.FLOOR_DATA?.FLOOR || homeNow.FLOOR_DATA?.FLOORI) {
                                        const ok = await removeFloor(homeNow, inv);
                                        if (ok) removedCount++;
                                    }
                                } else if (value.startsWith('rm:FLOOR')) {
                                    if (await removeFloor(homeNow, inv)) removedCount++;
                                } else if (value.startsWith('rm:L') || value.startsWith('rm:R')) {
                                    const side = value.split(':')[1][0];
                                    const idx = parseInt(value.split(':')[1].slice(1));
                                    if (await removeWallpaperSlot(homeNow, inv, side, idx)) removedCount++;
                                } else if (value.startsWith('rm:')) {
                                    const pos = value.split(':')[1];
                                    const row = pos[0];
                                    const col = parseInt(pos[1]);
                                    if (await removeFurnitureSlot(homeNow, inv, row, col)) removedCount++;
                                }
                                await inv.save({ session });
                                await homeNow.save({ session });
                                await session.commitTransaction();

                                // เริ่มเรนเดอร์แบบ background + houseHash update แบบ dedup
                                (async () => {
                                    try {
                                        const queue = getRenderQueue();
                                        const plainHome = homeNow.toObject ? homeNow.toObject() : homeNow;
                                        const layers = buildHouseLayers(plainHome);
                                        const newHash = stableHash(layers);
                                        // ถ้า hash เดิมเหมือนเดิมและมีรูปแล้ว ข้ามการ render
                                        if (plainHome.house && plainHome.houseHash && plainHome.houseHash === newHash) return;
                                        const { jobId } = await queue.enqueue({
                                            guild: interaction.guild.id,
                                            user: interaction.user.id,
                                            size: { width: 300, height: 300 },
                                            format: 'png',
                                            layers,
                                        });
                                        const result = await queue.waitForResult(jobId);
                                        await GHome.updateOne(
                                            { guild: interaction.guild.id, user: interaction.user.id },
                                            { $set: { house: result.url, houseHash: newHash } }
                                        );
                                    } catch (_) { /* ignore */ }
                                })();

                                await menu.followUp({ content: removedCount > 0 ? `✅ ถอดของตกแต่งแล้ว ${removedCount} รายการ และคืนเข้าคลังเรียบร้อย` : 'ℹ️ ไม่มีของให้ถอดในตำแหน่งที่เลือก', flags: MessageFlags.Ephemeral });
                            } catch (err) {
                                try { await session.abortTransaction(); } catch (_) {}
                                throw err;
                            } finally {
                                session.endSession();
                            }
                        });
                    }
                } else if(menu.isButton()) {
                    if (menu.customId === 'back_edit') {
                        await menu.deferUpdate();
                        await interaction.editReply({ content: ' ', embeds: [embed], components: [select, navButtons], files: [homeatt] });
                    } else if (menu.customId === 'close_edit') {
                        await menu.deferUpdate();
                        await interaction.editReply({ content: 'ปิดการแก้ไขแล้ว', embeds: [], components: [], files: [] });
                        collector.stop();
                    }
                }
            });

            collector.on('end', async (collected, reason) => {
                if(reason === 'time') {
                    const timed = new EmbedBuilder()
                        .setDescription(`⏰ หมดเวลาแล้ว!`)
                        .setColor(client.color);

                    await interaction.editReply({ embeds: [timed], components: [], files: [] });
                }
            });

        } catch (error) {
            console.error('Error in HouseEdit:', error);
            await interaction.editReply({ 
                content: "❌ เกิดข้อผิดพลาด กรุณาลองใหม่ในภายหลัง", 
                embeds: [], 
                components: [], 
                files: [] 
            });
        }
    }
}

module.exports.returnToRoot = async function returnToRoot(client, interaction, msg) {
    try {
        const canvas = Canvas.createCanvas(300, 300);
        const ctx = canvas.getContext("2d");
        const home = await GHome.findOne({ guild: interaction.guild.id, user: interaction.user.id });
        const homeedit = await imageCache.getImage("./assests/modify.png");
        if (!homeedit) {
            return interaction.editReply({ content: "❌ ไม่สามารถโหลดรูปภาพได้ กรุณาลองใหม่", embeds: [], components: [] });
        }
        ctx.drawImage(homeedit, 0, 0, canvas.width, canvas.height);
        const homeatt = new AttachmentBuilder(await canvas.encode("png"), { name: "modify.png" });

        const embed = new EmbedBuilder()
            .setDescription(`แก้ไขบ้านของ: ${interaction.user}`)
            .addFields(
                { name: "1️⃣ เฟอร์นิเจอร์", value: "วาง/ถอดเฟอร์นิเจอร์ในห้องนี้" },
                { name: "2️⃣ วอลเปเปอร์", value: "วาง/ถอดวอลเปเปอร์ในห้องนี้" },
                { name: "3️⃣ พื้นห้อง", value: "วาง/ถอดพื้นในห้องนี้" },
                { name: "4️⃣ ถอดของ", value: "ถอดของตกแต่งทีละตำแหน่งหรือถอดทั้งหมด" }
            )
            .setImage("attachment://modify.png")
            .setColor(client.color);

        const select = new ActionRowBuilder().addComponents(
            new StringSelectMenuBuilder()
                .setCustomId("house")
                .setPlaceholder("เลือกเมนู")
                .setMaxValues(1)
                .setMinValues(1)
                .setOptions([
                    { label: "1️⃣ เฟอร์นิเจอร์", description: "แก้ไขเฟอร์นิเจอร์", value: "fur" },
                    { label: "2️⃣ วอลเปเปอร์", description: "แก้ไขวอลเปเปอร์", value: "wall" },
                    { label: "3️⃣ พื้นห้อง", description: "แก้ไขพื้นห้อง", value: "floor" },
                    { label: "4️⃣ ถอดของ", description: "ถอดของตกแต่ง", value: "remove" },
                ])
        );
        const navButtons = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('back_edit').setLabel('ย้อนกลับ').setStyle(ButtonStyle.Secondary).setDisabled(true),
            new ButtonBuilder().setCustomId('close_edit').setLabel('ปิด').setStyle(ButtonStyle.Danger)
        );

        await interaction.editReply({ content: " ", embeds: [embed], components: [select, navButtons], files: [homeatt] });

        let filter = (m) => m.user.id === interaction.user.id;
        let collector = await msg.createMessageComponentCollector({ filter, time: 180000 });
        collector.on('collect', async (menu) => {
            if(menu.isStringSelectMenu()) {
                if(menu.customId === "house") {
                    await menu.deferUpdate();
                    let [directory] = menu.values;
                    if (directory === "fur") {
                        const { selectFurniture } = require("../../structures/select/furniture.js");
                        selectFurniture(client, interaction, msg);
                        collector.stop();
                    } else if (directory === "wall") {
                        const { selectWallSide } = require("../../structures/select/wallpaper.js");
                        selectWallSide(client, interaction, msg);
                        collector.stop();
                    } else if (directory === "floor") {
                        const { selectFloor } = require("../../structures/select/floor.js");
                        selectFloor(client, interaction, msg);
                        collector.stop();
                    } else if (directory === "remove") {
                        const homeCurrent = await GHome.findOne({ guild: interaction.guild.id, user: interaction.user.id }).lean();
                        const options = buildRemoveOptions(homeCurrent);
                        const selectRemove = new ActionRowBuilder().addComponents(
                            new StringSelectMenuBuilder()
                                .setCustomId('remove_select')
                                .setPlaceholder('เลือกตำแหน่งที่จะถอด')
                                .setMaxValues(1)
                                .setMinValues(1)
                                .setOptions(options)
                        );
                        let embedsToShow = [];
                        let filesToAttach = [];
                        try {
                            if (homeCurrent.house) {
                                const buf = await fetchBuffer(homeCurrent.house);
                                const att = new AttachmentBuilder(buf, { name: 'house.png' });
                                const houseEmbed = new EmbedBuilder().setTitle('บ้านของคุณตอนนี้').setImage('attachment://house.png').setColor(client.color);
                                embedsToShow = [houseEmbed];
                                filesToAttach = [att];
                            } else {
                                const queue = getRenderQueue();
                                const payload = {
                                    guild: interaction.guild.id,
                                    user: interaction.user.id,
                                    size: { width: 300, height: 300 },
                                    format: 'png',
                                    layers: buildHouseLayers(homeCurrent),
                                };
                                const { jobId } = await queue.enqueue(payload);
                                const result = await queue.waitForResult(jobId);
                                const buf = await fetchBuffer(result.url);
                                const att = new AttachmentBuilder(buf, { name: 'house.png' });
                                const houseEmbed = new EmbedBuilder().setTitle('บ้านของคุณตอนนี้').setImage('attachment://house.png').setColor(client.color);
                                embedsToShow = [houseEmbed];
                                filesToAttach = [att];
                            }
                        } catch (e) {
                            embedsToShow = [embed];
                            filesToAttach = [homeatt];
                        }
                        await interaction.editReply({ content: 'เลือกตำแหน่งที่ต้องการถอด หรือเลือกถอดทั้งหมด', embeds: embedsToShow, components: [selectRemove, navButtons], files: filesToAttach });
                    }
                }
            } else if (menu.isButton()) {
                if (menu.customId === 'close_edit') {
                    await menu.deferUpdate();
                    await interaction.editReply({ content: 'ปิดการแก้ไขแล้ว', embeds: [], components: [], files: [] });
                    collector.stop();
                }
            }
        });
        collector.on('end', async (collected, reason) => {
            if (reason === 'time') {
                const timed = new EmbedBuilder().setDescription('⏰ หมดเวลาแล้ว!').setColor(client.color);
                await interaction.editReply({ embeds: [timed], components: [], files: [] });
            }
        });
    } catch (e) {
        console.error('Error in returnToRoot:', e);
        await interaction.editReply({ content: '❌ เกิดข้อผิดพลาด', embeds: [], components: [] });
    }
}
