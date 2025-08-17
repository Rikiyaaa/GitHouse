const { EmbedBuilder, ActionRowBuilder, StringSelectMenuBuilder, AttachmentBuilder, SelectMenuOptionBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } = require("discord.js");
const GPet = require("../../settings/models/pet.js");
const GProfile = require("../../settings/models/profile.js");
const GInv = require("../../settings/models/inventory.js");
const Canvas = require("@napi-rs/canvas");
const { pet } = require("../../settings/pet.js");

// แผนที่ประเภทสัตว์ → ลิงก์ GIF idle บน CDN
const IDLE_GIF_BY_TYPE = {
  cat: 'https://cdn.kitsxkorn.xyz/cat-idle.gif',
  dog: 'https://cdn.kitsxkorn.xyz/dog-idle.gif',
};
function resolveIdleGifUrl(petType) {
  return IDLE_GIF_BY_TYPE[String(petType || '').toLowerCase()] || '';
}

module.exports = {
  name: ["pet", "starter"],
  description: "Choose a free starter pet.",
  category: "Pet",
  run: async (client, interaction) => {
    await interaction.deferReply({ ephemeral: false });
    const msg = await interaction.editReply("Loading please wait...");

    const hasPet = await GPet.findOne({ guild: interaction.guild.id, user: interaction.user.id });
    if (hasPet) return msg.edit("You already have a pet!");

    const object = Object.values(pet);

    const row = new ActionRowBuilder().addComponents([
      new StringSelectMenuBuilder()
        .setCustomId("starter_pets")
        .setPlaceholder(`เลือกสัตว์เริ่มต้นฟรี`)
        .setMaxValues(1)
        .setMinValues(1)
        .setOptions(object.map(key => new SelectMenuOptionBuilder()
          .setLabel(`${toOppositeCase(key.name)} | เลเวลเริ่มต้น ${key.level}`)
          .setValue(key.type)
        ))
    ]);

    const canvas = Canvas.createCanvas(450, 300);
    const ctx = canvas.getContext("2d");
    const shop = await Canvas.loadImage("./assests/shop/select.png");
    ctx.drawImage(shop, 0, 0, canvas.width, canvas.height);
    const attc = new AttachmentBuilder(await canvas.encode("png"), { name: `select.png` })

    const embed = new EmbedBuilder().setImage("attachment://select.png").setColor(client.color);
    await msg.edit({ content: " ", embeds: [embed], components: [row], files: [attc] });

    const filter = (m) => m.user.id === interaction.user.id;
    const collector = await msg.createMessageComponentCollector({ filter, time: 300000 });

    collector.on('collect', async (menu) => {
      if (!menu.isStringSelectMenu()) return;
      if (menu.customId !== "starter_pets") return;

      // ห้าม deferUpdate ก่อน showModal เพราะจะทำให้ interaction ถูกตอบไปแล้ว
      const [directory] = menu.values;
      const item = pet.find(x => x.type === directory);
      if (!item) return menu.followUp({ content: 'ไม่พบชนิดสัตว์นี้', ephemeral: true });

      // เปิดโมดอล ตั้งชื่อเล่น
      const modal = new ModalBuilder().setCustomId('pet_starter_modal').setTitle('ตั้งชื่อสัตว์เลี้ยง');
      const nameInput = new TextInputBuilder()
        .setCustomId('nickname')
        .setLabel('ชื่อเล่น (ภาษาอังกฤษเท่านั้น สูงสุด 10 ตัวอักษร)')
        .setStyle(TextInputStyle.Short)
        .setMaxLength(10)
        .setRequired(true);
      modal.addComponents(new ActionRowBuilder().addComponents(nameInput));
      await menu.showModal(modal);

      try {
        const submitted = await menu.awaitModalSubmit({
          filter: (i) => i.customId === 'pet_starter_modal' && i.user.id === interaction.user.id,
          time: 120000
        });

        const nickname = String(submitted.fields.getTextInputValue('nickname') || '').trim();
        const isValid = /^[A-Za-z]{1,10}$/.test(nickname);
        if (!isValid) return submitted.reply({ content: 'ชื่อเล่นต้องเป็นภาษาอังกฤษเท่านั้น และไม่เกิน 10 ตัวอักษร', ephemeral: true });

        // ไม่หักเงิน สร้างสัตว์พร้อม GIF URL และชื่อเล่น
        const idleGifUrl = resolveIdleGifUrl(item.type);
        const petnew = new GPet({
          guild: interaction.guild.id,
          user: interaction.user.id,
          type: item.type,
          name: nickname,
          price: 0,
          level: item.level,
          exp: item.exp,
          nextexp: item.nextexp,
          health: item.health,
          hungry: item.hungry,
          id: generateID(),
          spriteGifUrl: idleGifUrl
        });

        await petnew.save();
        await submitted.reply({ content: `รับสัตว์เลี้ยงเริ่มต้นสำเร็จ: ${toOppositeCase(item.name)} • ตั้งชื่อว่า "${nickname}"`, ephemeral: true });

        const done = new EmbedBuilder().setColor(client.color).setDescription(`คุณได้รับสัตว์เลี้ยงฟรี: ${toOppositeCase(item.name)} \nตั้งชื่อเป็น: **${nickname}**`);
        await msg.edit({ embeds: [done], components: [], files: [] });
        collector.stop();
      } catch (_) {
        await msg.edit({ content: 'หมดเวลาตั้งชื่อ โปรดลองใหม่อีกครั้ง', components: [], files: [] });
        collector.stop();
      }
    });

    collector.on('end', async (collected, reason) => {
      if (reason === 'time') {
        const timed = new EmbedBuilder().setDescription(`หมดเวลาแล้ว`).setColor(client.color);
        msg.edit({ embeds: [timed], components: [], files: [] });
      }
    });
  }
}

function toOppositeCase(char) {
  return char.charAt(0).toUpperCase() + char.slice(1);
}

const crypto = require('crypto');
function generateID() {
  return crypto.randomBytes(16).toString('base64');
}; 