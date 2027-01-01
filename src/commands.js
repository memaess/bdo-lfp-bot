import {
  ChannelType, EmbedBuilder, InteractionContextType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder,
} from 'discord.js';
import {
  CLASSES, CONTENT, RECURRING_LABEL, UserError, cleanLine, cleanText, normalizeClass, parseEventId, parseImageUrl,
  requireFutureWaktu, validateEventConfig,
} from './bdo.js';
import {
  deleteEvent, deleteTemplate, getEvent, getProfile, getSignups, getTemplate, insertEvent,
  listTemplates, listUpcomingEvents, saveTemplate, setProfile, updateEventFields,
} from './db.js';
import { kickSignup, notifyPromoted, postEvent, rebalanceCapacity, removeEvent, renderEvent } from './events.js';

const typeChoices = Object.entries(CONTENT).map(([value, t]) => ({ name: `${t.emoji} ${t.label}`.slice(0, 100), value }));

const profil = new SlashCommandBuilder()
  .setName('profile')
  .setDescription('BDO profile: class, AP, DP')
  .addSubcommand((s) => s.setName('view').setDescription('View a BDO profile')
    .addUserOption((o) => o.setName('user').setDescription('Another user (optional)')))
  .addSubcommand((s) => s.setName('set').setDescription('Set or update your BDO profile')
    .addStringOption((o) => o.setName('class').setDescription('BDO class').setRequired(true).setAutocomplete(true))
    .addIntegerOption((o) => o.setName('ap').setDescription('Attack Power').setRequired(true).setMinValue(0).setMaxValue(1000))
    .addIntegerOption((o) => o.setName('dp').setDescription('Defense Power').setRequired(true).setMinValue(0).setMaxValue(1000))
    .addStringOption((o) => o.setName('spec').setDescription('Awakening / Succession').addChoices(
      { name: 'Awakening', value: 'Awakening' }, { name: 'Succession', value: 'Succession' }, { name: 'None (e.g. Shai)', value: 'None' }))
    .addIntegerOption((o) => o.setName('level').setDescription('Character level').setMinValue(1).setMaxValue(100)))
  .setContexts(InteractionContextType.Guild);

