import {
  ChannelType, EmbedBuilder, InteractionContextType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder,
} from 'discord.js';
import {
  CLASSES, CONTENT, RECURRING_LABEL, UserError, cleanLine, cleanText, normalizeClass, parseEventId,
  requireFutureWaktu, validateEventConfig,
} from './bdo.js';
import {
  deleteEvent, deleteTemplate, getEvent, getProfile, getSignups, getTemplate, insertEvent,
  listTemplates, listUpcomingEvents, saveTemplate, setProfile, updateEventFields,
} from './db.js';
import { kickSignup, postEvent, rebalanceCapacity, renderEvent } from './events.js';

const typeChoices = Object.entries(CONTENT).map(([value, t]) => ({ name: `${t.emoji} ${t.label}`.slice(0, 100), value }));

const profil = new SlashCommandBuilder()
  .setName('profil')
  .setDescription('Profil BDO: class, AP, DP')
  .addSubcommand((s) => s.setName('lihat').setDescription('Lihat profil BDO')
    .addUserOption((o) => o.setName('user').setDescription('User lain (opsional)')))
  .addSubcommand((s) => s.setName('atur').setDescription('Atur / update profil BDO')
    .addStringOption((o) => o.setName('class').setDescription('Class BDO').setRequired(true).setAutocomplete(true))
    .addIntegerOption((o) => o.setName('ap').setDescription('Attack Power').setRequired(true).setMinValue(0).setMaxValue(1000))
    .addIntegerOption((o) => o.setName('dp').setDescription('Defense Power').setRequired(true).setMinValue(0).setMaxValue(1000))
    .addStringOption((o) => o.setName('spesialisasi').setDescription('Awakening / Succession').addChoices(
      { name: 'Awakening', value: 'Awakening' }, { name: 'Succession', value: 'Succession' }, { name: 'Tidak ada (mis. Shai)', value: 'Tidak ada' }))
    .addIntegerOption((o) => o.setName('level').setDescription('Level karakter').setMinValue(1).setMaxValue(100)))
  .setContexts(InteractionContextType.Guild);

