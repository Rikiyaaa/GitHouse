const { EmbedBuilder, ApplicationCommandOptionType } = require("discord.js");
const GProfile = require("../../settings/models/profile.js");

module.exports = {
    name: ["withdraw"],
    description: "ถอนเงินออกจากธนาคาร",
    category: "Economy",
    options: [
        {
            name: "amount",
            type: ApplicationCommandOptionType.Integer,
            description: "จำนวนเงินที่ต้องการถอน",
            required: true,
            minValue: 1
        }
    ],
    run: async (client, interaction) => {
        const user = interaction.user;
        const amount = interaction.options.getInteger("amount");

        // อัปเดตแบบอะตอมมิก: สำเร็จเฉพาะเมื่อ bank เพียงพอ
        const res = await GProfile.updateOne(
            { guild: interaction.guild.id, user: user.id, bank: { $gte: amount } },
            { $inc: { bank: -amount, money: amount } }
        );

        if (!res || res.modifiedCount === 0) {
            return interaction.reply({ content: `คุณมีเงินในธนาคารไม่เพียงพอ`, ephemeral: true });
        }

        const embed = new EmbedBuilder()
            .setDescription(`ถอนเงินจำนวน **${amount}** 🏦 ออกจากธนาคารสำเร็จ!`)
            .setColor(client.color)
            .setFooter({ text: `Requested By: ${user.tag}`, iconURL: user.displayAvatarURL() })
            .setTimestamp();
        return interaction.reply({ embeds: [embed] });
    }
}; 