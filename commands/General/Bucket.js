const { ApplicationCommandType, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } = require("discord.js");
const GFish = require("../../settings/models/fishing.js");
const GProfile = require("../../settings/models/profile.js");
const Shop = require("../../structures/shop/fishing.js");
const { buildBar10ByEmojiSet, buildEmojiProgressBar } = require("../../utils/emojiBar.js");
const MONEY = "<a:706219192923455549:1405961034404987023>";

// ใช้แถบ Bucket แบบเดียวกับที่ใช้ในคำสั่ง fish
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
	name: ["bucket"],
	description: "ดูของใน Bucket จากการตกปลา",
	type: ApplicationCommandType.ChatInput,
	options: [],
	run: async (client, interaction) => {
		await interaction.deferReply();
		const doc = await GFish.findOne({ guild: interaction.guild.id, user: interaction.user.id });
		if (!doc) return interaction.editReply({ content: "ยังไม่มีข้อมูลตกปลา" });

		const items = doc.bucket || [];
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

		// โหมด Manage Fish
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

			slice.forEach((f, i) => {
				const idx = start + i;
				menu.addOptions({
					label: `${f.name} (${f.sizeLbs} lbs ${f.sizeIn} in)`.
						slice(0, 100),
					description: `${formatMoney(f.price)}`.
						slice(0, 100),
					value: String(idx),
					default: selectedSet.has(idx),
					emoji: toOptionEmoji(f.emoji || "🐟")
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
				new ButtonBuilder().setCustomId("bucket_manage_back").setLabel("กลับ").setStyle(ButtonStyle.Danger)
			);
		};

		const buildManageEntryRow = () => {
			return new ActionRowBuilder().addComponents(
				new ButtonBuilder().setCustomId("bucket_manage").setLabel("Manage Fish").setStyle(ButtonStyle.Secondary).setDisabled(items.length === 0)
			);
		};

		let page = 0;
		const msg = await interaction.editReply({ embeds: [buildEmbed(page)], components: [ buildNavRow(page), buildManageEntryRow()] });

		const collector = msg.createMessageComponentCollector({ time: 5 * 60 * 1000, filter: i => i.user.id === interaction.user.id });
		// บล็อคการกดจากคนอื่น: ตอบกลับแบบ ephemeral และไม่ทำอะไรกับข้อความหลัก
		const nonOwnerCollector = msg.createMessageComponentCollector({ time: 5 * 60 * 1000, filter: (x) => x.user.id !== interaction.user.id });
		nonOwnerCollector.on("collect", async (x) => {
			await safeEphemeral(x, { content: "เฉพาะผู้ใช้ที่เรียกคำสั่งเท่านั้น" });
		});
		collector.on("collect", async (i) => {
			try {
				// Trigger เข้าโหมดจัดการ
				if (i.customId === "bucket_manage") {
					await i.deferUpdate();
					manageMode = true;
					selectedSet = new Set();
					return i.message.edit({ embeds: [buildEmbed(page)], components: [buildManageMenuRow(page), buildManageActionRow(page), buildNavRow(page)] });
				}

				// กลับจากโหมดจัดการ
				if (i.customId === "bucket_manage_back") {
					await i.deferUpdate();
					manageMode = false;
					selectedSet = new Set();
					return i.message.edit({ embeds: [buildEmbed(page)], components: [buildManageEntryRow(), buildNavRow(page)] });
				}

				// เปลี่ยนหน้า
				if (["bucket_prev", "bucket_next", "bucket_first", "bucket_last"].includes(i.customId)) {
					await i.deferUpdate();
					if (i.customId === "bucket_prev") page = Math.max(0, page - 1);
					if (i.customId === "bucket_next") page = Math.min(totalPages - 1, page + 1);
					if (i.customId === "bucket_first") page = 0;
					if (i.customId === "bucket_last") page = totalPages - 1;
					return i.message.edit({
						embeds: [buildEmbed(page)],
						components: manageMode
							? [buildManageMenuRow(page), buildManageActionRow(page), buildNavRow(page)]
							: [buildManageEntryRow(), buildNavRow(page)]
					});
				}

				// เลือกรายการในเมนู
				if (i.customId === "bucket_select") {
					await i.deferUpdate();
					const { start, slice } = getPageSlice(page);
					const pageIdxs = slice.map((_, j) => start + j);

					// เคลียร์ตัวเลือกของหน้านี้ก่อน แล้วเซ็ตค่าใหม่ตาม i.values
					for (const idx of pageIdxs) selectedSet.delete(idx);
					for (const val of i.values) selectedSet.add(parseInt(val, 10));

					return i.message.edit({ embeds: [buildEmbed(page)], components: [buildManageMenuRow(page), buildManageActionRow(page), buildNavRow(page)] });
				}

				// ปุ่มเลือกทั้งหมดของหน้านี้ (toggle)
				if (i.customId === "bucket_select_all") {
					await i.deferUpdate();
					const { start, slice } = getPageSlice(page);
					const pageIdxs = slice.map((_, j) => start + j);
					const allSelected = pageIdxs.every(idx => selectedSet.has(idx));
					if (allSelected) {
						pageIdxs.forEach(idx => selectedSet.delete(idx));
					} else {
						pageIdxs.forEach(idx => selectedSet.add(idx));
					}
					return i.message.edit({ embeds: [buildEmbed(page)], components: [buildManageMenuRow(page), buildManageActionRow(page), buildNavRow(page)] });
				}

				// ล้างรายการที่เลือก
				if (i.customId === "bucket_clear") {
					await i.deferUpdate();
					selectedSet.clear();
					return i.message.edit({ embeds: [buildEmbed(page)], components: [buildManageMenuRow(page), buildManageActionRow(page), buildNavRow(page)] });
				}

				// ขายรายการที่เลือก
				if (i.customId === "bucket_sell_selected") {
					await i.deferUpdate();
					if (selectedSet.size === 0) {
						return i.followUp({ content: "ยังไม่ได้เลือกรายการ", ephemeral: true });
					}

					const d = await GFish.findOne({ guild: interaction.guild.id, user: interaction.user.id });
					const before = d.bucket || [];
					const selectedIdxs = Array.from(selectedSet).sort((a,b) => a-b);
					const toSell = before.filter((_, idx) => selectedIdxs.includes(idx));
					const remain = before.filter((_, idx) => !selectedIdxs.includes(idx));
					const total = toSell.reduce((a, b) => a + (b.price || 0), 0);
					if (total <= 0 || toSell.length === 0) {
						return i.followUp({ content: "ไม่มีรายการที่ขายได้", ephemeral: true });
					}

					// อัปเดตโปรไฟล์และถัง
					const prof = await GProfile.findOne({ guild: interaction.guild.id, user: interaction.user.id });
					prof.money = (prof.money || 0) + total; await prof.save();
					d.bucket = remain; await d.save();

					// อัปเดต state ในหน่วยความจำ
					items.splice(0, items.length, ...remain);
					selectedSet.clear();
					manageMode = false;
					page = Math.min(page, Math.max(0, Math.ceil(items.length / PAGE_SIZE) - 1));

					const msgE = new EmbedBuilder().setColor(client.color).setDescription(`ขายสำเร็จ ${toSell.length} รายการ ได้เงิน ${formatMoney(total)} ${MONEY}`);
					return i.message.edit({ embeds: [msgE], components: [] });
				}
			} catch (err) {
				console.error("Bucket UI error:", err);
				return i.followUp({ content: "เกิดข้อผิดพลาด", ephemeral: true });
			}
		});
	}
}

// helper สำหรับตอบกลับแบบเงียบ/ephemeral
async function safeDeferUpdate(i) {
	try {
		if (!i.deferred && !i.replied) {
			await i.deferUpdate();
		}
	} catch (_) {}
}

async function safeEphemeral(i, payload) {
	try {
		if (!i.deferred && !i.replied) {
			return await i.reply({ ...payload, ephemeral: true });
		}
		return await i.followUp({ ...payload, ephemeral: true });
	} catch (_) {}
}

// แปลง raw emoji (custom/unicode) ให้ใช้กับ select menu ได้
function toOptionEmoji(raw) {
	if (!raw) return undefined;
	const m = /^<a?:([^:]+):(\d+)>$/.exec(raw);
	if (m) {
		return { id: m[2], name: m[1], animated: raw.startsWith('<a:') };
	}
	return { name: raw };
} 