const event = new SlashCommandBuilder()
  .setName('event')
  .setDescription('Kelola event LFP BDO')
  .addSubcommand((s) => s.setName('buat').setDescription('Buat event LFP baru')
    .addStringOption((o) => o.setName('tipe').setDescription('Jenis konten BDO').setRequired(true).addChoices(...typeChoices))
    .addStringOption((o) => o.setName('judul').setDescription('Judul event').setRequired(true).setMaxLength(100))
    .addStringOption((o) => o.setName('waktu').setDescription('DD/MM HH:mm WIB, atau unix timestamp detik').setRequired(true))
    .addIntegerOption((o) => o.setName('kapasitas').setDescription('Slot peserta (default 5)').setMinValue(2).setMaxValue(100))
    .addStringOption((o) => o.setName('lokasi').setDescription('Spot / lokasi (opsional)').setAutocomplete(true).setMaxLength(100))
    .addIntegerOption((o) => o.setName('min_ap').setDescription('Minimal AP (0 = tanpa syarat)').setMinValue(0).setMaxValue(1000))
    .addIntegerOption((o) => o.setName('min_dp').setDescription('Minimal DP (0 = tanpa syarat)').setMinValue(0).setMaxValue(1000))
    .addStringOption((o) => o.setName('deskripsi').setDescription('Catatan tambahan (opsional)').setMaxLength(1000))
    .addStringOption((o) => o.setName('ulang').setDescription('Buat ulang otomatis')
      .addChoices({ name: 'Tidak', value: 'none' }, { name: 'Harian', value: 'daily' }, { name: 'Mingguan', value: 'weekly' }))
    .addIntegerOption((o) => o.setName('ingatkan').setDescription('Pengingat sebelum mulai, menit (0 = mati, default 30)').setMinValue(0).setMaxValue(1440))
    .addChannelOption((o) => o.setName('channel').setDescription('Channel posting (default: channel ini)')
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)))
  .addSubcommand((s) => s.setName('edit').setDescription('Edit event (leader / Manage Server)')
    .addStringOption((o) => o.setName('id').setDescription('ID event, contoh: 12').setRequired(true))
    .addStringOption((o) => o.setName('judul').setDescription('Judul baru').setMaxLength(100))
    .addStringOption((o) => o.setName('waktu').setDescription('Waktu baru: DD/MM HH:mm WIB atau unix timestamp'))
    .addIntegerOption((o) => o.setName('kapasitas').setDescription('Kapasitas baru').setMinValue(2).setMaxValue(100))
    .addStringOption((o) => o.setName('lokasi').setDescription('Lokasi / spot baru').setAutocomplete(true).setMaxLength(100))
    .addIntegerOption((o) => o.setName('min_ap').setDescription('Minimal AP baru').setMinValue(0).setMaxValue(1000))
    .addIntegerOption((o) => o.setName('min_dp').setDescription('Minimal DP baru').setMinValue(0).setMaxValue(1000))
    .addStringOption((o) => o.setName('deskripsi').setDescription('Deskripsi baru').setMaxLength(1000))
    .addStringOption((o) => o.setName('ulang').setDescription('Ubah pengulangan')
      .addChoices({ name: 'Tidak', value: 'none' }, { name: 'Harian', value: 'daily' }, { name: 'Mingguan', value: 'weekly' }))
    .addIntegerOption((o) => o.setName('ingatkan').setDescription('Pengingat baru, menit (0 = mati)').setMinValue(0).setMaxValue(1440)))
  .addSubcommand((s) => s.setName('batal').setDescription('Batalkan event (leader / Manage Server)')
    .addStringOption((o) => o.setName('id').setDescription('ID event').setRequired(true)))
  .addSubcommand((s) => s.setName('leader').setDescription('Pindah leader event (leader / Manage Server)')
    .addStringOption((o) => o.setName('id').setDescription('ID event').setRequired(true))
    .addUserOption((o) => o.setName('user').setDescription('Leader baru').setRequired(true)))
  .addSubcommand((s) => s.setName('kick').setDescription('Keluarkan peserta (leader / Manage Server)')
    .addStringOption((o) => o.setName('id').setDescription('ID event').setRequired(true))
    .addUserOption((o) => o.setName('user').setDescription('Peserta yang dikeluarkan').setRequired(true)))
  .addSubcommand((s) => s.setName('list').setDescription('Daftar event aktif di server ini'))
  .setContexts(InteractionContextType.Guild);

const template = new SlashCommandBuilder()
  .setName('template')
  .setDescription('Template event berulang')
  .addSubcommand((s) => s.setName('simpan').setDescription('Simpan event jadi template')
    .addStringOption((o) => o.setName('nama').setDescription('Nama template').setRequired(true).setMaxLength(50))
    .addStringOption((o) => o.setName('id').setDescription('ID event sumber').setRequired(true)))
  .addSubcommand((s) => s.setName('pakai').setDescription('Buat event dari template')
    .addStringOption((o) => o.setName('nama').setDescription('Nama template').setRequired(true).setAutocomplete(true))
    .addStringOption((o) => o.setName('waktu').setDescription('DD/MM HH:mm WIB, atau unix timestamp detik').setRequired(true))
    .addChannelOption((o) => o.setName('channel').setDescription('Channel posting (default: channel ini)')
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)))
  .addSubcommand((s) => s.setName('daftar').setDescription('Lihat semua template'))
  .addSubcommand((s) => s.setName('hapus').setDescription('Hapus template')
    .addStringOption((o) => o.setName('nama').setDescription('Nama template').setRequired(true).setAutocomplete(true)))
  .setContexts(InteractionContextType.Guild);

const bantuan = new SlashCommandBuilder()
  .setName('bantuan')
  .setDescription('Cara pakai bot LFP BDO')
  .setContexts(InteractionContextType.Guild);

export const commands = [profil, event, template, bantuan];

// ---------- helpers ----------

function mustEvent(gid, rawId) {
  const ev = getEvent(parseEventId(rawId));
  if (!ev || ev.guild_id !== gid) throw new UserError('Event tidak ditemukan di server ini.');
  return ev;
}

