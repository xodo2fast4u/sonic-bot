import { emoji as e } from '../../config/config.js';
import { getErrorMessage } from '../../utils/error-message.js';

/** @type {import('../../../types/index.js').Command} */
export default {
  cmd: ['privacy'],
  desc: 'Update privacy settings',

  run: async ({ text, sonic }, args) => {
    const type = args[0]?.toLowerCase();
    const value = args[1];
    if (!type || value === undefined)
      return text(
        `${e.warn} Use: privacy <messages|call|lastseen|online|profilepic|status|readreceipts|groupadd> <value>`,
      );

    try {
      switch (type) {
        case 'messages':
          if (value !== 'all' && value !== 'contacts') break;
          await sonic.updateMessagesPrivacy(value);
          return text(`${e.check} Privacy ${type} set to ${value}.`);
        case 'call':
          if (value !== 'all' && value !== 'known') break;
          await sonic.updateCallPrivacy(value);
          return text(`${e.check} Privacy ${type} set to ${value}.`);
        case 'lastseen':
        case 'profilepic':
        case 'status':
          if (
            value !== 'all' &&
            value !== 'contacts' &&
            value !== 'contact_blacklist' &&
            value !== 'none'
          )
            break;
          if (type === 'lastseen') await sonic.updateLastSeenPrivacy(value);
          else if (type === 'profilepic') await sonic.updateProfilePicturePrivacy(value);
          else await sonic.updateStatusPrivacy(value);
          return text(`${e.check} Privacy ${type} set to ${value}.`);
        case 'online':
          if (value !== 'all' && value !== 'match_last_seen') break;
          await sonic.updateOnlinePrivacy(value);
          return text(`${e.check} Privacy ${type} set to ${value}.`);
        case 'readreceipts':
          if (value !== 'all' && value !== 'none') break;
          await sonic.updateReadReceiptsPrivacy(value);
          return text(`${e.check} Privacy ${type} set to ${value}.`);
        case 'groupadd':
          if (value !== 'all' && value !== 'contacts' && value !== 'contact_blacklist') break;
          await sonic.updateGroupsAddPrivacy(value);
          return text(`${e.check} Privacy ${type} set to ${value}.`);
        default:
          return text(`${e.warn} Unknown privacy type: ${type}`);
      }
      return text(`${e.warn} Invalid value for privacy type ${type}.`);
    } catch (err) {
      return text(`${e.cross} Failed to update privacy. ${getErrorMessage(err) || ''}`);
    }
  },
};
