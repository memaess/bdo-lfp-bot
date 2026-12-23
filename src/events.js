import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags } from 'discord.js';
import { CONTENT, RECURRING_LABEL } from './bdo.js';
import {
  deleteEvent, deleteSignupRow, dueRecurring, dueReminders,
  getEvent, getProfile, getSignup, getSignups, insertEvent, setSignupStatus, updateEventFields, upsertSignup,
} from './db.js';

const DAY = 86400_000;
let ticking = false;

function typeOf(ev) {
  return CONTENT[ev.type] ?? CONTENT.other;
}

function reqText(ev) {
  const parts = [];
  if (ev.min_ap > 0) parts.push(`AP ≥ ${ev.min_ap}`);
  if (ev.min_dp > 0) parts.push(`DP ≥ ${ev.min_dp}`);
  return parts.length ? parts.join(' • ') : 'Tanpa syarat gear';
}

function byJoined(a, b) {
  return a.joined_at - b.joined_at || String(a.user_id).localeCompare(String(b.user_id));
}

function forStatus(signups, status) {
  return signups.filter((s) => s.status === status).sort(byJoined);
}

function fitLines(lines, emptyText, max = 1024) {
  if (!lines.length) return emptyText;
  const out = [];
  let len = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].length > 200 ? `${lines[i].slice(0, 197)}...` : lines[i];
    const extra = line.length + (out.length ? 1 : 0);
    if (len + extra > max - 30) {
      out.push(`… +${lines.length - i} lainnya`);
      break;
    }
    out.push(line);
    len += extra;
  }
  return out.join('\n');
}

export function buildEventEmbed(ev, signups) {
  const t = typeOf(ev);
  const main = forStatus(signups, 'main');
  const wait = forStatus(signups, 'waitlist');
  const tent = forStatus(signups, 'tentative');
  const now = Date.now();
  const cancelled = ev.status === 'cancelled';
  const unix = Math.floor(ev.start_at / 1000);

  const lines = [];
  if (cancelled) lines.push('> ❌ **Event ini dibatalkan.**');
  else if (now >= ev.start_at) lines.push('> 🔒 **Pendaftaran ditutup (event sudah mulai).**');
  if (ev.description) lines.push(ev.description);
  lines.push(
    `👑 **Leader:** <@${ev.creator_id}>`,
    `📍 **Lokasi:** ${ev.location || '-'}`,
    `🕒 **Waktu:** <t:${unix}:F> (<t:${unix}:R>)`,
    `👥 **Slot:** ${main.length}/${ev.capacity}`,
    `⚙️ **Syarat:** ${reqText(ev)}`,
    `🔁 **Ulangi:** ${RECURRING_LABEL[ev.recurring] ?? 'Tidak'}${ev.reminder_minutes > 0 ? ` • ⏰ Pengingat ${ev.reminder_minutes} menit sebelum mulai` : ''}`,
  );

  const fmt = (s, i) =>
    `${i + 1}. <@${s.user_id}> — ${s.class}${s.spec && s.spec !== 'Tidak ada' ? ` (${s.spec})` : ''} • AP ${s.ap} / DP ${s.dp}`;

  const embed = new EmbedBuilder()
    .setColor(cancelled ? 0x7F8C8D : t.color)
    .setTitle(`${t.emoji} ${t.label} — ${ev.title}${cancelled ? ' (DIBATALKAN)' : ''}`)
    .setDescription(lines.join('\n').slice(0, 4096))
    .addFields({ name: `Peserta (${main.length}/${ev.capacity})`, value: fitLines(main.map(fmt), '_Belum ada peserta._') });
  if (wait.length) embed.addFields({ name: `Waitlist (${wait.length})`, value: fitLines(wait.map(fmt), '-') });
  if (tent.length) embed.addFields({ name: `Ragu-ragu (${tent.length})`, value: fitLines(tent.map(fmt), '-') });
  embed.setFooter({ text: `Event #${ev.id} • ${t.label}` });
  return embed;
}

export function buildEventRows(ev, signups) {
  const closed = ev.status !== 'open' || Date.now() >= ev.start_at;
  const mainCount = signups.filter((s) => s.status === 'main').length;
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`ev:join:${ev.id}`)
        .setLabel(mainCount >= ev.capacity ? 'Waitlist' : 'Ikut')
        .setStyle(ButtonStyle.Success)
        .setDisabled(closed),
      new ButtonBuilder()
        .setCustomId(`ev:tentative:${ev.id}`)
        .setLabel('Ragu')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(closed),
      new ButtonBuilder()
        .setCustomId(`ev:leave:${ev.id}`)
        .setLabel('Keluar')
        .setStyle(ButtonStyle.Danger)
        .setDisabled(closed),
    ),
  ];
}