function ensureCanManage(interaction, ev) {
  const ok = interaction.user.id === ev.creator_id
    || Boolean(interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild));
  if (!ok) throw new UserError('Hanya leader event atau moderator (Manage Server) yang bisa melakukan ini.');
}

function profileEmbed(p, user) {
  return new EmbedBuilder()
    .setColor(0x2ECC71)
    .setAuthor({ name: user.username, iconURL: user.displayAvatarURL() })
    .setTitle('Profil BDO')
    .addFields(
      { name: 'Class', value: p.class, inline: true },
      { name: 'Spesialisasi', value: p.spec || '-', inline: true },
      { name: 'Level', value: p.level != null ? String(p.level) : '-', inline: true },
      { name: 'AP', value: String(p.ap), inline: true },
      { name: 'DP', value: String(p.dp), inline: true },
    )
    .setFooter({ text: 'Terakhir diperbarui' })
    .setTimestamp(new Date(p.updated_at));
}

function targetChannelId(interaction) {
  const ch = interaction.options.getChannel('channel');
  if (ch) {
    if (!ch.isTextBased() || typeof ch.send !== 'function') throw new UserError('Channel tidak bisa dikirimi pesan.');
    return ch.id;
  }
  if (!interaction.channel?.isTextBased() || typeof interaction.channel.send !== 'function') {
    throw new UserError('Channel ini tidak bisa dikirimi pesan.');
  }
  return interaction.channelId;
}

const eventLink = (gid, channelId, msgId) => `https://discord.com/channels/${gid}/${channelId}/${msgId}`;

async function createAndPost(client, guildId, channelId, creatorId, type, cfg, location, description) {
  const id = insertEvent({
    guild_id: guildId, channel_id: channelId, creator_id: creatorId, type,
    title: cfg.title, location, description, start_at: cfg.start_at, capacity: cfg.capacity,
    min_ap: cfg.min_ap, min_dp: cfg.min_dp, recurring: cfg.recurring, reminder_minutes: cfg.reminder_minutes,
  });
  try {
    const msg = await postEvent(client, getEvent(id));
    return { id, msg };
  } catch (err) {
    deleteEvent(id);
    throw new UserError(`Gagal posting event ke channel: ${err.message ?? err}`);
  }
}

// ---------- handlers ----------

async function handleProfil(interaction) {
  const gid = interaction.guildId;
  if (interaction.options.getSubcommand() === 'lihat') {
    const target = interaction.options.getUser('user') ?? interaction.user;
    const p = getProfile(gid, target.id);
    if (!p) {
      return interaction.editReply({
        content: target.id === interaction.user.id
          ? 'Profil BDO belum ada. Isi dengan `/profil atur`.'
          : `**${target.username}** belum punya profil BDO.`,
      });
    }
    return interaction.editReply({ embeds: [profileEmbed(p, target)] });
  }

  const cls = normalizeClass(interaction.options.getString('class', true));
  const ap = interaction.options.getInteger('ap', true);
  const dp = interaction.options.getInteger('dp', true);
  const spec = interaction.options.getString('spesialisasi');
  const level = interaction.options.getInteger('level');
  setProfile({ guild_id: gid, user_id: interaction.user.id, class: cls, spec, level, ap, dp, updated_at: Date.now() });
  return interaction.editReply({
    content: `✅ Profil disimpan: **${cls}**${spec ? ` (${spec})` : ''} • AP ${ap} / DP ${dp}${level ? ` • Lv ${level}` : ''}.`,
    embeds: [profileEmbed(getProfile(gid, interaction.user.id), interaction.user)],
  });
}

