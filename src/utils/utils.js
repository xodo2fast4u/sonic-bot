import {
  jidDecode,
  jidEncode,
  isJidGroup,
  isJidStatusBroadcast,
  isJidNewsletter,
  isPnUser,
  isLidUser,
  isJidMetaAI,
  isJidBot,
  jidNormalizedUser,
  extractMessageContent,
} from 'baileys';
import { getOwner } from '../config/config.js';
import { state } from '../core/state.js';
import { container } from '../core/container.js';

/** @param {unknown} jidStr */
const userDigitsFromJid = (jidStr) => {
  if (!jidStr || typeof jidStr !== 'string') return '';
  if (/^\d+$/.test(jidStr)) return jidStr;
  const decoded = jidDecode(jidStr);
  if (decoded?.user) return decoded.user;
  return (jidStr.split('@').shift() ?? '').replace(/[^0-9]/g, '') || '';
};

/** @param {unknown} value @returns {string} */
const stringJidFromValue = (value) => {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return '';

  const record = /** @type {Record<string, unknown>} */ (value);
  for (const key of ['jid', 'id', 'phoneNumber']) {
    if (typeof record[key] === 'string') return record[key];
  }

  return '';
};

export const jid = {
  /** @param {unknown} rawJid */
  decode: (/** @type {string} */ rawJid) => jidDecode(rawJid),

  /** @param {string} user @param {Parameters<typeof jidEncode>[1]} server @param {number} [device] @param {number} [agent] */
  encode: (user, server, device, agent) => jidEncode(user, server, device, agent),

  /** @param {string} num */
  toUser: (num) => jidEncode(num?.replace(/[^0-9]/g, ''), 's.whatsapp.net'),

  fromUser: userDigitsFromJid,

  /** @param {unknown} jidStr */
  isGroup: (jidStr) => typeof jidStr === 'string' && isJidGroup(jidStr),

  /** @param {unknown} jidStr */
  isPN: (jidStr) => typeof jidStr === 'string' && isPnUser(jidStr),

  /** @param {unknown} jidStr */
  isLID: (jidStr) => typeof jidStr === 'string' && isLidUser(jidStr),

  /** @param {unknown} jidStr */
  isNewsletter: (jidStr) => typeof jidStr === 'string' && isJidNewsletter(jidStr),

  /** @param {unknown} jidStr */
  isStatus: (jidStr) => typeof jidStr === 'string' && isJidStatusBroadcast(jidStr),

  /** @param {unknown} jidStr */
  isBot: (jidStr) => typeof jidStr === 'string' && isJidBot(jidStr),

  /** @param {unknown} jidStr */
  isMetaAI: (jidStr) => typeof jidStr === 'string' && isJidMetaAI(jidStr),

  /**
   * Determine the sender of a message. In groups, the participant field holds the sender.
   * LIDs provide an alternative JID (participantAlt/remoteJidAlt) which we use
   * to maintain consistency across different message sources.
   * @param {import('baileys').WAMessage} msg
   * @param {import('baileys').WASocket} [sonic]
   */
  getSender: (msg, sonic) => {
    const key = msg.key || {};

    if (key.fromMe) {
      const ownJid = stringJidFromValue(sonic?.user?.id);
      if (ownJid) return ownJid;
    }

    let candidate = stringJidFromValue(key.remoteJid);
    if (typeof key.remoteJid === 'string' && isJidGroup(key.remoteJid)) {
      candidate = stringJidFromValue(key.participantAlt || key.participant || key.remoteJid);
      if (typeof key.participant === 'string' && isLidUser(key.participant) && key.participantAlt) {
        candidate = stringJidFromValue(key.participantAlt);
      } else if (
        typeof key.participant === 'string' &&
        isLidUser(key.participant) &&
        userDigitsFromJid(key.participant) === userDigitsFromJid(sonic?.user?.lid)
      ) {
        candidate = stringJidFromValue(sonic?.user?.id);
      }
    } else if (typeof key.remoteJid === 'string' && isLidUser(key.remoteJid) && key.remoteJidAlt) {
      candidate = stringJidFromValue(key.remoteJidAlt);
    }

    return candidate;
  },

  /** @param {{id?: string, phoneNumber?: string}} participant */
  getParticipantNumber: (participant) => {
    if (participant.phoneNumber) {
      return userDigitsFromJid(participant.phoneNumber);
    }
    return userDigitsFromJid(participant.id);
  },

  /** @param {string} jidStr */
  normalize: (jidStr) => {
    const normalized = jidNormalizedUser(jidStr) || '';
    const [user, server] = normalized.split('@');
    return user && server ? `${user}@${server.toLowerCase()}` : normalized;
  },
};

