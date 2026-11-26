import { emoji as e } from '../../config/config.js';
import { send, jid } from '../../utils/utils.js';
import { checkPerms } from './_utils.js';

/** @type {import('../../../types/index.js').Command} */
export default {
  cmd: ['ginfo'],
  desc: 'Group information',

  run: async ({ sonic, msg }, args) => {
    const meta = await checkPerms(sonic, msg);
    if (!meta) return;

    const participants = meta.participants.filter(
      (/** @type {unknown} */ participant) =>
        participant !== null && typeof participant === 'object' && 'admin' in participant,
    );
    const admins = participants.filter((participant) => Boolean(participant.admin)).length;
    const created = meta.creation ? new Date(meta.creation * 1000).toLocaleDateString() : 'Unknown';

    const ownerDisplay = meta.ownerPn
      ? jid.fromUser(meta.ownerPn)
      : meta.owner
        ? jid.fromUser(meta.owner)
        : 'Unknown';

    const note = args.length ? `\n${e.info} Note: ${args.join(' ')}` : '';

    await send.text(
      sonic,
      msg,
      `
${e.group} *GROUP INFO*
${e.star} Name: ${meta.subject}
${e.user} Members: ${participants.length}
${e.admin} Admins: ${admins}
${e.admin} Owner: +${ownerDisplay}
${e.time} Created: ${created}
${e.info} Desc: ${meta.desc || 'None'}${note}
`.trim(),
    );
  },
};
