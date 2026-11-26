import { emoji as e } from '../../config/config.js';
import logger from '../../utils/logger.js';

/** @type {import('../../../types/index.js').Command} */
export default {
  cmd: ['groupmode'],
  desc: 'Change group member add or join approval mode',

  run: async ({ text, sonic, msg }, args) => {
    const sub = args[0]?.toLowerCase();
    if (sub !== 'memberadd' && sub !== 'joinapproval')
      return text(`${e.warn} Use: groupmode <memberadd|joinapproval> <value>`);
    const groupJid = msg.key.remoteJid;
    if (!groupJid) return text(`${e.warn} Run this command in a group.`);

    try {
      if (sub === 'memberadd') {
        const mode = args[1]?.toLowerCase();
        if (mode !== 'admin_add' && mode !== 'all_member_add' && mode !== 'admin' && mode !== 'all')
          return text(`${e.warn} Provide mode: admin_add or all_member_add`);

        const memberAddMode =
          mode === 'admin' || mode === 'admin_add' ? 'admin_add' : 'all_member_add';
        await sonic.groupMemberAddMode(groupJid, memberAddMode);
        await text(`${e.check} Group member add mode updated!`);
        return;
      }

      const value = args[1]?.toLowerCase();
      if (value !== 'on' && value !== 'off') return text(`${e.warn} Provide on or off.`);

      await sonic.groupJoinApprovalMode(groupJid, value);
      await text(`${e.check} Group join approval set to ${value}!`);
    } catch (err) {
      logger.error('[group:mode]', err);
      await text(`${e.cross} Failed to update mode.`);
    }
  },
};