/** @param {import('baileys').WAMessage} msg */
export const getText = (msg) => {
  const m = extractMessageContent(msg.message);
  return (
    m?.conversation ||
    m?.extendedTextMessage?.text ||
    m?.imageMessage?.caption ||
    m?.videoMessage?.caption ||
    ''
  );
};

/**
 * @typedef {Object} IContextInfo
 * @property {string[]} [mentionedJid]
 * @property {string} [participant]
 * @property {string} [quotedParticipantAlt]
 */

/**
 * Resolve a LID JID to its real phone number JID by looking it up in the
 * group's participant list. WhatsApp does not send a PN alongside a plain
 * @mention the way it does for a quoted participant (quotedParticipantAlt),
 * so a mentioned LID can only be resolved against cached group metadata.
 * @param {string} lidJid
 * @param {import('baileys').WASocket|undefined} sonic
 * @param {import('baileys').WAMessage} msg
 */
const resolveLidAgainstGroup = async (lidJid, sonic, msg) => {
  if (!sonic || typeof sonic.groupMetadata !== 'function') return lidJid;

  const groupJid = msg?.key?.remoteJid;
  if (!groupJid || !isJidGroup(groupJid)) return lidJid;

  try {
    const metadata = await sonic.groupMetadata(groupJid);
    const participant = metadata?.participants?.find(
      (p) =>
        stringJidFromValue(p.id) === lidJid || ('lid' in p && stringJidFromValue(p.lid) === lidJid),
    );

    const participantJid =
      participant && 'jid' in participant && typeof participant.jid === 'string'
        ? participant.jid
        : undefined;
    const participantId = stringJidFromValue(participant?.id);
    const resolved =
      participant?.phoneNumber ||
      participantJid ||
      (isPnUser(participantId) ? participantId : undefined);
    if (resolved && typeof resolved === 'string' && !isLidUser(resolved)) {
      return resolved;
    }
  } catch {
    return lidJid;
  }

  return lidJid;
};

/**
 * Extract the target JID for an interactive message: the mentioned user or the sender
 * of the quoted message. Pass sonic so a mentioned LID can be resolved to a real
 * phone number JID via the group's participant list, otherwise a mention in an
 * LID addressed group will return the LID instead of the user's number.
 * @param {import('baileys').WAMessage} msg
 * @param {import('baileys').WASocket} [sonic]
 */
export const getTarget = async (msg, sonic) => {
  const m = extractMessageContent(msg?.message);
  const ctx = /** @type {IContextInfo|undefined} */ (m?.extendedTextMessage?.contextInfo);

  let target = null;

  if (ctx?.mentionedJid?.length) {
    target = ctx.mentionedJid[0];
  } else if (ctx?.participant) {
    if (isLidUser(ctx.participant) && ctx.quotedParticipantAlt) {
      target = ctx.quotedParticipantAlt;
    } else {
      target = ctx.participant;
    }
  }

  if (target && isLidUser(target)) {
    if (ctx?.quotedParticipantAlt) {
      target = ctx.quotedParticipantAlt;
    } else {
      target = await resolveLidAgainstGroup(target, sonic, msg);
    }
  }

  return target;
};

/**
 * Check if a given user JID is registered as the bot owner.
 * @param {string|undefined} userJid
 * @param {import('baileys').WASocket} [sonic]
 * @param {import('baileys').WAMessage} [msg]
 */