async function handleEvent(interaction, client) {
  const gid = interaction.guildId;
  const sub = interaction.options.getSubcommand();

  if (sub === 'buat') {
    const type = interaction.options.getString('tipe', true);
    if (!CONTENT[type]) throw new UserError('Tipe event tidak dikenal.');
    const startAt = requireFutureWaktu(interaction.options.getString('waktu', true));
    const cfg = validateEventConfig({
      title: interaction.options.getString('judul', true),
      capacity: interaction.options.getInteger('kapasitas') ?? 5,
      min_ap: interaction.options.getInteger('min_ap') ?? 0,
      min_dp: interaction.options.getInteger('min_dp') ?? 0,
      recurring: interaction.options.getString('ulang') ?? 'none',
      reminder_minutes: interaction.options.getInteger('ingatkan') ?? 30,
      start_at: startAt,
    });
    const locRaw = interaction.options.getString('lokasi');
    const descRaw = interaction.options.getString('deskripsi');
    const location = locRaw ? cleanLine(locRaw, 'Lokasi', 100) : null;
    const description = descRaw ? cleanText(descRaw, 'Deskripsi', 1000) || null : null;
    const channelId = targetChannelId(interaction);
    const { id, msg } = await createAndPost(client, gid, channelId, interaction.user.id, type, cfg, location, description);
    return interaction.editReply({ content: `✅ Event **#${id}** dibuat: ${eventLink(gid, channelId, msg.id)}` });
  }

  if (sub === 'list') {
    const events = listUpcomingEvents(gid, Date.now()).slice(0, 10);
    if (!events.length) return interaction.editReply({ content: 'Tidak ada event aktif. Buat dengan `/event buat`.' });
    const lines = events.map((e) => {
      const t = CONTENT[e.type] ?? CONTENT.other;
      const main = getSignups(e.id).filter((s) => s.status === 'main').length;
      const link = e.message_id ? ` • [buka](${eventLink(gid, e.channel_id, e.message_id)})` : '';
      return `**#${e.id}** ${t.emoji} **${e.title}** — <t:${Math.floor(e.start_at / 1000)}:R> • ${main}/${e.capacity}`
        + `${e.location ? ` • ${e.location}` : ''}${link}`;
    });
    const embed = new EmbedBuilder().setColor(0x3498DB).setTitle('Event LFP Aktif').setDescription(lines.join('\n').slice(0, 4096));
    return interaction.editReply({ embeds: [embed] });
  }

  const ev = mustEvent(gid, interaction.options.getString('id', true));
  ensureCanManage(interaction, ev);

  if (sub === 'edit') {
    const fields = {};
    const judul = interaction.options.getString('judul');
    if (judul !== null) fields.title = cleanLine(judul, 'Judul', 100);
    const waktu = interaction.options.getString('waktu');
    if (waktu !== null) {
      fields.start_at = requireFutureWaktu(waktu);
      fields.reminder_sent = 0;
    }
    const kap = interaction.options.getInteger('kapasitas');
    if (kap !== null) fields.capacity = kap;
    const lokasi = interaction.options.getString('lokasi');
    if (lokasi !== null) fields.location = cleanLine(lokasi, 'Lokasi', 100);
    const minAp = interaction.options.getInteger('min_ap');
    if (minAp !== null) fields.min_ap = minAp;
    const minDp = interaction.options.getInteger('min_dp');
    if (minDp !== null) fields.min_dp = minDp;
    const desk = interaction.options.getString('deskripsi');
    if (desk !== null) fields.description = cleanText(desk, 'Deskripsi', 1000) || null;
    const ulang = interaction.options.getString('ulang');
    if (ulang !== null) fields.recurring = ulang;
    const ingatkan = interaction.options.getInteger('ingatkan');
    if (ingatkan !== null) fields.reminder_minutes = ingatkan;
    if (!Object.keys(fields).length) throw new UserError('Tidak ada perubahan yang dikirim.');

    updateEventFields(ev.id, fields);
    if (fields.capacity !== undefined || fields.min_ap !== undefined || fields.min_dp !== undefined) {
      rebalanceCapacity(ev.id);
    }
    await renderEvent(client, ev.id);
    return interaction.editReply({ content: `✅ Event **#${ev.id}** diperbarui.` });
  }

  if (sub === 'batal') {
    if (ev.status === 'cancelled') throw new UserError('Event sudah dibatalkan.');
    updateEventFields(ev.id, { status: 'cancelled' });
    await renderEvent(client, ev.id);
    return interaction.editReply({ content: `🗑️ Event **#${ev.id}** dibatalkan.` });
  }

  if (sub === 'leader') {
    const target = interaction.options.getUser('user', true);
    if (target.bot) throw new UserError('Bot tidak bisa jadi leader.');
    if (target.id === ev.creator_id) throw new UserError('User itu sudah leader event ini.');
    updateEventFields(ev.id, { creator_id: target.id });
    await renderEvent(client, ev.id);
    return interaction.editReply({ content: `👑 Leader event **#${ev.id}** dipindah ke <@${target.id}>.` });
  }

  if (sub === 'kick') {
    const target = interaction.options.getUser('user', true);
    const res = kickSignup(ev.id, target.id);
    if (!res.ok) throw new UserError(res.message);
    await renderEvent(client, ev.id);
    return interaction.editReply({ content: res.message });
  }

  throw new UserError('Subcommand tidak dikenal.');
}

