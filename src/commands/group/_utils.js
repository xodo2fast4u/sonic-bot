import { areJidsSameUser } from 'baileys';
import { emoji as e } from '../../config/config.js';
import { jid, send, getTarget, resolveSender } from '../../utils/utils.js';
import logger from '../../utils/logger.js';

/** @param {import('baileys').GroupMetadata} metadata */
const getAdminIds = (metadata) => {
  return metadata.participants
    .filter((participant) => participant.admin)
    .map((participant) => participant.id)
    .filter((id) => typeof id === 'string');
};

/**
 * @param {import('baileys').WASocket} sonic
 * @param {import('baileys').WAMessage} msg
 * @param {{ admin?: boolean, botAdmin?: boolean }} [options]
 */
export const checkPerms = async (sonic, msg, { admin = false, botAdmin = false } = {}) => {
  const groupJid = msg.key.remoteJid;

  const sender = resolveSender(msg);

  if (!groupJid || !jid.isGroup(groupJid)) {
    await send.text(sonic, msg, `${e.cross} Group command only!`);
    return null;
  }

  const metadata = await sonic.groupMetadata(groupJid);
  const adminIds = getAdminIds(metadata);

  const botJid = sonic.user?.id;

  if (admin) {
    const isAdmin = adminIds.some(
      (/** @type {string} */ id) =>
        (typeof sender === 'string' && areJidsSameUser(id, sender)) ||
        jid.fromUser(id) === jid.fromUser(sender || ''),
    );

    if (!isAdmin) {
      await send.text(sonic, msg, `${e.cross} Admin only!`);
      return null;
    }
  }

  if (botAdmin) {
    const isBotAdmin = adminIds.some(
      (/** @type {string} */ id) =>
        (typeof botJid === 'string' && areJidsSameUser(id, botJid)) ||
        jid.fromUser(id) === jid.fromUser(botJid || ''),
    );

    if (!isBotAdmin) {
      await send.text(sonic, msg, `${e.cross} I need admin rights!`);
      return null;
    }
  }

  return metadata;
};

/**
 * @param {import('baileys').WASocket} sonic
 * @param {import('baileys').WAMessage} msg
 */
export const requireTarget = async (sonic, msg) => {
  const target = await getTarget(msg, sonic);
  if (!target) {
    await send.text(sonic, msg, `${e.cross} Mention or reply to a user!`);
    return null;
  }
  return target;
};

/*
 * Factory function creates similar command handlers with different actions,
 * reducing code duplication across kick, promote, demote and add commands.
 */
/**
 * @param {'add'|'remove'|'promote'|'demote'} action
 * @param {string} successMsg
 */
export const participantAction =
  (action, successMsg) =>
  async (
    /** @type {import('../../../types/index.js').CommandHelpers} */ { sonic, msg },
    /** @type {string[]} */ args,
  ) => {
    const meta = await checkPerms(sonic, msg, { admin: true, botAdmin: true });
    if (!meta) return;

    /** @type {string} */
    let target;
    if (action === 'add') {
      if (!args[0]) {
        await send.text(sonic, msg, `${e.warn} Provide a number!`);
        return;
      }
      const targetJid = jid.toUser(args[0]);
      if (!targetJid) {
        await send.text(sonic, msg, `${e.cross} Invalid phone number!`);
        return;
      }
      target = targetJid;

      /*
       * onWhatsApp check prevents attempting to add non-existent numbers which
       * would fail anyway but waste API calls and confuse users with generic errors.
       */
      const checks = await sonic.onWhatsApp(target).catch(() => undefined);
      const check = checks?.[0];
      if (!check?.exists) {
        await send.text(sonic, msg, `${e.cross} Not on WhatsApp!`);
        return;
      }
    } else {
      const targetJid = await requireTarget(sonic, msg);
      if (!targetJid) return;
      target = targetJid;
    }

    try {
      const groupJid = msg.key.remoteJid;
      if (!groupJid) return;
      const [result] = await sonic.groupParticipantsUpdate(groupJid, [target], action);

      if (result?.status === '200') {
        await send.mention(sonic, msg, `${e.check} ${successMsg} @${jid.fromUser(target)}`, [
          target,
        ]);
      } else {
        await send.text(sonic, msg, `${e.cross} Failed to ${action} member.`);
      }
    } catch (err) {
      logger.error(`[group:${action}]`, err);
      const error = err instanceof Error ? err : new Error(String(err));
      const output = 'output' in error ? error.output : undefined;
      const outputStatus =
        typeof output === 'object' && output !== null && 'statusCode' in output
          ? output.statusCode
          : undefined;
      const status = 'statusCode' in error ? error.statusCode : undefined;
      const is403 = outputStatus === 403 || status === 403;
      await send.text(
        sonic,
        msg,
        `${e.cross} ${is403 ? 'Privacy settings prevent this.' : 'Failed.'}`,
      );
    }
  };

/*
 * Factory function creates similar setting toggle handlers with different settings,
 * reducing code duplication across lock, unlock and other group setting commands.
 */
/**
 * @param {'announcement'|'not_announcement'|'locked'|'unlocked'} setting
 * @param {string} successMsg
 */
export const settingAction =
  (setting, successMsg) =>
  async (/** @type {import('../../../types/index.js').CommandHelpers} */ { sonic, msg }) => {
    if (!(await checkPerms(sonic, msg, { admin: true, botAdmin: true }))) return;

    try {
      const groupJid = msg.key.remoteJid;
      if (!groupJid) return;
      await sonic.groupSettingUpdate(groupJid, setting);
      await send.text(sonic, msg, `${e.check} ${successMsg}`);
    } catch (err) {
      logger.error(`[group:setting:${setting}]`, err);
      await send.text(sonic, msg, `${e.cross} Failed to update settings.`);
    }
  };
