import { emoji as e } from '../../config/config.js';
import { getTarget, jid } from '../../utils/utils.js';
import { getErrorMessage } from '../../utils/error-message.js';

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
  cmd: ['communityrequest'],
  desc: 'List or manage community membership requests',

  run: async ({ text, sonic, msg }, args) => {
    const action = args[0]?.toLowerCase();
    if (action !== 'list' && action !== 'approve' && action !== 'reject')
      return text(`${e.warn} Use: communityrequest <list|approve|reject> [numbers or mention]`);
    const communityJid = msg.key.remoteJid;
    if (!communityJid) return text(`${e.warn} Run this command in a community.`);

    try {
      if (action === 'list') {
        const requests = await sonic.communityRequestParticipantsList(communityJid);
        const requestJids = requests.filter(hasRequestJid).map((request) => request.jid);
        if (!requestJids.length) return text(`${e.check} No pending community requests.`);

        return text(`${e.check} Pending requests:\n${requestJids.join('\n')}`);
      }

      const participants = await parseJids(args.slice(1), msg, sonic);
      if (!participants.length) return text(`${e.warn} Mention or provide numbers to ${action}.`);

      const results = await sonic.communityRequestParticipantsUpdate(
        communityJid,
        participants,
        action,
      );

      const resultLines = results
        .filter(isRequestResult)
        .map((result) => `${result.jid}: ${result.status}`);
      await text(`${e.check} Request ${action}ed:\n${resultLines.join('\n')}`);
    } catch (err) {
      await text(`${e.cross} Failed to ${action} requests. ${getErrorMessage(err) || ''}`);
    }
  },
};
