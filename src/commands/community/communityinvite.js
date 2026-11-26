import { emoji as e } from '../../config/config.js';
import { getTarget, jid } from '../../utils/utils.js';
import { getErrorMessage } from '../../utils/error-message.js';

const extractInviteCode = (value = '') => value.replace('https://chat.whatsapp.com/', '').trim();

/** @param {string[]} args @param {import('baileys').WAMessage} msg @param {import('baileys').WASocket} sonic */
const parseTarget = async (args, msg, sonic) => {
  if (args[1]) return jid.toUser(args[1]);
  return await getTarget(msg, sonic);
};

/** @type {import('../../../types/index.js').Command} */
export default {
  cmd: ['communityinvite'],
  desc: 'Manage community invite codes and invites',

  run: async ({ text, sonic, msg }, args) => {
    const action = args[0]?.toLowerCase();
    const communityJid = msg.key.remoteJid;
    if (!action)
      return text(
        `${e.warn} Use: communityinvite <invite|revoke|accept|info|revokev4|acceptv4> ...`,
      );

    try {
      if (action === 'invite') {
        if (!communityJid) return text(`${e.warn} Run this command in a community.`);
        const code = await sonic.communityInviteCode(communityJid);
        return text(`${e.check} Invite link: https://chat.whatsapp.com/${code}`);
      }

      if (action === 'revoke') {
        if (!communityJid) return text(`${e.warn} Run this command in a community.`);
        const code = await sonic.communityRevokeInvite(communityJid);
        return text(`${e.check} Invite revoked. New code: ${code}`);
      }

      if (action === 'accept') {
        const code = extractInviteCode(args[1]);
        if (!code) return text(`${e.warn} Provide invite code or link.`);
        const result = await sonic.communityAcceptInvite(code);
        return text(`${e.check} Joined community: ${result}`);
      }

      if (action === 'info') {
        const code = extractInviteCode(args[1]);
        if (!code) return text(`${e.warn} Provide invite code or link.`);
        const metadata = await sonic.communityGetInviteInfo(code);
        return text(
          `${e.check} Invite info:\nName: ${metadata.subject || 'Unknown'}\nID: ${metadata.id || 'Unknown'}`,
        );
      }

      if (action === 'revokev4') {
        if (!communityJid) return text(`${e.warn} Run this command in a community.`);
        const target = await parseTarget(args, msg, sonic);
        if (!target) return text(`${e.warn} Mention or provide invited user number.`);
        await sonic.communityRevokeInviteV4(communityJid, target);
        return text(`${e.check} Revoked v4 invite for ${target}`);
      }

      if (action === 'acceptv4') {
        const code = extractInviteCode(args[1]);
        if (!code) return text(`${e.warn} Provide invite code or link.`);
        const result = await sonic.communityAcceptInvite(code);
        return text(`${e.check} Joined community: ${result}`);
      }

      return text(`${e.warn} Unknown invite action: ${action}`);
    } catch (err) {
      await text(`${e.cross} Failed to ${action}. ${getErrorMessage(err) || ''}`);
    }
  },
};
