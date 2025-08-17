const { EmbedBuilder, ActionRowBuilder, StringSelectMenuBuilder, AttachmentBuilder, StringSelectMenuOptionBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require("discord.js");
const Canvas = require("@napi-rs/canvas");

// Pet deps
const GPet = require("../../settings/models/pet.js");
const GProfile = require("../../settings/models/profile.js");
const GInv = require("../../settings/models/inventory.js");
const GFish = require("../../settings/models/fishing.js");
const { pet } = require("../../settings/pet.js");
const FishShop = require("../../structures/shop/fishing.js");

// House deps (reuse existing flows)
const { shopFurniture } = require("../../structures/shop/furniture.js");
const { shopWallpaper, selectSide } = require("../../structures/shop/wallpaper.js");
const { shopFloor } = require("../../structures/shop/floor.js");
const { shopFood } = require("../../structures/shop/food.js");

// Idle GIF mapping for pets
const IDLE_GIF_BY_TYPE = {
	cat: 'https://cdn.kitsxkorn.xyz/cat-idle.gif',
	dog: 'https://cdn.kitsxkorn.xyz/dog-idle.gif',
};
function resolveIdleGifUrl(petType) {
	return IDLE_GIF_BY_TYPE[String(petType || '').toLowerCase()] || '';
}

// แสดงได้สูงสุด 6 รายการต่อหน้า
const PAGE_SIZE = 6;

module.exports = {
	name: ["shop"],
	description: "Unified shop for house/pet/fish.",
	category: "Shop",
	run: async (client, interaction) => {
		await interaction.deferReply({ ephemeral: false });
		const msg = await interaction.editReply("Loading shop...");

		// หน้าหลัก: เลือกหมวดใหญ่
		await renderRoot(client, interaction, msg);
	}
}

async function renderRoot(client, interaction, msg) {
	const topRow = new ActionRowBuilder().addComponents(
		new StringSelectMenuBuilder()
			.setCustomId("shop_root")
			.setPlaceholder("เลือกหมวดหมู่ร้านค้า")
			.setMinValues(1).setMaxValues(1)
			.addOptions(
				{ label: "Pet Shop", value: "pet", description: "ซื้อสัตว์เลี้ยง" },
				{ label: "House Shop", value: "house", description: "เฟอร์นิเจอร์ / วอลล์เปเปอร์ / พื้น / อาหาร" },
				{ label: "Fish Shop", value: "fish", description: "อุปกรณ์ตกปลา / เหยื่อ / ถัง" },
			)
	);

	// ภาพหัวร้านค้ารวม
	try {
		const canvas = Canvas.createCanvas(450, 300);
		const ctx = canvas.getContext("2d");
		try {
			const bg = await Canvas.loadImage("./assests/shop/select.png");
			ctx.drawImage(bg, 0, 0, canvas.width, canvas.height);
		} catch (_) {
			ctx.fillStyle = "#1f2937"; ctx.fillRect(0,0,450,300);
		}
		const attc = new AttachmentBuilder(await canvas.encode("png"), { name: `shop_root.png` });
		const embed = new EmbedBuilder().setImage("attachment://shop_root.png").setColor(client.color)
			.setTitle("Shop")
			.setDescription("เลือกร้านค้าที่ต้องการจากเมนูด้านล่าง");
		await msg.edit({ content: " ", embeds: [embed], components: [topRow], files: [attc] });
	} catch {
		await msg.edit({ content: "เลือกหมวดหมู่ร้านค้าจากเมนูด้านล่าง", components: [topRow], files: [] });
	}

	const filter = (m) => m.user.id === interaction.user.id;
	const collector = msg.createMessageComponentCollector({ filter, time: 5 * 60 * 1000 });
	const nonOwnerCollector_root = msg.createMessageComponentCollector({ filter: (x) => x.user.id !== interaction.user.id, time: 5 * 60 * 1000 });
	nonOwnerCollector_root.on('collect', async (i) => { try { await i.reply({ content: "เมนูนี้สำหรับผู้ที่เรียกคำสั่งเท่านั้น", flags: MessageFlags.Ephemeral }); } catch {} });

	collector.on('collect', async (menu) => {
		try {
			if (menu.isStringSelectMenu() && menu.customId === 'shop_root') {
				await safeDeferUpdate(menu);
				const [choice] = menu.values;
				if (choice === 'pet') { try { nonOwnerCollector_root.stop(); } catch {} collector.stop(); return openPetShop(client, interaction, msg); }
				if (choice === 'house') { try { nonOwnerCollector_root.stop(); } catch {} collector.stop(); return openHouseRoot(client, interaction, msg); }
				if (choice === 'fish') { try { nonOwnerCollector_root.stop(); } catch {} collector.stop(); return openFishRoot(client, interaction, msg); }
			}
		} catch (e) { console.error("/shop handler error:", e); }
	});

	collector.on('end', async (collected, reason) => {
		if (reason === 'time') {
			try {
				const timed = new EmbedBuilder().setColor(client.color).setDescription("เวลาหมดแล้ว");
				await msg.edit({ embeds: [timed], components: [], files: [] });
			} catch {}
		}
		try { nonOwnerCollector_root.stop(); } catch {}
	});
}

async function openHouseRoot(client, interaction, msg) {
	const row = new ActionRowBuilder().addComponents(
		new StringSelectMenuBuilder()
			.setCustomId("shop_house")
			.setPlaceholder("เลือกหมวด House")
			.setMinValues(1).setMaxValues(1)
			.addOptions(
				{ label: "Furniture", value: "fur", description: "เฟอร์นิเจอร์" },
				{ label: "Wallpaper", value: "wall", description: "วอลล์เปเปอร์" },
				{ label: "Floor", value: "floor", description: "พื้น" },
				{ label: "Food", value: "food", description: "อาหารสัตว์เลี้ยง/ตกแต่ง" },
			)
	);
	const backRow = new ActionRowBuilder().addComponents(
		new ButtonBuilder().setCustomId("shop_back_root").setLabel("ย้อนกลับ").setStyle(ButtonStyle.Secondary)
	);
	// แสดงหน้าหมวด House
	try {
		const canvas = Canvas.createCanvas(450, 300);
		const ctx = canvas.getContext("2d");
		try {
			const bg = await Canvas.loadImage("./assests/shop/select.png");
			ctx.drawImage(bg, 0, 0, canvas.width, canvas.height);
		} catch (_) { ctx.fillStyle = "#111827"; ctx.fillRect(0,0,450,300); }
		const attc = new AttachmentBuilder(await canvas.encode("png"), { name: `house_root.png` });
		const embed = new EmbedBuilder().setImage("attachment://house_root.png").setColor(client.color)
			.setTitle("House Shop")
			.setDescription("เลือกหมวดย่อยของบ้านได้จากเมนู");
		await msg.edit({ content: " ", embeds: [embed], components: [row, backRow], files: [attc] });
	} catch {
		await msg.edit({ content: "เลือกหมวดย่อยของบ้านได้จากเมนู", components: [row, backRow], files: [] });
	}

	const filter = (m) => m.user.id === interaction.user.id;
	const collector = msg.createMessageComponentCollector({ filter, time: 5 * 60 * 1000 });
	const nonOwnerCollector_house = msg.createMessageComponentCollector({ filter: (x) => x.user.id !== interaction.user.id, time: 5 * 60 * 1000 });
	nonOwnerCollector_house.on('collect', async (i) => { try { await i.reply({ content: "เมนูนี้สำหรับผู้ที่เรียกคำสั่งเท่านั้น", flags: MessageFlags.Ephemeral }); } catch {} });
	collector.on('collect', async (menu) => {
		try {
			if (menu.isStringSelectMenu() && menu.customId === 'shop_house') {
				await safeDeferUpdate(menu);
				const [kind] = menu.values;
				if (kind === 'fur') { try { nonOwnerCollector_house.stop(); } catch {} shopFurniture(client, interaction, msg); collector.stop(); return; }
				if (kind === 'wall') { try { nonOwnerCollector_house.stop(); } catch {} selectSide(client, interaction, msg); collector.stop(); return; }
				if (kind === 'floor') { try { nonOwnerCollector_house.stop(); } catch {} shopFloor(client, interaction, msg); collector.stop(); return; }
				if (kind === 'food') { try { nonOwnerCollector_house.stop(); } catch {} shopFood(client, interaction, msg); collector.stop(); return; }
			}
			if (menu.isButton() && menu.customId === 'shop_back_root') {
				await safeDeferUpdate(menu);
				collector.stop();
				try { nonOwnerCollector_house.stop(); } catch {}
				return renderRoot(client, interaction, msg);
			}
		} catch (e) { console.error("openHouseRoot error:", e); }
	});
	collector.on('end', async (collected, reason) => {
		if (reason === 'time') {
			try { const timed = new EmbedBuilder().setColor(client.color).setDescription("เวลาหมดแล้ว"); await msg.edit({ embeds: [timed], components: [], files: [] }); } catch {}
		}
		try { nonOwnerCollector_house.stop(); } catch {}
	});
}

async function openFishRoot(client, interaction, msg) {
	const row = new ActionRowBuilder().addComponents(
		new StringSelectMenuBuilder()
			.setCustomId("shop_fish")
			.setPlaceholder("เลือกหมวด Fish")
			.setMinValues(1).setMaxValues(1)
			.addOptions(
				{ label: "Rods", value: "rods", description: "ซื้ออุปกรณ์ตกปลา" },
				{ label: "Baits", value: "baits", description: "ซื้อเหยื่อ" },
				{ label: "Buckets", value: "buckets", description: "ซื้อ/เลือกถัง" },
			)
	);
	const backRow = new ActionRowBuilder().addComponents(
		new ButtonBuilder().setCustomId("shop_back_root").setLabel("ย้อนกลับ").setStyle(ButtonStyle.Secondary)
	);
	try {
		const canvas = Canvas.createCanvas(450, 300);
		const ctx = canvas.getContext("2d");
		try { const bg = await Canvas.loadImage("./assests/shop/select.png"); ctx.drawImage(bg, 0, 0, canvas.width, canvas.height); }
		catch (_) { ctx.fillStyle = "#062136"; ctx.fillRect(0,0,450,300); }
		const attc = new AttachmentBuilder(await canvas.encode("png"), { name: `fish_root.png` });
		const embed = new EmbedBuilder().setImage("attachment://fish_root.png").setColor(client.color)
			.setTitle("Fish Shop")
			.setDescription("เลือกหมวดย่อยของการตกปลา");
		await msg.edit({ content: " ", embeds: [embed], components: [row, backRow], files: [attc] });
	} catch {
		await msg.edit({ content: "เลือกหมวดย่อยของการตกปลา", components: [row, backRow], files: [] });
	}
	const filter = (m) => m.user.id === interaction.user.id;
	const collector = msg.createMessageComponentCollector({ filter, time: 5 * 60 * 1000 });
	const nonOwnerCollector_fish = msg.createMessageComponentCollector({ filter: (x) => x.user.id !== interaction.user.id, time: 5 * 60 * 1000 });
	nonOwnerCollector_fish.on('collect', async (i) => { try { await i.reply({ content: "เมนูนี้สำหรับผู้ที่เรียกคำสั่งเท่านั้น", flags: MessageFlags.Ephemeral }); } catch {} });
	collector.on('collect', async (menu) => {
		try {
			if (menu.isStringSelectMenu() && menu.customId === 'shop_fish') {
				await safeDeferUpdate(menu);
				const [kind] = menu.values;
				if (kind === 'rods') { try { nonOwnerCollector_fish.stop(); } catch {} return openFishRods(client, interaction, msg, collector); }
				if (kind === 'baits') { try { nonOwnerCollector_fish.stop(); } catch {} return openFishBaits(client, interaction, msg, collector); }
				if (kind === 'buckets') { try { nonOwnerCollector_fish.stop(); } catch {} return openFishBuckets(client, interaction, msg, collector); }
			}
			if (menu.isButton() && menu.customId === 'shop_back_root') {
				await safeDeferUpdate(menu);
				collector.stop();
				try { nonOwnerCollector_fish.stop(); } catch {}
				return renderRoot(client, interaction, msg);
			}
		} catch (e) { console.error("openFishRoot error:", e); }
	});
	collector.on('end', async (collected, reason) => {
		if (reason === 'time') {
			try { const timed = new EmbedBuilder().setColor(client.color).setDescription("เวลาหมดแล้ว"); await msg.edit({ embeds: [timed], components: [], files: [] }); } catch {}
		}
		try { nonOwnerCollector_fish.stop(); } catch {}
	});
}

async function openFishRods(client, interaction, msg, parentCollector) {
	try {
		const profile = await GProfile.findOne({ guild: interaction.guild.id, user: interaction.user.id });
		let fdoc = await GFish.findOne({ guild: interaction.guild.id, user: interaction.user.id });
		if (!fdoc) { fdoc = await GFish.create({ guild: interaction.guild.id, user: interaction.user.id, rods: [], baits: [], bucket: [], selectedRodId: 'hand', locationId: 'camp_guillermo', bucketCapacity: 10, selectedBucketId: 'wooden_bucket' }); }
		const all = (FishShop.rods || []).map(r => ({ id: r.id, name: r.name, price: r.price, maxDur: r.maxDurability, emoji: r.emoji }));
		let page = 0;
		const totalPages = Math.max(1, Math.ceil(all.length / PAGE_SIZE));
		const back = new ButtonBuilder().setCustomId("shop_back_fish").setLabel("ย้อนกลับ").setStyle(ButtonStyle.Secondary);
		const rowBack = new ActionRowBuilder().addComponents(back);
		const e = new EmbedBuilder().setColor(client.color).setTitle("Fish Shop • Rods").setDescription("เลือก Rod เพื่อซื้อ");
		async function renderRodsPage() {
			const slice = all.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
			let menu = new StringSelectMenuBuilder().setCustomId("fish_buy_rod").setPlaceholder("เลือก Rod เพื่อซื้อ").setMinValues(1).setMaxValues(1);
			if (slice.length === 0) {
				menu = menu.setDisabled(true).addOptions(new StringSelectMenuOptionBuilder().setLabel('ไม่มีสินค้า').setValue('none').setDescription('—'));
			} else {
				menu = menu.setOptions(slice.map(o => new StringSelectMenuOptionBuilder().setLabel(`${o.name} (${o.price})`).setDescription(`MaxDur: ${o.maxDur}`).setValue(o.id).setEmoji(o.emoji || '🎣')));
			}
			const rowMenu = new ActionRowBuilder().addComponents(menu);
			const rowPage = buildPaginationRow(page, totalPages, 'fish_rods');
			await msg.edit({ embeds: [e], components: [rowMenu, rowPage, rowBack], files: [] });
		}
		await renderRodsPage();

		const filter = (m) => m.user.id === interaction.user.id;
		const collector = msg.createMessageComponentCollector({ filter, time: 5 * 60 * 1000 });
		const nonOwnerCollector_rods = msg.createMessageComponentCollector({ filter: (x) => x.user.id !== interaction.user.id, time: 5 * 60 * 1000 });
		nonOwnerCollector_rods.on('collect', async (i) => { try { await i.reply({ content: "เมนูนี้สำหรับผู้ที่เรียกคำสั่งเท่านั้น", flags: MessageFlags.Ephemeral }); } catch {} });
		collector.on('collect', async (i) => {
			try {
				if (i.isButton() && i.customId.startsWith('fish_rods_')) {
					await safeDeferUpdate(i);
					if (i.customId.endsWith('_first')) page = 0;
					if (i.customId.endsWith('_prev')) page = Math.max(0, page - 1);
					if (i.customId.endsWith('_next')) page = Math.min(totalPages - 1, page + 1);
					if (i.customId.endsWith('_last')) page = totalPages - 1;
					await renderRodsPage();
					return;
				}
				if (i.isButton() && i.customId === 'shop_back_fish') {
					await safeDeferUpdate(i);
					collector.stop();
					try { nonOwnerCollector_rods.stop(); } catch {}
					return openFishRoot(client, interaction, msg);
				}
				if (!i.isStringSelectMenu() || i.customId !== 'fish_buy_rod') return;
				await safeDeferUpdate(i);
				const [rodId] = i.values;
				const shopRod = (FishShop.rods || []).find(r => r.id === rodId);
				if (!shopRod) return;
				if ((profile?.money || 0) < shopRod.price) { return i.followUp({ content: `เงินไม่พอ ราคา: ${shopRod.price}`, flags: MessageFlags.Ephemeral }); }
				profile.money -= shopRod.price; await profile.save();
				fdoc.rods = Array.isArray(fdoc.rods) ? fdoc.rods : [];
				fdoc.rods.push({ id: shopRod.id, name: shopRod.name, durability: shopRod.maxDurability, maxDurability: shopRod.maxDurability });
				await fdoc.save();
				const done = new EmbedBuilder().setColor(client.color).setDescription(`ซื้อ ${shopRod.name} สำเร็จ`);
				await msg.edit({ embeds: [done], components: [], files: [] });
				collector.stop(); if (parentCollector) try { parentCollector.stop(); } catch {}
				try { nonOwnerCollector_rods.stop(); } catch {}
			} catch (e) { console.error("fish rods buy error:", e); }
		});
		collector.on('end', async (collected, reason) => { if (reason === 'time') try { const t = new EmbedBuilder().setColor(client.color).setDescription("เวลาหมดแล้ว"); await msg.edit({ embeds: [t], components: [], files: [] }); } catch {} try { nonOwnerCollector_rods.stop(); } catch {} });
	} catch (e) { console.error("openFishRods error:", e); }
}

async function openFishBaits(client, interaction, msg, parentCollector) {
	try {
		const profile = await GProfile.findOne({ guild: interaction.guild.id, user: interaction.user.id });
		let fdoc = await GFish.findOne({ guild: interaction.guild.id, user: interaction.user.id });
		if (!fdoc) { fdoc = await GFish.create({ guild: interaction.guild.id, user: interaction.user.id, rods: [], baits: [], bucket: [], selectedRodId: 'hand', locationId: 'camp_guillermo', bucketCapacity: 10, selectedBucketId: 'wooden_bucket' }); }
		const all = (FishShop.baits || []).map(b => ({ id: b.id, name: b.name, price: b.price, emoji: b.emoji }));
		let page = 0; const totalPages = Math.max(1, Math.ceil(all.length / PAGE_SIZE));
		const back = new ButtonBuilder().setCustomId("shop_back_fish").setLabel("ย้อนกลับ").setStyle(ButtonStyle.Secondary);
		const rowBack = new ActionRowBuilder().addComponents(back);
		const e = new EmbedBuilder().setColor(client.color).setTitle("Fish Shop • Baits").setDescription("เลือก Bait เพื่อซื้อ (เพิ่ม 1 ชิ้น)");
		async function renderBaitsPage() {
			const slice = all.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
			let menu = new StringSelectMenuBuilder().setCustomId("fish_buy_bait").setPlaceholder("เลือก Bait เพื่อซื้อ").setMinValues(1).setMaxValues(1);
			if (slice.length === 0) {
				menu = menu.setDisabled(true).addOptions(new StringSelectMenuOptionBuilder().setLabel('ไม่มีสินค้า').setValue('none').setDescription('—'));
			} else {
				menu = menu.setOptions(slice.map(o => new StringSelectMenuOptionBuilder().setLabel(`${o.name} (${o.price})`).setValue(o.id).setEmoji(o.emoji || '🪱')));
			}
			const rowMenu = new ActionRowBuilder().addComponents(menu);
			const rowPage = buildPaginationRow(page, totalPages, 'fish_baits');
			await msg.edit({ embeds: [e], components: [rowMenu, rowPage, rowBack], files: [] });
		}
		await renderBaitsPage();
		const filter = (m) => m.user.id === interaction.user.id;
		const collector = msg.createMessageComponentCollector({ filter, time: 5 * 60 * 1000 });
		const nonOwnerCollector_baits = msg.createMessageComponentCollector({ filter: (x) => x.user.id !== interaction.user.id, time: 5 * 60 * 1000 });
		nonOwnerCollector_baits.on('collect', async (i) => { try { await i.reply({ content: "เมนูนี้สำหรับผู้ที่เรียกคำสั่งเท่านั้น", flags: MessageFlags.Ephemeral }); } catch {} });
		collector.on('collect', async (i) => {
			try {
				if (i.isButton() && i.customId.startsWith('fish_baits_')) {
					await safeDeferUpdate(i);
					if (i.customId.endsWith('_first')) page = 0;
					if (i.customId.endsWith('_prev')) page = Math.max(0, page - 1);
					if (i.customId.endsWith('_next')) page = Math.min(totalPages - 1, page + 1);
					if (i.customId.endsWith('_last')) page = totalPages - 1;
					await renderBaitsPage();
					return;
				}
				if (i.isButton() && i.customId === 'shop_back_fish') { await safeDeferUpdate(i); collector.stop(); try { nonOwnerCollector_baits.stop(); } catch {} return openFishRoot(client, interaction, msg); }
				if (!i.isStringSelectMenu() || i.customId !== 'fish_buy_bait') return;
				await safeDeferUpdate(i);
				const [baitId] = i.values;
				const shopBait = (FishShop.baits || []).find(b => b.id === baitId);
				if (!shopBait) return;
				if ((profile?.money || 0) < shopBait.price) { return i.followUp({ content: `เงินไม่พอ ราคา: ${shopBait.price}`, flags: MessageFlags.Ephemeral }); }
				profile.money -= shopBait.price; await profile.save();
				fdoc.baits = Array.isArray(fdoc.baits) ? fdoc.baits : [];
				const idx = fdoc.baits.findIndex(b => b.id === baitId);
				if (idx === -1) fdoc.baits.push({ id: baitId, quantity: 1 }); else fdoc.baits[idx].quantity = (fdoc.baits[idx].quantity || 0) + 1;
				await fdoc.save();
				const done = new EmbedBuilder().setColor(client.color).setDescription(`ซื้อ ${shopBait.name} x1 สำเร็จ`);
				await msg.edit({ embeds: [done], components: [], files: [] });
				collector.stop(); if (parentCollector) try { parentCollector.stop(); } catch {}
				try { nonOwnerCollector_baits.stop(); } catch {}
			} catch (e) { console.error("fish baits buy error:", e); }
		});
		collector.on('end', async (collected, reason) => { if (reason === 'time') try { const t = new EmbedBuilder().setColor(client.color).setDescription("เวลาหมดแล้ว"); await msg.edit({ embeds: [t], components: [], files: [] }); } catch {} try { nonOwnerCollector_baits.stop(); } catch {} });
	} catch (e) { console.error("openFishBaits error:", e); }
}

async function openFishBuckets(client, interaction, msg, parentCollector) {
	try {
		const profile = await GProfile.findOne({ guild: interaction.guild.id, user: interaction.user.id });
		let fdoc = await GFish.findOne({ guild: interaction.guild.id, user: interaction.user.id });
		if (!fdoc) { fdoc = await GFish.create({ guild: interaction.guild.id, user: interaction.user.id, rods: [], baits: [], bucket: [], selectedRodId: 'hand', locationId: 'camp_guillermo', bucketCapacity: 10, selectedBucketId: 'wooden_bucket' }); }
		const all = (FishShop.buckets || []).map(b => ({ id: b.id, name: b.name, price: b.price, capacity: b.capacity, emoji: b.emoji }));
		let page = 0; const totalPages = Math.max(1, Math.ceil(all.length / PAGE_SIZE));
		const back = new ButtonBuilder().setCustomId("shop_back_fish").setLabel("ย้อนกลับ").setStyle(ButtonStyle.Secondary);
		const rowBack = new ActionRowBuilder().addComponents(back);
		const e = new EmbedBuilder().setColor(client.color).setTitle("Fish Shop • Buckets").setDescription("เลือก Bucket เพื่อตั้งค่าเป็นค่าเริ่มต้น (ถ้าราคา > 0 จะหักเงินเพื่อซื้อ)");
		async function renderBucketsPage() {
			const slice = all.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
			let menu = new StringSelectMenuBuilder().setCustomId("fish_buy_bucket").setPlaceholder("เลือก Bucket เพื่อซื้อ/ตั้งค่า").setMinValues(1).setMaxValues(1);
			if (slice.length === 0) {
				menu = menu.setDisabled(true).addOptions(new StringSelectMenuOptionBuilder().setLabel('ไม่มีสินค้า').setValue('none').setDescription('—'));
			} else {
				menu = menu.setOptions(slice.map(o => new StringSelectMenuOptionBuilder().setLabel(`${o.name} (${o.price})`).setDescription(`ความจุ ${o.capacity}`).setValue(o.id).setEmoji(o.emoji || '🪣')));
			}
			const rowMenu = new ActionRowBuilder().addComponents(menu);
			const rowPage = buildPaginationRow(page, totalPages, 'fish_buckets');
			await msg.edit({ embeds: [e], components: [rowMenu, rowPage, rowBack], files: [] });
		}
		await renderBucketsPage();
		const filter = (m) => m.user.id === interaction.user.id;
		const collector = msg.createMessageComponentCollector({ filter, time: 5 * 60 * 1000 });
		const nonOwnerCollector_buckets = msg.createMessageComponentCollector({ filter: (x) => x.user.id !== interaction.user.id, time: 5 * 60 * 1000 });
		nonOwnerCollector_buckets.on('collect', async (i) => { try { await i.reply({ content: "เมนูนี้สำหรับผู้ที่เรียกคำสั่งเท่านั้น", flags: MessageFlags.Ephemeral }); } catch {} });
		collector.on('collect', async (i) => {
			try {
				if (i.isButton() && i.customId.startsWith('fish_buckets_')) {
					await safeDeferUpdate(i);
					if (i.customId.endsWith('_first')) page = 0;
					if (i.customId.endsWith('_prev')) page = Math.max(0, page - 1);
					if (i.customId.endsWith('_next')) page = Math.min(totalPages - 1, page + 1);
					if (i.customId.endsWith('_last')) page = totalPages - 1;
					await renderBucketsPage();
					return;
				}
				if (i.isButton() && i.customId === 'shop_back_fish') { await safeDeferUpdate(i); collector.stop(); try { nonOwnerCollector_buckets.stop(); } catch {} return openFishRoot(client, interaction, msg); }
				if (!i.isStringSelectMenu() || i.customId !== 'fish_buy_bucket') return;
				await safeDeferUpdate(i);
				const [bucketId] = i.values;
				const shopBucket = (FishShop.buckets || []).find(b => b.id === bucketId);
				if (!shopBucket) return;
				if (shopBucket.price > 0 && (profile?.money || 0) < shopBucket.price) { return i.followUp({ content: `เงินไม่พอ ราคา: ${shopBucket.price}`, flags: MessageFlags.Ephemeral }); }
				if (shopBucket.price > 0) { profile.money -= shopBucket.price; await profile.save(); }
				fdoc.selectedBucketId = shopBucket.id; fdoc.bucketCapacity = shopBucket.capacity; await fdoc.save();
				const done = new EmbedBuilder().setColor(client.color).setDescription(`ตั้งค่า Bucket เป็น ${shopBucket.name} สำเร็จ (ความจุ ${shopBucket.capacity})`);
				await msg.edit({ embeds: [done], components: [], files: [] });
				collector.stop(); if (parentCollector) try { parentCollector.stop(); } catch {}
				try { nonOwnerCollector_buckets.stop(); } catch {}
			} catch (e) { console.error("fish buckets buy error:", e); }
		});
		collector.on('end', async (collected, reason) => { if (reason === 'time') try { const t = new EmbedBuilder().setColor(client.color).setDescription("เวลาหมดแล้ว"); await msg.edit({ embeds: [t], components: [], files: [] }); } catch {} try { nonOwnerCollector_buckets.stop(); } catch {} });
	} catch (e) { console.error("openFishBuckets error:", e); }
}

async function openPetShop(client, interaction, msg) {
	try {
		const pets = await GPet.findOne({ guild: interaction.guild.id, user: interaction.user.id });
		if (pets) {
			const e = new EmbedBuilder().setColor(client.color).setDescription("คุณมีสัตว์เลี้ยงอยู่แล้ว");
			await msg.edit({ embeds: [e], components: [], files: [] });
			return;
		}
		const profile = await GProfile.findOne({ guild: interaction.guild.id, user: interaction.user.id });
		const inv = await GInv.findOne({ guild: interaction.guild.id, user: interaction.user.id });

		const options = Array.from(Object.values(pet));
		let page = 0; const totalPages = Math.max(1, Math.ceil(options.length / PAGE_SIZE));
		function buildPetMenuSlice() {
			const slice = options.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
			let menu = new StringSelectMenuBuilder()
				.setCustomId("shop_pets_unified")
				.setPlaceholder("เลือกสัตว์เลี้ยงเพื่อซื้อ")
				.setMinValues(1).setMaxValues(1)
			if (slice.length === 0) {
				menu = menu.setDisabled(true).addOptions(new StringSelectMenuOptionBuilder().setLabel('ไม่มีสินค้า').setValue('none').setDescription('—'));
			} else {
				menu = menu.setOptions(slice.map(key => new StringSelectMenuOptionBuilder()
					.setLabel(`${toOppositeCase(key.name)} | Cost: ${Commas(key.price)} (Lvl.${key.level})`)
					.setValue(key.type)));
			}
			return menu;
		}

		const canvas = Canvas.createCanvas(450, 300);
		const ctx = canvas.getContext("2d");
		try { const bg = await Canvas.loadImage("./assests/shop/select.png"); ctx.drawImage(bg, 0, 0, canvas.width, canvas.height); }
		catch(_) { ctx.fillStyle = "#0b1020"; ctx.fillRect(0,0,450,300); }
		const attc = new AttachmentBuilder(await canvas.encode("png"), { name: `pet_select.png` })
		const embed = new EmbedBuilder().setImage("attachment://pet_select.png").setColor(client.color).setTitle("Pet Shop");
		async function renderPetPage() {
			const rowMenu = new ActionRowBuilder().addComponents(buildPetMenuSlice());
			const rowPage = buildPaginationRow(page, totalPages, 'pet_shop');
			const rowBack = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("shop_back_root").setLabel("ย้อนกลับ").setStyle(ButtonStyle.Secondary));
			await msg.edit({ content: " ", embeds: [embed], components: [rowMenu, rowPage, rowBack], files: [attc] });
		}
		await renderPetPage();

		const filter = (m) => m.user.id === interaction.user.id;
		const collector = msg.createMessageComponentCollector({ filter, time: 5 * 60 * 1000 });
		const nonOwnerCollector_pet = msg.createMessageComponentCollector({ filter: (x) => x.user.id !== interaction.user.id, time: 5 * 60 * 1000 });
		nonOwnerCollector_pet.on('collect', async (menu) => { try { await menu.reply({ content: "เมนูนี้สำหรับผู้ที่เรียกคำสั่งเท่านั้น", flags: MessageFlags.Ephemeral }); } catch {} });
		collector.on('collect', async (menu) => {
			try {
				if (menu.isButton() && menu.customId.startsWith('pet_shop_')) {
					await safeDeferUpdate(menu);
					if (menu.customId.endsWith('_first')) page = 0;
					if (menu.customId.endsWith('_prev')) page = Math.max(0, page - 1);
					if (menu.customId.endsWith('_next')) page = Math.min(totalPages - 1, page + 1);
					if (menu.customId.endsWith('_last')) page = totalPages - 1;
					await renderPetPage();
					return;
				}
				if (menu.isButton() && menu.customId === 'shop_back_root') { await safeDeferUpdate(menu); collector.stop(); try { nonOwnerCollector_pet.stop(); } catch {} return renderRoot(client, interaction, msg); }
				if (!menu.isStringSelectMenu()) return;
				if (menu.customId !== 'shop_pets_unified') return;
				await safeDeferUpdate(menu);
				const [directory] = menu.values;
				const item = pet.find(x => x.type === directory);
				if (!item) return;
				if ((profile?.money || 0) < item.price) { return menu.followUp({ content: `เงินไม่พอ ราคา: ${item.price}`, flags: MessageFlags.Ephemeral }); }
				if ((profile?.level || 0) < item.level) { return menu.followUp({ content: `เลเวลที่ต้องการ: ${item.level}`, flags: MessageFlags.Ephemeral }); }
				profile.money -= item.price;
				const idleGifUrl = resolveIdleGifUrl(item.type);
				const petnew = new GPet({
					guild: interaction.guild.id,
					user: interaction.user.id,
					type: item.type,
					name: item.name,
					price: item.price,
					level: item.level,
					exp: item.exp,
					nextexp: item.nextexp,
					health: item.health,
					hungry: item.hungry,
					id: generateID(),
					spriteGifUrl: idleGifUrl
				});
				await profile.save(); await inv?.save(); await petnew.save();
				const done = new EmbedBuilder().setColor(client.color).setDescription(`ซื้อ ${item.name} สำเร็จ`);
				await msg.edit({ embeds: [done], components: [], files: [] });
				collector.stop();
				try { nonOwnerCollector_pet.stop(); } catch {}
			} catch (e) { console.error("pet buy error:", e); }
		});
		collector.on('end', async (collected, reason) => {
			if (reason === 'time') { try { const timed = new EmbedBuilder().setColor(client.color).setDescription("เวลาหมดแล้ว"); await msg.edit({ embeds: [timed], components: [], files: [] }); } catch {} }
			try { nonOwnerCollector_pet.stop(); } catch {}
		});
	} catch (e) {
		console.error("openPetShop error:", e);
		try { await msg.edit({ content: "เกิดข้อผิดพลาด", components: [], files: [] }); } catch {}
	}
}

