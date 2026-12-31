import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isAuthorizedMainFrameSender } from '../ipcSenderGuard';

describe('isAuthorizedMainFrameSender', () => {
  it('allows only the active main window main frame', () => {
    const mainFrame = { routingId: 1 };
    const subFrame = { routingId: 2 };
    const mainWebContents = { mainFrame };
    const guestWebContents = { mainFrame: { routingId: 99 } };
    const win = { isDestroyed: () => false, webContents: mainWebContents };

    assert.equal(
      isAuthorizedMainFrameSender({ sender: mainWebContents, senderFrame: mainFrame }, win),
      true,
    );
    assert.equal(
      isAuthorizedMainFrameSender({ sender: mainWebContents, senderFrame: subFrame }, win),
      false,
    );
    assert.equal(
      isAuthorizedMainFrameSender({ sender: guestWebContents, senderFrame: guestWebContents.mainFrame }, win),
      false,
    );
    assert.equal(
      isAuthorizedMainFrameSender({ sender: mainWebContents, senderFrame: mainFrame }, null),
      false,
    );
    assert.equal(
      isAuthorizedMainFrameSender(
        { sender: mainWebContents, senderFrame: mainFrame },
        { isDestroyed: () => true, webContents: mainWebContents },
      ),
      false,
    );
  });
});
