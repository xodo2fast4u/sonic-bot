import { emoji as e } from '../../config/config.js';
import { checkPerms } from './_utils.js';
import { jid } from '../../utils/utils.js';

/** @type {import('../../../types/index.js').Command} */
export default {
  cmd: ['tagall'],
  desc: 'Tag all members',

  run: async ({ sonic, msg }, args) => {
    const groupJid = msg.key.remoteJid;
    if (!groupJid) return;
    const meta = await checkPerms(sonic, msg, { admin: true });
    if (!meta) return;

    const participants = meta.participants.filter(
      (/** @type {unknown} */ participant) =>
        participant !== null &&
        typeof participant === 'object' &&
        (('id' in participant && typeof participant.id === 'string') ||
          ('phoneNumber' in participant && typeof participant.phoneNumber === 'string')),
    );
    const memberIds = participants
      .map((participant) => participant.id)
      .filter((id) => typeof id === 'string');

    const mentions = participants
      .map((participant) => `@${jid.getParticipantNumber(participant)}`)
      .join('\n');

    const text = args.length ? `${args.join(' ')}\n\n` : '';

    await sonic.sendMessage(
      groupJid,
      {
        text: `${text}${e.sonic} *Tagging ${memberIds.length} members:*\n\n${mentions}`,
        mentions: memberIds,
      },
      { quoted: msg },
    );
  },
};