const event = new SlashCommandBuilder()
  .setName('event')
  .setDescription('Manage BDO LFP events')
  .addSubcommand((s) => s.setName('create').setDescription('Create a new LFP event')
    .addStringOption((o) => o.setName('type').setDescription('BDO content type').setRequired(true).addChoices(...typeChoices))
    .addStringOption((o) => o.setName('title').setDescription('Event title').setRequired(true).setMaxLength(100))
    .addStringOption((o) => o.setName('time').setDescription('DD/MM HH:mm (UTC+7) or unix timestamp in seconds').setRequired(true))
    .addIntegerOption((o) => o.setName('capacity').setDescription('Member slots (default 5)').setMinValue(2).setMaxValue(100))
    .addStringOption((o) => o.setName('location').setDescription('Spot / location (optional)').setAutocomplete(true).setMaxLength(100))
    .addIntegerOption((o) => o.setName('min_ap').setDescription('Minimum AP (0 = none)').setMinValue(0).setMaxValue(1000))
    .addIntegerOption((o) => o.setName('min_dp').setDescription('Minimum DP (0 = none)').setMinValue(0).setMaxValue(1000))
    .addStringOption((o) => o.setName('description').setDescription('Extra notes (optional)').setMaxLength(1000))
    .addIntegerOption((o) => o.setName('duration').setDescription('Length in minutes (default 120)').setMinValue(15).setMaxValue(1440))
    .addStringOption((o) => o.setName('image').setDescription('Banner image link (https://)'))
    .addRoleOption((o) => o.setName('role').setDescription('Role shown on the event (not pinged)'))
    .addStringOption((o) => o.setName('repeat').setDescription('Repeat automatically')
      .addChoices({ name: 'No', value: 'none' }, { name: 'Daily', value: 'daily' }, { name: 'Weekly', value: 'weekly' }))
    .addChannelOption((o) => o.setName('channel').setDescription('Channel to post in (default: this one)')
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)))
  .addSubcommand((s) => s.setName('edit').setDescription('Edit an event (leader / Manage Server)')
    .addStringOption((o) => o.setName('id').setDescription('Event ID, e.g. 12').setRequired(true))
    .addStringOption((o) => o.setName('title').setDescription('New title').setMaxLength(100))
    .addStringOption((o) => o.setName('time').setDescription('New time: DD/MM HH:mm (UTC+7) or unix timestamp'))
    .addIntegerOption((o) => o.setName('capacity').setDescription('New capacity').setMinValue(2).setMaxValue(100))
    .addStringOption((o) => o.setName('location').setDescription('New location / spot').setAutocomplete(true).setMaxLength(100))
    .addIntegerOption((o) => o.setName('min_ap').setDescription('New minimum AP').setMinValue(0).setMaxValue(1000))
    .addIntegerOption((o) => o.setName('min_dp').setDescription('New minimum DP').setMinValue(0).setMaxValue(1000))
    .addStringOption((o) => o.setName('description').setDescription('New description').setMaxLength(1000))
    .addIntegerOption((o) => o.setName('duration').setDescription('Length in minutes (default 120)').setMinValue(15).setMaxValue(1440))
    .addStringOption((o) => o.setName('image').setDescription('Banner image link (https://)'))
    .addRoleOption((o) => o.setName('role').setDescription('Role shown on the event (not pinged)'))
    .addStringOption((o) => o.setName('repeat').setDescription('Change repeat')
      .addChoices({ name: 'No', value: 'none' }, { name: 'Daily', value: 'daily' }, { name: 'Weekly', value: 'weekly' })))
  .addSubcommand((s) => s.setName('cancel').setDescription('Cancel an event (leader / Manage Server)')
    .addStringOption((o) => o.setName('id').setDescription('Event ID').setRequired(true))
    .addBooleanOption((o) => o.setName('stop_series').setDescription('Recurring events: also stop all future repeats')))
  .addSubcommand((s) => s.setName('delete').setDescription('Delete a wrongly made event and its post (leader / Manage Server)')
    .addStringOption((o) => o.setName('id').setDescription('Event ID').setRequired(true)))
  .addSubcommand((s) => s.setName('leader').setDescription('Transfer event leader (leader / Manage Server)')
    .addStringOption((o) => o.setName('id').setDescription('Event ID').setRequired(true))
    .addUserOption((o) => o.setName('user').setDescription('New leader').setRequired(true)))
  .addSubcommand((s) => s.setName('kick').setDescription('Remove a member (leader / Manage Server)')
    .addStringOption((o) => o.setName('id').setDescription('Event ID').setRequired(true))
    .addUserOption((o) => o.setName('user').setDescription('Member to remove').setRequired(true)))
  .addSubcommand((s) => s.setName('list').setDescription('List active events in this server'))
  .setContexts(InteractionContextType.Guild);

const template = new SlashCommandBuilder()
  .setName('template')
  .setDescription('Reusable event templates')
  .addSubcommand((s) => s.setName('save').setDescription('Save an event as a template')
    .addStringOption((o) => o.setName('name').setDescription('Template name').setRequired(true).setMaxLength(50))
    .addStringOption((o) => o.setName('id').setDescription('Source event ID').setRequired(true)))
  .addSubcommand((s) => s.setName('use').setDescription('Create an event from a template')
    .addStringOption((o) => o.setName('name').setDescription('Template name').setRequired(true).setAutocomplete(true))
    .addStringOption((o) => o.setName('time').setDescription('DD/MM HH:mm (UTC+7) or unix timestamp in seconds').setRequired(true))
    .addChannelOption((o) => o.setName('channel').setDescription('Channel to post in (default: this one)')
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)))
  .addSubcommand((s) => s.setName('list').setDescription('List all templates'))
  .addSubcommand((s) => s.setName('delete').setDescription('Delete a template')
    .addStringOption((o) => o.setName('name').setDescription('Template name').setRequired(true).setAutocomplete(true)))
  .setContexts(InteractionContextType.Guild);

const bantuan = new SlashCommandBuilder()
  .setName('help')
  .setDescription('How to use the BDO LFP bot')
  .setContexts(InteractionContextType.Guild);