export const isOwner = (userJid, sonic, msg) => {
  const owner = process.env['OWNER_NUMBER']?.trim() || getOwner();
  if (!owner) return false;

  const ownerNumbers = owner
    .split(',')
    .map((num) => num.replace(/[^0-9]/g, ''))
    .filter(Boolean);

  const candidates = new Set();

  if (userJid) {
    candidates.add(userDigitsFromJid(userJid));
    candidates.add(stringJidFromValue(userJid));
  }

  if (msg?.key) {
    const { participant, participantAlt, remoteJid, remoteJidAlt } = msg.key;
    if (participant) {
      candidates.add(userDigitsFromJid(participant));
      candidates.add(stringJidFromValue(participant));
    }
    if (participantAlt) {
      candidates.add(userDigitsFromJid(participantAlt));
      candidates.add(stringJidFromValue(participantAlt));
    }
    if (remoteJid) {
      candidates.add(userDigitsFromJid(remoteJid));
      candidates.add(stringJidFromValue(remoteJid));
    }
    if (remoteJidAlt) {
      candidates.add(userDigitsFromJid(remoteJidAlt));
      candidates.add(stringJidFromValue(remoteJidAlt));
    }
  }

  const ownJids = [sonic?.user?.id, sonic?.user?.lid].map(stringJidFromValue).filter(Boolean);
  for (const candidate of candidates) {
    if (ownJids.includes(candidate)) return true;
    if (ownerNumbers.includes(candidate)) return true;
  }

  return false;
};

/**
 * Resolve the sender of a message with fallback chain.
 * jid.getSender handles LID/group logic internally but this adds
 * an additional fallback for edge cases where the primary method fails.
 * @param {import('baileys').WAMessage} msg
 * @param {import('baileys').WASocket} [sonic]
 */
export const resolveSender = (msg, sonic) => {
  let sender = jid.getSender(msg, sonic) || msg.key.participant || msg.key.remoteJid;

  if (msg.key.fromMe && jid.isGroup(msg.key.remoteJid) && !sonic?.user?.id) {
    const owner = process.env['OWNER_NUMBER']?.trim() || getOwner();
    if (owner) sender = jid.toUser(owner);
  }

  return typeof sender === 'string' ? sender : '';
};

/** @param {import('baileys').WAMessage} msg */
const getRemoteJid = (msg) => {
  const remoteJid = msg.key.remoteJid;
  if (!remoteJid) throw new Error('Cannot send a message without a remote JID');
  return remoteJid;
};

export const format = {
  getUptime: () => {
    const seconds = (Date.now() - state.startTime) / 1000;
    return format.uptime(seconds);
  },

  /** @param {number} seconds */
  uptime: (seconds) => {
    /** @type {[number,string][]} */
    const units = [
      [86400, 'd'],
      [3600, 'h'],
      [60, 'm'],
      [1, 's'],
    ];

    let remaining = seconds;
    return (
      units
        .map(([div, unit]) => {
          const val = Math.floor(remaining / div);
          remaining %= div;
          return val ? `${val}${unit}` : '';
        })
        .filter(Boolean)
        .join(' ') || '0s'
    );
  },

  /** @param {number} bytes */
  bytes: (bytes) => {
    if (!bytes) return '0 B';
    const i = Math.floor(Math.log(bytes) / Math.log(1024));
    return `${(bytes / 1024 ** i).toFixed(2)} ${['B', 'KB', 'MB', 'GB'][i]}`;
  },
};

