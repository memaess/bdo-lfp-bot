export class UserError extends Error {}

export const CLASSES = [
  "Warrior",
  "Ranger",
  "Sorceress",
  "Berserker",
  "Valkyrie",
  "Musa",
  "Maehwa",
  "Ninja",
  "Kunoichi",
  "Witch",
  "Wizard",
  "Dark Knight",
  "Striker",
  "Mystic",
  "Lahn",
  "Archer",
  "Shai",
  "Guardian",
  "Hashashin",
  "Nova",
  "Sage",
  "Corsair",
  "Drakania",
  "Woosa",
  "Maegu",
  "Scholar",
  "Dosa",
  "Deadeye",
  "Wukong",
];

export const CONTENT = {
  grind: {
    label: "Grind Spot",
    emoji: "⚔️",
    color: 0xe67e22,
    spots: [
      "Mirumok Ruins",
      "Gyfin Rhasia Temple",
      "Gyfin Rhasia Underground",
      "Oluns Valley",
      "Crypt of Resting Thoughts",
      "Tunkuta",
      "Ash Forest",
      "Hystria Ruins",
      "Aakman Temple",
      "Star's End",
      "Kratuga Ancient Ruins",
      "Upper Sycraia",
      "Lower Sycraia",
      "Thornwood Forest",
      "Sherekhan Necropolis",
      "Pila Ku Jail",
      "Roud Sulfur Mine",
      "Manshaum Forest",
      "Forest Ronaros",
      "Blood Wolf Settlement",
      "Fadus Habitat",
      "Bashim Base",
      "Cadry Ruins",
      "Desert Naga Temple",
      "Titium Valley",
      "Crescent Shrine",
      "Gahaz Bandit's Lair",
      "Quint Hill",
      "Shultz Guard",
      "Waragon Nest",
      "Basilisk Den",
      "Saunil Camp",
      "Hexe Sanctuary",
      "Abandoned Monastery",
      "Elvia Orc Camp",
      "Elvia Castle Ruins",
      "Elvia Biraghi Den",
    ],
  },
  scroll: {
    label: "Boss Scroll",
    emoji: "📜",
    color: 0x9b59b6,
    spots: [
      "Ancient Relic Scroll",
      "Boss Summon Scroll",
      "Secret Scroll",
      "Pila Fe Scroll",
    ],
  },
  atoraxxion: {
    label: "Atoraxxion",
    emoji: "🏛️",
    color: 0x1abc9c,
    spots: ["Vahmalkea", "Sycrakea", "Yolunakea", "Orzekea"],
  },
  guildboss: {
    label: "Guild Boss",
    emoji: "🐉",
    color: 0xe74c3c,
    spots: ["Guild Boss", "Khan", "Garmoth", "Offin", "Ancient Kutum"],
  },
  nodewar: {
    label: "Node War / Siege",
    emoji: "🏰",
    color: 0x3498db,
    spots: [
      "Node War",
      "Siege",
      "Tier 1 Node War",
      "Tier 2 Node War",
      "Tier 3 Node War",
    ],
  },
  other: {
    label: "Lainnya",
    emoji: "🎮",
    color: 0x95a5a6,
    spots: [],
  },
};

export const RECURRING_LABEL = {
  none: "Tidak",
  daily: "Harian",
  weekly: "Mingguan",
};

export function cleanLine(raw, label, max) {
  const s = String(raw ?? "")
    .trim()
    .replace(/\s+/g, " ");
  if (!s) throw new UserError(`${label} tidak boleh kosong.`);
  if (s.length > max) throw new UserError(`${label} maksimal ${max} karakter.`);
  return s;
}

export function cleanText(raw, label, max) {
  const s = String(raw ?? "").trim();
  if (s.length > max) throw new UserError(`${label} maksimal ${max} karakter.`);
  return s;
}

const WIB_OFFSET = 7 * 3600_000;