async function handleTemplate(interaction, client) {
  const gid = interaction.guildId;
  const sub = interaction.options.getSubcommand();

  if (sub === 'simpan') {
    const name = cleanLine(interaction.options.getString('nama', true), 'Nama template', 50).toLowerCase();
    const ev = mustEvent(gid, interaction.options.getString('id', true));
    ensureCanManage(interaction, ev);
    const config = {
      type: ev.type, title: ev.title, location: ev.location, description: ev.description,
      capacity: ev.capacity, min_ap: ev.min_ap, min_dp: ev.min_dp, recurring: ev.recurring,
      reminder_minutes: ev.reminder_minutes,
    };
    saveTemplate({ guild_id: gid, name, creator_id: interaction.user.id, config });
    return interaction.editReply({ content: `💾 Template \`${name}\` disimpan dari event **#${ev.id}**. Buat event dengan \`/template pakai\`.` });
  }

  if (sub === 'pakai') {
    const name = cleanLine(interaction.options.getString('nama', true), 'Nama template', 50).toLowerCase();
    const tpl = getTemplate(gid, name);
    if (!tpl) throw new UserError(`Template \`${name}\` tidak ditemukan. Cek \`/template daftar\`.`);
    const c = tpl.config;
    const startAt = requireFutureWaktu(interaction.options.getString('waktu', true));
    const cfg = validateEventConfig({
      title: c.title, capacity: c.capacity, min_ap: c.min_ap, min_dp: c.min_dp,
      recurring: c.recurring, reminder_minutes: c.reminder_minutes, start_at: startAt,
    });
    const channelId = targetChannelId(interaction);
    const { id, msg } = await createAndPost(
      client, gid, channelId, interaction.user.id, CONTENT[c.type] ? c.type : 'other', cfg,
      c.location ? cleanLine(c.location, 'Lokasi', 100) : null,
      c.description ? cleanText(c.description, 'Deskripsi', 1000) || null : null,
    );
    return interaction.editReply({ content: `✅ Event **#${id}** dibuat dari template \`${name}\`: ${eventLink(gid, channelId, msg.id)}` });
  }

  if (sub === 'daftar') {
    const tpls = listTemplates(gid);
    if (!tpls.length) return interaction.editReply({ content: 'Belum ada template. Simpan event dengan `/template simpan`.' });
    const lines = tpls.slice(0, 30).map((tpl) => {
      const c = tpl.config;
      const t = CONTENT[c.type] ?? CONTENT.other;
      return `**${tpl.name}** ${t.emoji} — ${c.title} • ${c.capacity} slot`
        + `${c.min_ap ? ` • AP ≥ ${c.min_ap}` : ''}${c.min_dp ? ` • DP ≥ ${c.min_dp}` : ''}`
        + `${c.recurring !== 'none' ? ` • ${RECURRING_LABEL[c.recurring]}` : ''}`;
    });
    const embed = new EmbedBuilder().setColor(0x9B59B6).setTitle('Template Event').setDescription(lines.join('\n').slice(0, 4096));
    return interaction.editReply({ embeds: [embed] });
  }

  if (sub === 'hapus') {
    const name = cleanLine(interaction.options.getString('nama', true), 'Nama template', 50).toLowerCase();
    const tpl = getTemplate(gid, name);
    if (!tpl) throw new UserError(`Template \`${name}\` tidak ditemukan.`);
    const allowed = tpl.creator_id === interaction.user.id
      || Boolean(interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild));
    if (!allowed) throw new UserError('Hanya pembuat template atau moderator (Manage Server) yang bisa menghapus.');
    deleteTemplate(gid, name);
    return interaction.editReply({ content: `🗑️ Template \`${name}\` dihapus.` });
  }

  throw new UserError('Subcommand tidak dikenal.');
}