export const commands = [profil, event, template, bantuan];

// ---------- helpers ----------

function mustEvent(gid, rawId) {
  const ev = getEvent(parseEventId(rawId));
  if (!ev || ev.guild_id !== gid) throw new UserError('Event not found in this server.');
  return ev;
}

function ensureCanManage(interaction, ev) {
  const ok = interaction.user.id === ev.creator_id
    || Boolean(interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild));
  if (!ok) throw new UserError('Only the event leader or a moderator (Manage Server) can do this.');
}

function profileEmbed(p, user) {
  return new EmbedBuilder()
    .setColor(0x2ECC71)
    .setAuthor({ name: user.username, iconURL: user.displayAvatarURL() })
    .setTitle('BDO Profile')
    .addFields(
      { name: 'Class', value: p.class, inline: true },
      { name: 'Spec', value: p.spec || '-', inline: true },
      { name: 'Level', value: p.level != null ? String(p.level) : '-', inline: true },
      { name: 'AP', value: String(p.ap), inline: true },
      { name: 'DP', value: String(p.dp), inline: true },
    )
    .setFooter({ text: 'Last updated' })
    .setTimestamp(new Date(p.updated_at));
}

function targetChannelId(interaction) {
  const ch = interaction.options.getChannel('channel') ?? interaction.channel;
  if (!ch?.isTextBased() || typeof ch.send !== 'function') throw new UserError('I cannot send messages to that channel.');
  // The bot posts on the user's behalf, so the user must be allowed to post there too.
  const send = ch.isThread?.() ? PermissionFlagsBits.SendMessagesInThreads : PermissionFlagsBits.SendMessages;
  if (!ch.permissionsFor(interaction.member)?.has([PermissionFlagsBits.ViewChannel, send])) {
    throw new UserError('You do not have permission to post in that channel.');
  }
  return ch.id;
}

const eventLink = (gid, channelId, msgId) => `https://discord.com/channels/${gid}/${channelId}/${msgId}`;

async function createAndPost(client, guildId, channelId, creatorId, type, cfg, location, description, look) {
  const id = insertEvent({
    ...look, guild_id: guildId, channel_id: channelId, creator_id: creatorId, type,
    title: cfg.title, location, description, start_at: cfg.start_at, capacity: cfg.capacity,
    min_ap: cfg.min_ap, min_dp: cfg.min_dp, recurring: cfg.recurring,
  });
  try {
    const msg = await postEvent(client, getEvent(id));
    return { id, msg };
  } catch (err) {
    deleteEvent(id);
    throw new UserError(`Failed to post the event to the channel: ${err.message ?? err}`);
  }
}

function lookOptions(interaction) {
  const out = {};
  const duration = interaction.options.getInteger('duration');
  if (duration !== null) out.duration = duration;
  const image = interaction.options.getString('image');
  if (image !== null) out.image_url = parseImageUrl(image);
  const role = interaction.options.getRole('role');
  if (role !== null) out.role_id = role.id;
  return out;
}

// ---------- handlers ----------

async function handleProfil(interaction) {
  const gid = interaction.guildId;
  if (interaction.options.getSubcommand() === 'view') {
    const target = interaction.options.getUser('user') ?? interaction.user;
    const p = getProfile(gid, target.id);
    if (!p) {
      return interaction.editReply({
        content: target.id === interaction.user.id
          ? 'No BDO profile yet. Set one with `/profile set`.'
          : `**${target.username}** has no BDO profile yet.`,
      });
    }
    return interaction.editReply({ embeds: [profileEmbed(p, target)] });
  }

  const cls = normalizeClass(interaction.options.getString('class', true));
  const ap = interaction.options.getInteger('ap', true);
  const dp = interaction.options.getInteger('dp', true);
  const spec = interaction.options.getString('spec');
  const level = interaction.options.getInteger('level');
  setProfile({ guild_id: gid, user_id: interaction.user.id, class: cls, spec, level, ap, dp, updated_at: Date.now() });
  return interaction.editReply({
    content: `✅ Profile saved: **${cls}**${spec ? ` (${spec})` : ''} • AP ${ap} / DP ${dp}${level ? ` • Lv ${level}` : ''}.`,
    embeds: [profileEmbed(getProfile(gid, interaction.user.id), interaction.user)],
  });
}

