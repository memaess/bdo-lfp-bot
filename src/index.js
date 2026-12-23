import './env.js';
import { Client, Events, GatewayIntentBits, Routes } from 'discord.js';
import { commands, executeCommand, handleAutocomplete } from './commands.js';
import { handleEventButton, schedulerTick } from './events.js';

const token = process.env.DISCORD_TOKEN;
if (!token) {
  console.error('DISCORD_TOKEN belum di-set. Salin .env.example ke .env lalu isi token bot.');
  process.exit(1);
}

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.once(Events.ClientReady, async (c) => {
  console.log(`Login sebagai ${c.user.tag}`);
  try {
    const body = commands.map((cmd) => cmd.toJSON());
    const guildId = process.env.GUILD_ID?.trim();
    if (guildId) {
      await c.rest.put(Routes.applicationGuildCommands(c.application.id, guildId), { body });
      console.log(`Slash commands terdaftar di guild ${guildId}: ${body.length}`);
    } else {
      await c.rest.put(Routes.applicationCommands(c.application.id), { body });
      console.log(`Slash commands global terdaftar: ${body.length} (bisa butuh waktu sampai muncul)`);
    }
  } catch (err) {
    console.error('Gagal mendaftarkan slash commands:', err);
  }
  await schedulerTick(c).catch((err) => console.error('Scheduler error:', err));
  setInterval(() => schedulerTick(c).catch((err) => console.error('Scheduler error:', err)), 30_000);
});

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    if (interaction.isAutocomplete()) return await handleAutocomplete(interaction);
    if (interaction.isButton()) return await handleEventButton(interaction);
    if (interaction.isChatInputCommand()) return await executeCommand(interaction, client);
  } catch (err) {
    console.error('Interaction error:', err);
    try {
      if (interaction.isRepliable()) {
        const payload = { content: '❌ Terjadi error.', flags: 64 };
        if (interaction.deferred || interaction.replied) await interaction.followUp(payload);
        else await interaction.reply(payload);
      }
    } catch { /* ignore */ }
  }
});

client.on(Events.Error, (err) => console.error('Client error:', err));
process.on('unhandledRejection', (err) => console.error('Unhandled rejection:', err));
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    client.destroy();
    process.exit(0);
  });
}

client.login(token).catch((err) => {
  console.error('Login gagal:', err.message ?? err);
  process.exit(1);
});
