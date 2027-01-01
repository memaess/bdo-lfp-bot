import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags } from 'discord.js';
import { CONTENT, RECURRING_LABEL, REMINDERS, isImageUrl } from './bdo.js';
import {
  deleteEvent, deleteSignupRow, dueRecurring, dueReminders,
  getEvent, getProfile, getSignup, getSignups, insertEvent, setSignupStatus, updateEventFields, upsertSignup,
} from './db.js';

const DAY = 86400_000;
const BANNER = fileURLToPath(new URL('../banner.png', import.meta.url));

// Black Shrine events get the bundled banner unless they carry their own image.
const usesBanner = (ev) => ev.type === 'bsh' && !isImageUrl(ev.image_url) && existsSync(BANNER);
let ticking = false;

function typeOf(ev) {
  return CONTENT[ev.type] ?? CONTENT.other;
}

function reqText(ev) {
  const parts = [];
  if (ev.min_ap > 0) parts.push(`AP ≥ ${ev.min_ap}`);
  if (ev.min_dp > 0) parts.push(`DP ≥ ${ev.min_dp}`);
  return parts.length ? parts.join(' • ') : 'No gear requirement';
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
      out.push(`… +${lines.length - i} more`);
      break;
    }
    out.push(line);
    len += extra;
  }
  return out.join('\n');
}

function gcalLink(ev) {
  const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, '');
  const url = new URL('https://calendar.google.com/calendar/render');
  url.search = new URLSearchParams({
    action: 'TEMPLATE', text: ev.title, dates: `${stamp(ev.start_at)}/${stamp(ev.start_at + ev.duration * 60000)}`,
  });
  return url.href;
}

export function buildEventEmbed(ev, signups) {
  const main = forStatus(signups, 'main');
  const wait = forStatus(signups, 'waitlist');
  const cancelled = ev.status !== 'open';
  const started = Date.now() >= ev.start_at;
  const unix = Math.floor(ev.start_at / 1000);
  const end = unix + ev.duration * 60;

  const lines = [];
  if (cancelled) lines.push('> ❌ **This event is cancelled.**');
  if (ev.min_ap > 0) lines.push(`MIN AP ${ev.min_ap}`);
  if (ev.min_dp > 0) lines.push(`MIN DP ${ev.min_dp}`);
  if (ev.description) lines.push(ev.description);
  if (ev.location) lines.push(`📍 ${ev.location}`);
  lines.push(
    '',
    `🏳️ <@${ev.creator_id}>\u2003👥 **${main.length} / ${ev.capacity}**`,
    `📅 <t:${unix}:D>\u2003🕗 <t:${unix}:t> - <t:${end}:t>\u2003⌛ <t:${unix}:R>`,
  );
  if (ev.recurring !== 'none') lines.push(`🔁 ${RECURRING_LABEL[ev.recurring]}`);
  lines.push('', `✅ YES **${main.length}/${ev.capacity}**`);

  // Numbers follow signup order across both columns. Role comes from the class.
  const column = (icon, name, isRole) => {
    const rows = main.map((s, i) => [s, i]).filter(([s]) => isRole(s))
      .map(([s, i]) => `${icon} \`${i + 1}\` <@${s.user_id}>`);
    return { name: `${icon} ${name} (${rows.length}/${ev.capacity})`, value: fitLines(rows, '-'), inline: true };
  };

  const footerLinks = [`[Gcal](${gcalLink(ev)})`];
  if (!cancelled && started) footerLinks.push(`🔒 closed since <t:${unix}:f>`);

  const embed = new EmbedBuilder()
    .setColor(cancelled ? 0x7F8C8D : 0xFF0000)
    .setTitle(`${ev.title}${cancelled ? ' (CANCELLED)' : ''}`)
    .setDescription(lines.join('\n').slice(0, 4096))
    .addFields(
      column('⚔️', 'DPS', (s) => s.class !== 'Shai'),
      column('➕', 'SHAI', (s) => s.class === 'Shai'),
    );
  if (wait.length) {
    const rows = wait.map((s, i) => `${i + 1}. <@${s.user_id}> (${s.class})`);
    embed.addFields({ name: `Waitlist (${wait.length})`, value: fitLines(rows, '-') });
  }
  embed.addFields({
    name: '\u200b',
    value: `${ev.role_id ? `🛡️ <@&${ev.role_id}>\n` : ''}${footerLinks.join(' | ')}`,
  });
  if (usesBanner(ev)) embed.setImage('attachment://banner.png');
  else if (isImageUrl(ev.image_url)) embed.setImage(ev.image_url);
  embed.setFooter({ text: `Event #${ev.id} • ${typeOf(ev).label}` });
  return embed;
}