export async function postEvent(client, event) {
  const channel = await client.channels.fetch(event.channel_id).catch(() => null);
  if (!channel?.isTextBased() || typeof channel.send !== 'function') {
    throw new Error('Channel tidak ditemukan / bukan text channel.');
  }
  const signups = getSignups(event.id);
  const msg = await channel.send({
    embeds: [buildEventEmbed(event, signups)],
    components: buildEventRows(event, signups),
    allowedMentions: { parse: [] },
  });
  updateEventFields(event.id, { message_id: msg.id });
  return msg;
}

export async function renderEvent(client, eventId) {
  const ev = getEvent(eventId);
  if (!ev?.message_id) return;
  try {
    const channel = await client.channels.fetch(ev.channel_id);
    if (!channel?.isTextBased() || !channel.messages) return;
    const msg = await channel.messages.fetch(ev.message_id);
    const signups = getSignups(eventId);
    await msg.edit({
      embeds: [buildEventEmbed(ev, signups)],
      components: buildEventRows(ev, signups),
      allowedMentions: { parse: [] },
    });
  } catch (err) {
    console.warn(`Gagal update pesan event #${eventId}:`, err.message ?? err);
  }
}

// ---------- signup logic ----------

export function fillFromWaitlist(eventId) {
  const ev = getEvent(eventId);
  if (!ev) return [];
  const promoted = [];
  for (;;) {
    const all = getSignups(eventId);
    const mainCount = all.filter((s) => s.status === 'main').length;
    if (mainCount >= ev.capacity) break;
    // Waitlist yang gear-nya tidak lagi memenuhi syarat dilewati, tidak dipaksa naik.
    const candidate = forStatus(all, 'waitlist').find((s) => s.ap >= ev.min_ap && s.dp >= ev.min_dp);
    if (!candidate) break;
    setSignupStatus(eventId, candidate.user_id, 'main');
    promoted.push(candidate.user_id);
  }
  return promoted;
}

export function signUp(eventId, userId, mode = 'join') {
  const ev = getEvent(eventId);
  if (!ev) return { ok: false, message: 'Event tidak ditemukan.' };
  if (ev.status !== 'open') return { ok: false, message: 'Event sudah dibatalkan.' };
  if (Date.now() >= ev.start_at) return { ok: false, message: 'Event sudah mulai, pendaftaran ditutup.' };

  const profile = getProfile(ev.guild_id, userId);
  if (!profile) return { ok: false, message: 'Profil BDO belum ada. Isi dulu pakai `/profil atur`.' };
  if (profile.ap < ev.min_ap || profile.dp < ev.min_dp) {
    return {
      ok: false,
      message: `Gear belum memenuhi syarat. Syarat: ${reqText(ev)}. Gear kamu: AP ${profile.ap} / DP ${profile.dp}.`,
    };
  }

  const existing = getSignup(eventId, userId);
  const before = getSignups(eventId);
  if (mode === 'tentative') {
    if (existing?.status === 'main') return { ok: false, message: 'Kamu sudah terdaftar sebagai peserta. Keluar dulu untuk mengubah status.' };
    if (existing?.status === 'waitlist') return { ok: false, message: 'Kamu sedang di waitlist. Keluar dulu untuk mengubah status.' };
    if (existing?.status === 'tentative') return { ok: false, message: 'Kamu sudah ditandai ragu-ragu.' };
  } else {
    if (existing?.status === 'main') return { ok: false, message: 'Kamu sudah terdaftar sebagai peserta.' };
    if (existing?.status === 'waitlist') {
      const pos = forStatus(before, 'waitlist').findIndex((s) => s.user_id === userId) + 1;
      return { ok: false, message: `Kamu sudah di waitlist (posisi ${pos}).` };
    }
  }

  const mainCount = before.filter((s) => s.status === 'main').length;
  const status = mode === 'tentative' ? 'tentative' : mainCount >= ev.capacity ? 'waitlist' : 'main';
  upsertSignup({
    event_id: eventId, user_id: userId, status, class: profile.class, spec: profile.spec,
    level: profile.level, ap: profile.ap, dp: profile.dp, joined_at: Date.now(),
  });

  if (status === 'main') return { ok: true, status, message: `✅ Terdaftar sebagai peserta (${mainCount + 1}/${ev.capacity}).` };
  if (status === 'waitlist') {
    const pos = forStatus(getSignups(eventId), 'waitlist').findIndex((s) => s.user_id === userId) + 1;
    return { ok: true, status, message: `🕒 Slot penuh, kamu masuk waitlist (posisi ${pos}).` };
  }
  return { ok: true, status, message: '❔ Ditandai ragu-ragu (tentative).' };
}