async function handleEvent(interaction, client) {
  const gid = interaction.guildId;
  const sub = interaction.options.getSubcommand();

  if (sub === 'create') {
    const type = interaction.options.getString('type', true);
    if (!CONTENT[type]) throw new UserError('Unknown event type.');
    const startAt = requireFutureWaktu(interaction.options.getString('time', true));
    const cfg = validateEventConfig({
      title: interaction.options.getString('title', true),
      capacity: interaction.options.getInteger('capacity') ?? 5,
      min_ap: interaction.options.getInteger('min_ap') ?? 0,
      min_dp: interaction.options.getInteger('min_dp') ?? 0,
      recurring: interaction.options.getString('repeat') ?? 'none',
      start_at: startAt,
    });
    const locRaw = interaction.options.getString('location');
    const descRaw = interaction.options.getString('description');
    const location = locRaw ? cleanLine(locRaw, 'Location', 100) : null;
    const description = descRaw ? cleanText(descRaw, 'Description', 1000) || null : null;
    const channelId = targetChannelId(interaction);
    const { id, msg } = await createAndPost(client, gid, channelId, interaction.user.id, type, cfg, location, description, lookOptions(interaction));
    return interaction.editReply({ content: `✅ Event **#${id}** created: ${eventLink(gid, channelId, msg.id)}` });
  }

  if (sub === 'list') {
    const events = listUpcomingEvents(gid, Date.now()).slice(0, 10);
    if (!events.length) return interaction.editReply({ content: 'No active events. Create one with `/event create`.' });
    const lines = events.map((e) => {
      const t = CONTENT[e.type] ?? CONTENT.other;
      const main = getSignups(e.id).filter((s) => s.status === 'main').length;
      const link = e.message_id ? ` • [open](${eventLink(gid, e.channel_id, e.message_id)})` : '';
      return `**#${e.id}** ${t.emoji} **${e.title}** — <t:${Math.floor(e.start_at / 1000)}:R> • ${main}/${e.capacity}`
        + `${e.location ? ` • ${e.location}` : ''}${link}`;
    });
    const embed = new EmbedBuilder().setColor(0x3498DB).setTitle('Active LFP Events').setDescription(lines.join('\n').slice(0, 4096));
    return interaction.editReply({ embeds: [embed] });
  }

  const ev = mustEvent(gid, interaction.options.getString('id', true));
  ensureCanManage(interaction, ev);

  if (sub === 'edit') {
    const fields = {};
    const judul = interaction.options.getString('title');
    if (judul !== null) fields.title = cleanLine(judul, 'Title', 100);
    const waktu = interaction.options.getString('time');
    if (waktu !== null) {
      fields.start_at = requireFutureWaktu(waktu);
      fields.reminder_sent = 0;
    }
    const kap = interaction.options.getInteger('capacity');
    if (kap !== null) fields.capacity = kap;
    const lokasi = interaction.options.getString('location');
    if (lokasi !== null) fields.location = cleanLine(lokasi, 'Location', 100);
    const minAp = interaction.options.getInteger('min_ap');
    if (minAp !== null) fields.min_ap = minAp;
    const minDp = interaction.options.getInteger('min_dp');
    if (minDp !== null) fields.min_dp = minDp;
    const desk = interaction.options.getString('description');
    if (desk !== null) fields.description = cleanText(desk, 'Description', 1000) || null;
    const ulang = interaction.options.getString('repeat');
    if (ulang !== null) fields.recurring = ulang;
    Object.assign(fields, lookOptions(interaction));
    if (!Object.keys(fields).length) throw new UserError('No changes provided.');

    updateEventFields(ev.id, fields);
    if (fields.capacity !== undefined || fields.min_ap !== undefined || fields.min_dp !== undefined) {
      const promoted = rebalanceCapacity(ev.id);
      await notifyPromoted(client, ev.id, promoted);
    }
    await renderEvent(client, ev.id);
    return interaction.editReply({ content: `✅ Event **#${ev.id}** updated.` });
  }

  if (sub === 'cancel') {
    const stop = interaction.options.getBoolean('stop_series') ?? false;
    if (ev.status === 'cancelled' || (ev.status === 'skipped' && !stop)) throw new UserError('This event is already cancelled.');
    const skip = ev.recurring !== 'none' && !stop;
    updateEventFields(ev.id, { status: skip ? 'skipped' : 'cancelled' });
    await renderEvent(client, ev.id);
    const note = skip ? ' The series continues; use `stop_series` to end it.' : '';
    return interaction.editReply({ content: `🗑️ Event **#${ev.id}** cancelled.${note}` });
  }

  if (sub === 'delete') {
    await removeEvent(client, ev);
    return interaction.editReply({ content: `🗑️ Event **#${ev.id}** deleted.` });
  }

  if (sub === 'leader') {
    const target = interaction.options.getUser('user', true);
    if (target.bot) throw new UserError('A bot cannot be the leader.');
    if (target.id === ev.creator_id) throw new UserError('That user is already the leader.');
    updateEventFields(ev.id, { creator_id: target.id });
    await renderEvent(client, ev.id);
    return interaction.editReply({ content: `👑 Leader of event **#${ev.id}** is now <@${target.id}>.` });
  }

  if (sub === 'kick') {
    const target = interaction.options.getUser('user', true);
    const res = kickSignup(ev.id, target.id);
    if (!res.ok) throw new UserError(res.message);
    await renderEvent(client, ev.id);
    await notifyPromoted(client, ev.id, res.promoted);
    return interaction.editReply({ content: res.message });
  }

  throw new UserError('Unknown subcommand.');
}