export function buildEventRows(ev, signups) {
  const closed = ev.status !== 'open' || Date.now() >= ev.start_at;
  const mainCount = signups.filter((s) => s.status === 'main').length;
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`ev:join:${ev.id}`)
        .setLabel(mainCount >= ev.capacity ? 'Waitlist' : 'Join')
        .setStyle(ButtonStyle.Success)
        .setDisabled(closed),
      new ButtonBuilder()
        .setCustomId(`ev:leave:${ev.id}`)
        .setLabel('Leave')
        .setStyle(ButtonStyle.Danger)
        .setDisabled(closed),
    ),
  ];
}

export async function postEvent(client, event) {
  const channel = await client.channels.fetch(event.channel_id).catch(() => null);
  if (!channel?.isTextBased() || typeof channel.send !== 'function') {
    throw new Error('Channel not found or not a text channel.');
  }
  const signups = getSignups(event.id);
  const msg = await channel.send({
    embeds: [buildEventEmbed(event, signups)],
    components: buildEventRows(event, signups),
    files: usesBanner(event) ? [BANNER] : [],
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
      // Replace rather than append, so edits never stack duplicate banners.
      files: usesBanner(ev) ? [BANNER] : [],
      attachments: [],
      allowedMentions: { parse: [] },
    });
  } catch (err) {
    console.warn(`Failed to update message for event #${eventId}:`, err.message ?? err);
  }
}

// Removes the post and the event (signups cascade). A recurring series ends with it.
export async function removeEvent(client, ev) {
  if (ev.message_id) {
    try {
      const channel = await client.channels.fetch(ev.channel_id);
      await channel.messages.delete(ev.message_id);
    } catch (err) {
      // 10003 / 10008: channel or message already gone. Anything else keeps the event.
      if (err.code !== 10003 && err.code !== 10008) throw err;
    }
  }
  deleteEvent(ev.id);
}

// ---------- signup logic ----------

const isClosed = (ev) => ev.status !== 'open' || Date.now() >= ev.start_at;

export function fillFromWaitlist(eventId) {
  const ev = getEvent(eventId);
  if (!ev || isClosed(ev)) return [];
  const promoted = [];
  for (;;) {
    const all = getSignups(eventId);
    const mainCount = all.filter((s) => s.status === 'main').length;
    if (mainCount >= ev.capacity) break;
    // Waitlisted players who no longer meet the gear requirement are skipped.
    const candidate = forStatus(all, 'waitlist').find((s) => s.ap >= ev.min_ap && s.dp >= ev.min_dp);
    if (!candidate) break;
    setSignupStatus(eventId, candidate.user_id, 'main');
    promoted.push(candidate.user_id);
  }
  return promoted;
}

export function signUp(eventId, userId) {
  const ev = getEvent(eventId);
  if (!ev) return { ok: false, message: 'Event not found.' };
  if (ev.status !== 'open') return { ok: false, message: 'This event is cancelled.' };
  if (Date.now() >= ev.start_at) return { ok: false, message: 'Event has started, signups are closed.' };

  const profile = getProfile(ev.guild_id, userId);
  if (!profile) return { ok: false, message: 'No BDO profile yet. Set it with `/profile set` first.' };
  if (profile.ap < ev.min_ap || profile.dp < ev.min_dp) {
    return {
      ok: false,
      message: `Your gear does not meet the requirement. Required: ${reqText(ev)}. Yours: AP ${profile.ap} / DP ${profile.dp}.`,
    };
  }

  const existing = getSignup(eventId, userId);
  const before = getSignups(eventId);
  if (existing?.status === 'main') return { ok: false, message: 'You are already signed up.' };
  if (existing?.status === 'waitlist') {
    const pos = forStatus(before, 'waitlist').findIndex((s) => s.user_id === userId) + 1;
    return { ok: false, message: `You are already on the waitlist (position ${pos}).` };
  }

  const mainCount = before.filter((s) => s.status === 'main').length;
  const status = mainCount >= ev.capacity ? 'waitlist' : 'main';
  upsertSignup({
    event_id: eventId, user_id: userId, status, class: profile.class, spec: profile.spec,
    level: profile.level, ap: profile.ap, dp: profile.dp, joined_at: Date.now(),
  });

  if (status === 'main') return { ok: true, status, message: `✅ Signed up (${mainCount + 1}/${ev.capacity}).` };
  const pos = forStatus(getSignups(eventId), 'waitlist').findIndex((s) => s.user_id === userId) + 1;
  return { ok: true, status, message: `🕒 Event is full, you are on the waitlist (position ${pos}).` };
}

