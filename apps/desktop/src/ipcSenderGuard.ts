export interface IpcSenderEventLike {
  readonly sender: unknown;
  readonly senderFrame?: unknown;
}

export interface MainWindowLike {
  isDestroyed(): boolean;
  readonly webContents: {
    readonly mainFrame?: unknown;
  };
}

export function isAuthorizedMainFrameSender(
  event: IpcSenderEventLike | undefined,
  win: MainWindowLike | null,
): boolean {
  if (!event || !win || win.isDestroyed()) return false;
  if (event.sender !== win.webContents) return false;
  if (win.webContents.mainFrame !== undefined && event.senderFrame !== win.webContents.mainFrame) {
    return false;
  }
  return true;
}