async function handleTemplate(interaction, client) {
  const gid = interaction.guildId;
  const sub = interaction.options.getSubcommand();

  if (sub === 'save') {
    const name = cleanLine(interaction.options.getString('name', true), 'Template name', 50).toLowerCase();
    const ev = mustEvent(gid, interaction.options.getString('id', true));
    ensureCanManage(interaction, ev);
    const config = {
      type: ev.type, title: ev.title, location: ev.location, description: ev.description,
      capacity: ev.capacity, min_ap: ev.min_ap, min_dp: ev.min_dp, recurring: ev.recurring,
      duration: ev.duration, image_url: ev.image_url, role_id: ev.role_id,
    };
    const old = getTemplate(gid, name);
    if (old && old.creator_id !== interaction.user.id && !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
      throw new UserError(`Template \`${name}\` belongs to someone else. Pick another name.`);
    }
    saveTemplate({ guild_id: gid, name, creator_id: interaction.user.id, config });
    return interaction.editReply({ content: `💾 Template \`${name}\` saved from event **#${ev.id}**. Use it with \`/template use\`.` });
  }

  if (sub === 'use') {
    const name = cleanLine(interaction.options.getString('name', true), 'Template name', 50).toLowerCase();
    const tpl = getTemplate(gid, name);
    if (!tpl) throw new UserError(`Template \`${name}\` not found. Check \`/template list\`.`);
    const c = tpl.config;
    const startAt = requireFutureWaktu(interaction.options.getString('time', true));
    const cfg = validateEventConfig({
      title: c.title, capacity: c.capacity, min_ap: c.min_ap, min_dp: c.min_dp,
      recurring: c.recurring, start_at: startAt,
    });
    const channelId = targetChannelId(interaction);
    const { id, msg } = await createAndPost(
      client, gid, channelId, interaction.user.id, CONTENT[c.type] ? c.type : 'other', cfg,
      c.location ? cleanLine(c.location, 'Location', 100) : null,
      c.description ? cleanText(c.description, 'Description', 1000) || null : null,
      { duration: c.duration, image_url: c.image_url, role_id: c.role_id },
    );
    return interaction.editReply({ content: `✅ Event **#${id}** created from template \`${name}\`: ${eventLink(gid, channelId, msg.id)}` });
  }

  if (sub === 'list') {
    const tpls = listTemplates(gid);
    if (!tpls.length) return interaction.editReply({ content: 'No templates yet. Save one with `/template save`.' });
    const lines = tpls.slice(0, 30).map((tpl) => {
      const c = tpl.config;
      const t = CONTENT[c.type] ?? CONTENT.other;
      return `**${tpl.name}** ${t.emoji} — ${c.title} • ${c.capacity} slots`
        + `${c.min_ap ? ` • AP ≥ ${c.min_ap}` : ''}${c.min_dp ? ` • DP ≥ ${c.min_dp}` : ''}`
        + `${c.recurring !== 'none' ? ` • ${RECURRING_LABEL[c.recurring]}` : ''}`;
    });
    const embed = new EmbedBuilder().setColor(0x9B59B6).setTitle('Event Templates').setDescription(lines.join('\n').slice(0, 4096));
    return interaction.editReply({ embeds: [embed] });
  }

  if (sub === 'delete') {
    const name = cleanLine(interaction.options.getString('name', true), 'Template name', 50).toLowerCase();
    const tpl = getTemplate(gid, name);
    if (!tpl) throw new UserError(`Template \`${name}\` not found.`);
    const allowed = tpl.creator_id === interaction.user.id
      || Boolean(interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild));
    if (!allowed) throw new UserError('Only the template creator or a moderator (Manage Server) can delete it.');
    deleteTemplate(gid, name);
    return interaction.editReply({ content: `🗑️ Template \`${name}\` deleted.` });
  }

  throw new UserError('Unknown subcommand.');
}