export function leaveSignup(eventId, userId) {
  const ev = getEvent(eventId);
  if (!ev || isClosed(ev)) return { ok: false, message: 'This event is closed, the roster can no longer change.' };
  const existing = getSignup(eventId, userId);
  if (!existing) return { ok: false, message: 'You are not signed up for this event.' };
  deleteSignupRow(eventId, userId);
  const promoted = existing.status === 'main' ? fillFromWaitlist(eventId) : [];
  const label = existing.status === 'waitlist' ? 'waitlist' : 'event';
  return { ok: true, message: `👋 You left the ${label}.`, promoted };
}

export function kickSignup(eventId, userId) {
  const existing = getSignup(eventId, userId);
  if (!existing) return { ok: false, message: 'That user is not signed up for this event.' };
  deleteSignupRow(eventId, userId);
  const promoted = existing.status === 'main' ? fillFromWaitlist(eventId) : [];
  return { ok: true, message: `👢 <@${userId}> was removed from the event.`, promoted };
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

// ---------- pings ----------

// Replies to the event message, split so a message stays under Discord's 2000 chars / 100 mentions.
// Returns true if at least one message was delivered.
async function pingUsers(client, ev, text, userIds) {
  const channel = await client.channels.fetch(ev.channel_id).catch(() => null);
  if (!channel || typeof channel.send !== 'function') return false;
  const msg = ev.message_id && channel.messages
    ? await channel.messages.fetch(ev.message_id).catch(() => null)
    : null;
  let delivered = false;
  for (let i = 0; i < userIds.length; i += 70) {
    const users = userIds.slice(i, i + 70);
    const payload = {
      content: `${text} ${users.map((id) => `<@${id}>`).join(', ')}`,
      allowedMentions: { users, parse: [] },
    };
    let sent = msg ? await msg.reply(payload).then(() => true, () => false) : false;
    if (!sent) {
      sent = await channel.send(payload).then(() => true, (err) => {
        console.warn(`Failed to ping for event #${ev.id}:`, err.message ?? err);
        return false;
      });
    }
    delivered ||= sent;
  }
  return delivered;
}

export async function notifyPromoted(client, eventId, userIds) {
  if (!userIds?.length) return;
  const ev = getEvent(eventId);
  await pingUsers(client, ev, `🎉 Moved from the waitlist into **${ev.title}** (#${ev.id}):`, userIds);
}

export async function handleEventButton(interaction) {
  const [, action, rawId] = String(interaction.customId).split(':');
  const id = Number(rawId);
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const ev = Number.isInteger(id) ? getEvent(id) : null;
  if (!ev || ev.guild_id !== interaction.guildId) {
    return interaction.editReply({ content: 'Event not found.' });
  }

  let res;
  if (action === 'join') res = signUp(id, interaction.user.id);
  else if (action === 'leave') res = leaveSignup(id, interaction.user.id);
  else return interaction.editReply({ content: 'Unknown action.' });

  if (res.ok) {
    await renderEvent(interaction.client, id);
    await notifyPromoted(interaction.client, id, res.promoted);
  }
  return interaction.editReply({ content: res.message });
}

// ---------- scheduler: reminders + recurring events ----------

export async function schedulerTick(client) {
  if (ticking) return;
  ticking = true;
  try {
    const now = Date.now();

    for (const ev of dueReminders(now, Math.max(...REMINDERS))) {
      // reminder_sent = smallest reminder already sent, in minutes (0 = none; 1 = legacy flag).
      const due = Math.min(...REMINDERS.filter((m) => ev.start_at - now <= m * 60000));
      if (ev.reminder_sent > 1 && ev.reminder_sent <= due) continue;
      const users = getSignups(ev.id).filter((s) => s.status === 'main').map((s) => s.user_id);
      const unix = Math.floor(ev.start_at / 1000);
      const ok = !users.length
        || await pingUsers(client, ev, `⏰ **${ev.title}** (#${ev.id}) starts <t:${unix}:R>!`, users);
      // Left unmarked on failure, so the next tick retries.
      if (ok) updateEventFields(ev.id, { reminder_sent: due });
    }

    for (const ev of dueRecurring(now)) {
      const step = ev.recurring === 'daily' ? DAY : 7 * DAY;
      let nextStart = ev.start_at + step;
      while (nextStart <= now) nextStart += step;
      const nextId = insertEvent({
        ...ev, message_id: null, start_at: nextStart, reminder_sent: 0, next_created: 0, status: 'open', created_at: Date.now(),
      });
      try {
        await postEvent(client, getEvent(nextId));
        updateEventFields(ev.id, { next_created: 1 });
      } catch (err) {
        // ponytail: retries every tick, forever if the channel is gone; add backoff if the logs get noisy.
        console.warn(`Failed to post recurring event #${nextId}, will retry:`, err.message ?? err);
        deleteEvent(nextId);
      }
    }
  } finally {
    ticking = false;
  }
}
