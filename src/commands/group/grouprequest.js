import { emoji as e } from '../../config/config.js';
import { getTarget, resolveSender, jid } from '../../utils/utils.js';
import logger from '../../utils/logger.js';

/** @param {string[]} args @param {import('baileys').WAMessage} msg @param {import('baileys').WASocket} sonic */
const parseJids = async (args, msg, sonic) => {
  if (args.length)
    return args
      .map((/** @type {string} */ num) => num.replace(/[^0-9]/g, ''))
      .filter(Boolean)
      .map((/** @type {string} */ num) => jid.toUser(num));

  const target = await getTarget(msg, sonic);
  return target ? [target] : [];
};

/** @param {unknown} value @returns {value is {jid:string}} */
const hasRequestJid = (value) =>
  value !== null && typeof value === 'object' && 'jid' in value && typeof value.jid === 'string';

/** @param {unknown} value @returns {value is {jid:string,status:string}} */
const isRequestResult = (value) =>
  hasRequestJid(value) && 'status' in value && typeof value.status === 'string';

/** @type {import('../../../types/index.js').Command} */
export default {
  cmd: ['grouprequest'],
  desc: 'List or manage group membership requests',

  run: async ({ text, sonic, msg }, args) => {
    const action = args[0]?.toLowerCase();
    if (action !== 'list' && action !== 'approve' && action !== 'reject')
      return text(`${e.warn} Use: grouprequest <list|approve|reject> [numbers or mention]`);
    const groupJid = msg.key.remoteJid;
    if (!groupJid) return text(`${e.warn} Run this command in a group.`);

    const actor = resolveSender(msg);

    try {
      if (action === 'list') {
        const requests = await sonic.groupRequestParticipantsList(groupJid);
        const requestJids = requests.filter(hasRequestJid).map((request) => request.jid);
        if (!requestJids.length) return text(`${e.check} No pending group requests.`);

        await text(
          `${e.check} Pending requests (requested by +${jid.fromUser(actor)}):\n${requestJids.join('\n')}`,
        );
        return;
      }

      const participants = await parseJids(args.slice(1), msg, sonic);
      if (!participants.length) return text(`${e.warn} Mention or provide numbers to ${action}.`);

      const results = await sonic.groupRequestParticipantsUpdate(groupJid, participants, action);

      const resultLines = results
        .filter(isRequestResult)
        .map((result) => `${result.jid}: ${result.status}`);
      await text(
        `${e.check} Request ${action}ed by +${jid.fromUser(actor)}:\n${resultLines.join('\n')}`,
      );
    } catch (err) {
      logger.error(`[group:request:${action}]`, err);
      await text(`${e.cross} Failed to ${action} requests.`);
    }
  },
};