function helpEmbed() {
  return new EmbedBuilder()
    .setColor(0xE67E22)
    .setTitle('🎮 BDO LFP Bot')
    .setDescription([
      '**Alur cepat**',
      '1. `/profil atur` — isi class, AP, DP (gear dicek otomatis saat daftar event).',
      '2. `/event buat` — buat LFP: Grind Spot, Boss Scroll, Atoraxxion, Guild Boss, Node War/Siege, atau Lainnya.',
      '3. Klik **Ikut** / **Ragu** / **Keluar** di embed event. Slot penuh -> otomatis masuk **waitlist**; peserta utama keluar -> waitlist pertama naik.',
      '4. Edit / batalkan / pindah leader / kick oleh leader event atau moderator (Manage Server).',
      '',
      '**Waktu:** format `DD/MM HH:mm` (WIB / UTC+7) atau unix timestamp detik. Contoh: `25/12 20:00`.',
      '**Berulang:** pilih Harian/Mingguan; instance berikutnya dibuat otomatis saat event mulai.',
      '**Pengingat:** default 30 menit sebelum mulai (atur lewat opsi `ingatkan`, 0 = mati).',
    ].join('\n'))
    .addFields(
      { name: 'Profil', value: '`/profil atur` • `/profil lihat [user]`' },
      { name: 'Event', value: '`/event buat` • `/event edit` • `/event batal` • `/event leader` • `/event kick` • `/event list`' },
      { name: 'Template', value: '`/template simpan` • `/template pakai` • `/template daftar` • `/template hapus`' },
    );
}

export async function executeCommand(interaction, client) {
  if (!interaction.guildId) {
    return interaction.reply({ content: 'Command hanya bisa dipakai di server.', flags: MessageFlags.Ephemeral });
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    switch (interaction.commandName) {
      case 'profil':
        return await handleProfil(interaction);
      case 'event':
        return await handleEvent(interaction, client);
      case 'template':
        return await handleTemplate(interaction, client);
      case 'bantuan':
        return await interaction.editReply({ embeds: [helpEmbed()] });
      default:
        return await interaction.editReply({ content: 'Command tidak dikenal.' });
    }
  } catch (err) {
    if (err instanceof UserError) return interaction.editReply({ content: `❌ ${err.message}` });
    console.error('Command error:', err);
    return interaction.editReply({ content: '❌ Terjadi error saat memproses command.' }).catch(() => {});
  }
}

export async function handleAutocomplete(interaction) {
  const focused = interaction.options.getFocused(true);
  const q = String(focused.value ?? '').toLowerCase();
  let pool = [];

  if (interaction.commandName === 'profil' && focused.name === 'class') {
    pool = CLASSES;
  } else if (interaction.commandName === 'template') {
    pool = listTemplates(interaction.guildId ?? '').map((t) => t.name);
  } else if (interaction.commandName === 'event' && focused.name === 'lokasi') {
    const sub = interaction.options.getSubcommand(false);
    const type = sub === 'buat' ? interaction.options.getString('tipe') : null;
    pool = type && CONTENT[type]
      ? CONTENT[type].spots
      : Object.values(CONTENT).flatMap((t) => t.spots);
  }

  const choices = [...new Set(pool)]
    .filter((v) => v.toLowerCase().includes(q))
    .slice(0, 25)
    .map((v) => ({ name: v, value: v }));
  await interaction.respond(choices).catch(() => {});
}