export function leaveSignup(eventId, userId) {
  const existing = getSignup(eventId, userId);
  if (!existing) return { ok: false, message: 'Kamu belum terdaftar di event ini.' };
  deleteSignupRow(eventId, userId);
  const promoted = existing.status === 'main' ? fillFromWaitlist(eventId) : [];
  const label = existing.status === 'main' ? 'peserta' : existing.status === 'waitlist' ? 'waitlist' : 'ragu-ragu';
  const extra = promoted.length ? ` ${promoted.map((id) => `<@${id}>`).join(', ')} naik dari waitlist ke peserta.` : '';
  return { ok: true, message: `👋 Keluar dari daftar ${label}.${extra}`, promoted };
}

export function kickSignup(eventId, userId) {
  const existing = getSignup(eventId, userId);
  if (!existing) return { ok: false, message: 'User itu tidak terdaftar di event ini.' };
  deleteSignupRow(eventId, userId);
  const promoted = existing.status === 'main' ? fillFromWaitlist(eventId) : [];
  const extra = promoted.length ? ` ${promoted.map((id) => `<@${id}>`).join(', ')} naik dari waitlist.` : '';
  return { ok: true, message: `👢 <@${userId}> dikeluarkan dari event.${extra}`, promoted };
}

export function rebalanceCapacity(eventId) {
  const ev = getEvent(eventId);
  if (!ev) return [];
  const mains = forStatus(getSignups(eventId), 'main');
  const overflow = mains.length - ev.capacity;
  if (overflow > 0) {
    const base = Date.now();
    for (let i = mains.length - 1, n = 0; n < overflow; i--, n++) {
      setSignupStatus(eventId, mains[i].user_id, 'waitlist', base + i);
    }
  }
  return fillFromWaitlist(eventId);
}

export async function handleEventButton(interaction) {
  const [, action, rawId] = String(interaction.customId).split(':');
  const id = Number(rawId);
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const ev = Number.isInteger(id) ? getEvent(id) : null;
  if (!ev || ev.guild_id !== interaction.guildId) {
    return interaction.editReply({ content: 'Event tidak ditemukan.' });
  }

  let res;
  if (action === 'join') res = signUp(id, interaction.user.id, 'join');
  else if (action === 'tentative') res = signUp(id, interaction.user.id, 'tentative');
  else if (action === 'leave') res = leaveSignup(id, interaction.user.id);
  else return interaction.editReply({ content: 'Aksi tidak dikenal.' });

  if (res.ok) await renderEvent(interaction.client, id);
  return interaction.editReply({ content: res.message });
}

// ---------- scheduler: pengingat + event berulang ----------

export async function schedulerTick(client) {
  if (ticking) return;
  ticking = true;
  try {
    const now = Date.now();

    for (const ev of dueReminders(now)) {
      updateEventFields(ev.id, { reminder_sent: 1 });
      const signups = getSignups(ev.id).filter((s) => s.status === 'main' || s.status === 'tentative');
      if (!signups.length) continue;
      const channel = await client.channels.fetch(ev.channel_id).catch(() => null);
      if (!channel || typeof channel.send !== 'function') continue;

      const unix = Math.floor(ev.start_at / 1000);
      const users = [...new Set([ev.creator_id, ...signups.map((s) => s.user_id)])];
      const payload = {
        content: `⏰ **${ev.title}** (#${ev.id}) mulai <t:${unix}:R>! Peserta: ${signups.map((s) => `<@${s.user_id}>`).join(', ')}`,
        allowedMentions: { users, parse: [] },
      };
      let sent = false;
      if (ev.message_id && channel.messages) {
        const msg = await channel.messages.fetch(ev.message_id).catch(() => null);
        if (msg) sent = await msg.reply(payload).then(() => true).catch(() => false);
      }
      if (!sent) {
        await channel.send(payload).catch((err) => console.warn(`Gagal kirim pengingat event #${ev.id}:`, err.message ?? err));
      }
    }

    for (const ev of dueRecurring(now)) {
      updateEventFields(ev.id, { next_created: 1 });
      const step = ev.recurring === 'daily' ? DAY : 7 * DAY;
      let nextStart = ev.start_at + step;
      while (nextStart <= now) nextStart += step;
      const nextId = insertEvent({
        ...ev, message_id: null, start_at: nextStart, reminder_sent: 0, next_created: 0, status: 'open', created_at: Date.now(),
      });
      try {
        await postEvent(client, getEvent(nextId));
      } catch (err) {
        console.warn(`Gagal posting event berulang #${nextId}:`, err.message ?? err);
        deleteEvent(nextId);
      }
    }
  } finally {
    ticking = false;
  }
}
