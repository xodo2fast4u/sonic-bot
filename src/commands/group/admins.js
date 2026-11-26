import { emoji as e } from '../../config/config.js';
import { checkPerms } from './_utils.js';
import { jid } from '../../utils/utils.js';

/** @type {import('../../../types/index.js').Command} */
export default {
  cmd: ['admins'],
  desc: 'List group admins',

  run: async ({ sonic, msg }, args) => {
    const meta = await checkPerms(sonic, msg);
    if (!meta) return;
    const groupJid = msg.key.remoteJid;
    if (!groupJid) return;

    const filter = args.join(' ').replace(/[^0-9]/g, '');
    let adminList = meta.participants.filter((participant) => participant.admin);

    if (filter) {
      adminList = adminList.filter((participant) =>
        jid.getParticipantNumber(participant).includes(filter),
      );
    }

    if (!adminList.length) {
      await sonic.sendMessage(
        groupJid,
        { text: `${e.warn} No admins${filter ? ' matching that filter' : ''}.` },
        { quoted: msg },
      );
      return;
    }

    const text = adminList
      .map((participant) => {
        const icon = participant.admin === 'superadmin' ? '👑' : '⭐';
        const display = jid.getParticipantNumber(participant);
        return `${icon} @${display}`;
      })
      .join('\n');

    await sonic.sendMessage(
      groupJid,
      {
        text: `${e.admin} *ADMINS*\n${text}\n`,
        mentions: adminList
          .map((participant) => participant.id)
          .filter((id) => typeof id === 'string'),
      },
      { quoted: msg },
    );
  },
};
