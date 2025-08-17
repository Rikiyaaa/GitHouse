const { ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder, EmbedBuilder } = require("discord.js");
const GPet = require("../../settings/models/pet.js");

module.exports = {
  name: ["pet", "rename"],
  description: "Rename your pet.",
  category: "Pet",
  run: async (client, interaction) => {
    // ห้าม defer/ตอบก่อน เพราะจะใช้ showModal เป็นการตอบ interaction

    // ต้องมีสัตว์ก่อน
    const pet = await GPet.findOne({ guild: interaction.guild.id, user: interaction.user.id });
    if (!pet) {
      return interaction.reply({ content: "คุณยังไม่มีสัตว์เลี้ยง", ephemeral: true });
    }

    // เปิดโมดอลให้กรอกชื่อใหม่
    const modal = new ModalBuilder().setCustomId('pet_rename_modal').setTitle('เปลี่ยนชื่อสัตว์เลี้ยง');
    const nameInput = new TextInputBuilder()
      .setCustomId('nickname')
      .setLabel('ชื่อใหม่ (อังกฤษเท่านั้น, ≤10 ตัว)')
      .setStyle(TextInputStyle.Short)
      .setMaxLength(10)
      .setRequired(true);
    modal.addComponents(new ActionRowBuilder().addComponents(nameInput));

    await interaction.showModal(modal);

    try {
      const submitted = await interaction.awaitModalSubmit({
        filter: (i) => i.customId === 'pet_rename_modal' && i.user.id === interaction.user.id,
        time: 120000
      });

      const nickname = String(submitted.fields.getTextInputValue('nickname') || '').trim();
      const isValid = /^[A-Za-z]{1,10}$/.test(nickname);
      if (!isValid) {
        return submitted.reply({ content: 'ชื่อเล่นต้องเป็นภาษาอังกฤษเท่านั้น และไม่เกิน 10 ตัวอักษร', ephemeral: true });
      }

      pet.name = nickname;
      await pet.save();

      const embed = new EmbedBuilder()
        .setColor(client.color)
        .setTitle('เปลี่ยนชื่อสัตว์เลี้ยงสำเร็จ')
        .setDescription(`ชื่อใหม่: **${nickname}**`);

      await submitted.reply({ embeds: [embed], ephemeral: true });
    } catch (_) {
      // ผู้ใช้ปิดโมดอลหรือหมดเวลา
      // ไม่ต้องทำอะไรเพิ่ม เพื่อหลีกเลี่ยง error ซ้ำซ้อน
    }
  }
}; 