export const send = {
  /** @param {import('baileys').WASocket} sonic @param {import('baileys').WAMessage} msg @param {string} text */
  text: (sonic, msg, text) => sonic.sendMessage(getRemoteJid(msg), { text }, { quoted: msg }),

  /** @param {import('baileys').WASocket} sonic @param {import('baileys').WAMessage} msg @param {string} text @param {string[]} mentions */
  mention: (sonic, msg, text, mentions) =>
    sonic.sendMessage(getRemoteJid(msg), { text, mentions }, { quoted: msg }),

  /** @param {import('baileys').WASocket} sonic @param {import('baileys').WAMessage} msg @param {string} displayName @param {string[]} phoneNumbers */
  contact: (sonic, msg, displayName, phoneNumbers) => {
    const contacts = phoneNumbers
      .map((phoneNumber) => String(phoneNumber).replace(/[^0-9]/g, ''))
      .filter(Boolean)
      .map((phoneNumber) => ({
        displayName,
        vcard: [
          'BEGIN:VCARD',
          'VERSION:3.0',
          `FN:${displayName}`,
          `TEL;type=CELL;type=VOICE;waid=${phoneNumber}:${phoneNumber}`,
          'END:VCARD',
        ].join('\n'),
      }));

    return sonic.sendMessage(
      getRemoteJid(msg),
      {
        contacts: {
          displayName,
          contacts,
        },
      },
      { quoted: msg },
    );
  },

  /** @param {import('baileys').WASocket} sonic @param {import('baileys').WAMessage} msg @param {import('baileys').WAMessage['key']} key @param {string} text @param {string[]} [mentions] */
  edit: (sonic, msg, key, text, mentions = []) =>
    sonic.sendMessage(getRemoteJid(msg), {
      text,
      edit: key,
      ...(mentions.length ? { mentions } : {}),
    }),

  /** @param {import('baileys').WASocket} sonic @param {import('baileys').WAMessage} msg @param {string} emoji @param {import('baileys').WAMessage['key']} [key] */
  react: (sonic, msg, emoji, key = msg.key) =>
    sonic.sendMessage(getRemoteJid(msg), {
      react: { text: emoji, key },
    }),

  /**
   * @param {import('baileys').WASocket} sonic
   * @param {import('baileys').WAMessage} msg
   * @param {string|Buffer} source
   * @param {string} caption
   * @param {string} [mimetype]
   * @param {string[]} [mentions]
   */
  image: (sonic, msg, source, caption = '', mimetype, mentions = []) =>
    sonic.sendMessage(
      getRemoteJid(msg),
      {
        image: typeof source === 'string' ? { url: source } : source,
        caption,
        ...(mimetype ? { mimetype } : {}),
        ...(mentions.length ? { mentions } : {}),
      },
      { quoted: msg },
    ),

  /**
   * @param {import('baileys').WASocket} sonic
   * @param {string} remoteJid
   * @param {string|Buffer} source
   * @param {string} caption
   * @param {string[]} [mentions]
   * @param {import('baileys').WAMessage} [quoted]
   */
  viewOnceImage: async (sonic, remoteJid, source, caption, mentions = [], quoted) => {
    const imageContent = {
      image: typeof source === 'string' ? { url: source } : source,
      caption,
      viewOnce: true,
      ...(mentions.length ? { mentions } : {}),
    };
    const textContent = {
      text: caption,
      ...(mentions.length ? { mentions } : {}),
    };

    try {
      return quoted
        ? await sonic.sendMessage(remoteJid, imageContent, { quoted })
        : await sonic.sendMessage(remoteJid, imageContent);
    } catch {
      return quoted
        ? sonic.sendMessage(remoteJid, textContent, { quoted })
        : sonic.sendMessage(remoteJid, textContent);
    }
  },

  /** @param {import('baileys').WASocket} sonic @param {import('baileys').WAMessage} msg @param {Buffer} sticker */
  sticker: (sonic, msg, sticker) =>
    sonic.sendMessage(getRemoteJid(msg), { sticker }, { quoted: msg }),

  /**
   * @param {import('baileys').WASocket} sonic
   * @param {import('baileys').WAMessage} msg
   * @param {Buffer} audio
   * @param {Uint8Array} waveform
   * @param {number} seconds
   */
  voice: (sonic, msg, audio, waveform, seconds) => {
    const content = {
      audio,
      mimetype: 'audio/ogg; codecs=opus',
      ptt: true,
      waveform,
      seconds,
    };
    return sonic.sendMessage(getRemoteJid(msg), content, { quoted: msg });
  },
};

container.singleton('utils', () => ({
  jid,
  getText,
  getTarget,
  isOwner,
  resolveSender,
  format,
  send,
}));