function helpEmbed() {
  return new EmbedBuilder()
    .setColor(0xE67E22)
    .setTitle('🎮 BDO LFP Bot')
    .setDescription([
      '**Quick start**',
      '1. `/profile set`: enter class, AP, DP (gear is checked when you sign up).',
      '2. `/event create`: Grind Spot, Boss Scroll, Atoraxxion, Guild Boss, Node War/Siege, Black Shrine (BSH), AOB, or Other.',
      '3. Press **Join** / **Leave** on the event. A full event puts you on the **waitlist**; you get pinged if you move up.',
      '4. The event leader or a moderator (Manage Server) can edit, cancel, transfer or kick.',
      '',
      '**Time:** `DD/MM HH:mm` (UTC+7 / WIB) or unix timestamp in seconds. Example: `25/12 20:00`.',
      '**Repeat:** Daily/Weekly; the next event is posted when the current one starts.',
      '**Reminders:** 2 hours, 1 hour, 15 minutes and 5 minutes before start.',
    ].join('\n'))
    .addFields(
      { name: 'Profile', value: '`/profile set` • `/profile view [user]`' },
      { name: 'Event', value: '`/event create` • `/event edit` • `/event cancel` • `/event delete` • `/event leader` • `/event kick` • `/event list`' },
      { name: 'Template', value: '`/template save` • `/template use` • `/template list` • `/template delete`' },
    );
}

export async function executeCommand(interaction, client) {
  if (!interaction.guildId) {
    return interaction.reply({ content: 'This command can only be used in a server.', flags: MessageFlags.Ephemeral });
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    switch (interaction.commandName) {
      case 'profile':
        return await handleProfil(interaction);
      case 'event':
        return await handleEvent(interaction, client);
      case 'template':
        return await handleTemplate(interaction, client);
      case 'help':
        return await interaction.editReply({ embeds: [helpEmbed()] });
      default:
        return await interaction.editReply({ content: 'Unknown command.' });
    }
  } catch (err) {
    if (err instanceof UserError) return interaction.editReply({ content: `❌ ${err.message}` });
    console.error('Command error:', err);
    return interaction.editReply({ content: '❌ Something went wrong while running the command.' }).catch(() => {});
  }
}

export async function handleAutocomplete(interaction) {
  const focused = interaction.options.getFocused(true);
  const q = String(focused.value ?? '').toLowerCase();
  let pool = [];

  if (interaction.commandName === 'profile' && focused.name === 'class') {
    pool = CLASSES;
  } else if (interaction.commandName === 'template') {
    pool = listTemplates(interaction.guildId ?? '').map((t) => t.name);
  } else if (interaction.commandName === 'event' && focused.name === 'location') {
    const sub = interaction.options.getSubcommand(false);
    const type = sub === 'create' ? interaction.options.getString('type') : null;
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
