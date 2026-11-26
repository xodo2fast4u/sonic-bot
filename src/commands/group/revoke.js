import { emoji as e } from '../../config/config.js';
import { checkPerms } from './_utils.js';
import logger from '../../utils/logger.js';

/** @type {import('../../../types/index.js').Command} */
export default {
  cmd: ['revoke'],
  desc: 'Reset group invite link',

  run: async ({ text, sonic, msg }) => {
    const groupJid = msg.key.remoteJid;
    if (!groupJid) return text(`${e.warn} Run this command in a group.`);
    if (!(await checkPerms(sonic, msg, { admin: true, botAdmin: true }))) return;

    try {
      const code = await sonic.groupRevokeInvite(groupJid);
      await text(`${e.check} Link revoked!\nNew: https://chat.whatsapp.com/${code}`);
    } catch (err) {
      logger.error('[group:revoke]', err);
      await text(`${e.cross} Failed to revoke.`);
    }
  },
};