export function parseWaktu(input, now = Date.now()) {
  const s = String(input ?? "").trim();
  if (/^\d{10}$/.test(s)) return { ok: true, ts: Number(s) * 1000 };
  if (/^\d{13}$/.test(s)) return { ok: true, ts: Number(s) };

  const m = s.match(
    /^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\s+(\d{1,2})[:.](\d{2})$/,
  );
  if (!m)
    return {
      ok: false,
      error:
        "Format waktu salah. Contoh: 25/12 20:00 (WIB) atau unix timestamp (detik).",
    };

  const d = Number(m[1]),
    mo = Number(m[2]),
    h = Number(m[4]),
    mi = Number(m[5]);
  let year = m[3] ? Number(m[3]) : null;
  if (year !== null && year < 100) year += 2000;
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) {
    return { ok: false, error: "Tanggal/jam tidak valid." };
  }
  const dayExists = (y) => {
    const t = new Date(Date.UTC(y, mo - 1, d));
    return t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
  };
  const toTs = (y) => Date.UTC(y, mo - 1, d, h - 7, mi);

  if (year !== null) {
    if (!dayExists(year)) return { ok: false, error: "Tanggal tidak valid." };
    return { ok: true, ts: toTs(year) };
  }

  const yearNowWib = new Date(now + WIB_OFFSET).getUTCFullYear();
  if (!dayExists(yearNowWib))
    return { ok: false, error: "Tanggal tidak valid." };
  let ts = toTs(yearNowWib);
  if (ts < now) {
    if (!dayExists(yearNowWib + 1))
      return { ok: false, error: "Tanggal tidak valid." };
    const next = toTs(yearNowWib + 1);
    if (next - now > 180 * 86400_000)
      return { ok: false, error: "Waktu sudah lewat." };
    ts = next;
  }
  return { ok: true, ts };
}

export function requireFutureWaktu(input, now = Date.now()) {
  const res = parseWaktu(input, now);
  if (!res.ok) throw new UserError(res.error);
  if (res.ts <= now) throw new UserError("Waktu harus di masa depan.");
  return res.ts;
}

export function normalizeClass(raw) {
  const s = cleanLine(raw, "Class", 30);
  return CLASSES.find((c) => c.toLowerCase() === s.toLowerCase()) ?? s;
}

export function parseEventId(raw) {
  const m = String(raw ?? "")
    .trim()
    .match(/^#?(\d+)$/);
  if (!m)
    throw new UserError("ID event harus berupa angka, contoh: 12 atau #12.");
  return Number(m[1]);
}

export function validateEventConfig({
  title,
  capacity,
  min_ap,
  min_dp,
  recurring,
  reminder_minutes,
  start_at,
  now = Date.now(),
}) {
  const c = {
    title: cleanLine(title, "Judul", 100),
    capacity: Number(capacity),
    min_ap: Number(min_ap ?? 0),
    min_dp: Number(min_dp ?? 0),
    recurring: recurring ?? "none",
    reminder_minutes: Number(reminder_minutes ?? 30),
    start_at: Number(start_at),
  };
  if (!Number.isInteger(c.capacity) || c.capacity < 2 || c.capacity > 100)
    throw new UserError("Kapasitas harus 2-100.");
  if (!Number.isInteger(c.min_ap) || c.min_ap < 0 || c.min_ap > 1000)
    throw new UserError("Minimal AP harus 0-1000.");
  if (!Number.isInteger(c.min_dp) || c.min_dp < 0 || c.min_dp > 1000)
    throw new UserError("Minimal DP harus 0-1000.");
  if (!["none", "daily", "weekly"].includes(c.recurring))
    throw new UserError("Opsi ulang tidak dikenal.");
  if (
    !Number.isInteger(c.reminder_minutes) ||
    c.reminder_minutes < 0 ||
    c.reminder_minutes > 1440
  ) {
    throw new UserError("Pengingat harus 0-1440 menit.");
  }
  if (!Number.isFinite(c.start_at) || c.start_at <= now)
    throw new UserError("Waktu harus di masa depan.");
  return c;
}
