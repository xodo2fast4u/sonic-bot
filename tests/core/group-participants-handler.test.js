import { jest } from '@jest/globals';

const logger = { error: jest.fn(), warn: jest.fn() };
const messageState = jest.fn(() => true);
const shouldSendMessages = jest.fn(() => true);

jest.unstable_mockModule('../../src/utils/logger.js', () => ({ default: logger }));
jest.unstable_mockModule('../../src/core/state.js', () => ({
  getGroupParticipantMessageState: messageState,
}));
jest.unstable_mockModule('../../src/services/mode-service.js', () => ({
  shouldSendGroupParticipantMessages: shouldSendMessages,
}));

const { handleGroupParticipantsUpdate } = await import('../../src/core/group-participants.js');

describe('handleGroupParticipantsUpdate', () => {
  let sonic;

  beforeEach(() => {
    jest.clearAllMocks();
    messageState.mockReturnValue(true);
    shouldSendMessages.mockReturnValue(true);
    sonic = {
      groupMetadata: jest.fn().mockResolvedValue({ subject: 'Green Hill' }),
      sendMessage: jest.fn().mockResolvedValue({ key: { id: 'sent' } }),
    };
  });

  test.each([
    ['add', 'Welcome to *Green Hill*, @111\n@222! 👋', ['111@s.whatsapp.net', '222@lid']],
    ['remove', 'Goodbye @111\n@222! 👋', ['111@s.whatsapp.net', '222@lid']],
    [
      'promote',
      'Congratulations @111\n@222! You have been promoted to Admin in *Green Hill* 🛡️',
      ['111@s.whatsapp.net', '222@lid'],
    ],
    [
      'demote',
      '@111\n@222 has been demoted from Admin in *Green Hill* 📉',
      ['111@s.whatsapp.net', '222@lid'],
    ],
  ])(
    'sends a %s batch message for string and object participants',
    async (action, caption, mentions) => {
      await handleGroupParticipantsUpdate(sonic, {
        id: 'group@g.us',
        action,
        participants: ['111@s.whatsapp.net', { id: '222@lid' }, { id: '' }, { id: 12 }, {}],
      });

      expect(shouldSendMessages).toHaveBeenCalledWith('group@g.us');
      expect(messageState).toHaveBeenCalledWith(action);
      expect(sonic.groupMetadata).toHaveBeenCalledWith('group@g.us');
      expect(sonic.sendMessage).toHaveBeenCalledWith(
        'group@g.us',
        expect.objectContaining({ caption, mentions, viewOnce: true }),
      );
      expect(Buffer.isBuffer(sonic.sendMessage.mock.calls[0][1].image)).toBe(true);
    },
  );

  test.each([
    ['add', 'Welcome to *this group*, @111! 👋'],
    ['remove', 'Goodbye @111! 👋'],
    ['promote', 'Congratulations @111! You have been promoted to Admin in *this group* 🛡️'],
    ['demote', '@111 has been demoted from Admin in *this group* 📉'],
  ])(
    'uses the fallback group name for %s when metadata has no subject',
    async (action, caption) => {
      sonic.groupMetadata.mockResolvedValue({});

      await handleGroupParticipantsUpdate(sonic, {
        id: 'group@g.us',
        action,
        participants: ['111@s.whatsapp.net'],
      });

      expect(sonic.sendMessage).toHaveBeenCalledWith(
        'group@g.us',
        expect.objectContaining({ caption }),
      );
    },
  );

  test('continues with the fallback group name when metadata lookup fails', async () => {
    sonic.groupMetadata.mockRejectedValue(new Error('metadata unavailable'));

    await handleGroupParticipantsUpdate(sonic, {
      id: 'group@g.us',
      action: 'add',
      participants: ['111@s.whatsapp.net'],
    });

    expect(logger.warn).toHaveBeenCalledWith(
      'Could not fetch group metadata for group@g.us: metadata unavailable',
    );
    expect(sonic.sendMessage).toHaveBeenCalledWith(
      'group@g.us',
      expect.objectContaining({ caption: 'Welcome to *this group*, @111! 👋' }),
    );
  });

  test('ignores unknown, restricted, disabled, and empty participant updates', async () => {
    await handleGroupParticipantsUpdate(sonic, {
      id: 'group@g.us',
      action: 'unknown',
      participants: ['111@s.whatsapp.net'],
    });
    expect(shouldSendMessages).not.toHaveBeenCalled();

    shouldSendMessages.mockReturnValue(false);
    await handleGroupParticipantsUpdate(sonic, {
      id: 'group@g.us',
      action: 'add',
      participants: ['111@s.whatsapp.net'],
    });
    expect(messageState).not.toHaveBeenCalled();

    shouldSendMessages.mockReturnValue(true);
    messageState.mockReturnValue(false);
    await handleGroupParticipantsUpdate(sonic, {
      id: 'group@g.us',
      action: 'add',
      participants: ['111@s.whatsapp.net'],
    });
    expect(sonic.groupMetadata).not.toHaveBeenCalled();

    messageState.mockReturnValue(true);
    await handleGroupParticipantsUpdate(sonic, {
      id: 'group@g.us',
      action: 'add',
      participants: ['', { id: '' }, { id: 42 }, {}],
    });
    expect(sonic.sendMessage).not.toHaveBeenCalled();
  });

  test('falls back to the caption as text when the view-once image send fails', async () => {
    sonic.sendMessage
      .mockRejectedValueOnce(new Error('view-once send failed'))
      .mockResolvedValueOnce({ key: { id: 'fallback' } });

    await expect(
      handleGroupParticipantsUpdate(sonic, {
        id: 'group@g.us',
        action: 'remove',
        participants: ['111@s.whatsapp.net'],
      }),
    ).resolves.toBeUndefined();

    expect(sonic.sendMessage).toHaveBeenNthCalledWith(
      2,
      'group@g.us',
      expect.objectContaining({
        text: 'Goodbye @111! 👋',
        mentions: ['111@s.whatsapp.net'],
      }),
    );
    expect(logger.error).not.toHaveBeenCalled();
  });

  test('reports failures when both the view-once image and text fallback fail', async () => {
    sonic.sendMessage.mockRejectedValue(new Error('send failed'));

    await expect(
      handleGroupParticipantsUpdate(sonic, {
        id: 'group@g.us',
        action: 'remove',
        participants: ['111@s.whatsapp.net'],
      }),
    ).resolves.toBeUndefined();

    expect(logger.error).toHaveBeenCalledWith(
      'Error handling group participants update: send failed',
    );
  });

  test('reports malformed update payloads', async () => {
    await handleGroupParticipantsUpdate(sonic, {
      id: 'group@g.us',
      action: 'add',
    });

    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('Error handling group participants update:'),
    );
  });
});
