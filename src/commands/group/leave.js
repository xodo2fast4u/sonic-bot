import { emoji as e } from '../../config/config.js';
import { jid, send } from '../../utils/utils.js';
import { checkPerms } from './_utils.js';

/** @type {import('../../../types/index.js').Command} */
export default {
  cmd: ['leave'],
  desc: 'Leave group',

  run: async ({ sonic, msg }, args) => {
    const remoteJid = msg.key.remoteJid;
    const groupJid = args[0] ? jid.toUser(args[0]) : remoteJid;

    if (!groupJid || !jid.isGroup(groupJid)) {
      await send.text(sonic, msg, `${e.cross} Group only!`);
      return;
    }

    const metadata = await checkPerms(sonic, msg, { admin: true });
    if (!metadata) return;

    await send.text(sonic, msg, `${e.sonic} Goodbye! ${e.speed}`);
    await sonic.groupLeave(groupJid);
  },
};