function buildPaginationRow(page, totalPages, baseId) {
	const first = new ButtonBuilder().setCustomId(`${baseId}_first`).setLabel('⏮').setStyle(ButtonStyle.Primary).setDisabled(page <= 0);
	const prev = new ButtonBuilder().setCustomId(`${baseId}_prev`).setLabel('◀').setStyle(ButtonStyle.Primary).setDisabled(page <= 0);
	const label = new ButtonBuilder().setCustomId(`${baseId}_label`).setLabel(`${page + 1} / ${totalPages}`).setStyle(ButtonStyle.Secondary).setDisabled(true);
	const next = new ButtonBuilder().setCustomId(`${baseId}_next`).setLabel('▶').setStyle(ButtonStyle.Primary).setDisabled(page >= totalPages - 1);
	const last = new ButtonBuilder().setCustomId(`${baseId}_last`).setLabel('⏭').setStyle(ButtonStyle.Primary).setDisabled(page >= totalPages - 1);
	return new ActionRowBuilder().addComponents(first, prev, label, next, last);
}

function Commas(x) { return x.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ","); }
function toOppositeCase(char) { return char.charAt(0).toUpperCase() + char.slice(1); }
const crypto = require('crypto');
function generateID() { return crypto.randomBytes(16).toString('base64'); }

async function safeDeferUpdate(i) {
	try {
		if (!i.deferred && !i.replied) {
			await i.deferUpdate();
		}
	} catch (_) { /* ignore Unknown interaction */ }
} 