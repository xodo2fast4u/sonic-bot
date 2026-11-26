import { emoji as e } from '../../config/config.js';
import { checkPerms } from './_utils.js';
import logger from '../../utils/logger.js';

/** @type {import('../../../types/index.js').Command} */
export default {
  cmd: ['setdesc'],
  desc: 'Change group description',

  run: async ({ text, sonic, msg }, args) => {
    const groupJid = msg.key.remoteJid;
    if (!groupJid) return text(`${e.warn} Run this command in a group.`);
    if (!(await checkPerms(sonic, msg, { admin: true, botAdmin: true }))) return;

    try {
      await sonic.groupUpdateDescription(groupJid, args.join(' ') || undefined);
      await text(`${e.check} Description ${args.length ? 'updated' : 'removed'}!`);
    } catch (err) {
      logger.error('[group:setdesc]', err);
      await text(`${e.cross} Failed.`);
    }
  },
};
