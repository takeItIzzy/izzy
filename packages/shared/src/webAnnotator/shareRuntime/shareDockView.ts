import type { PublicShareComment } from '../../domain/share';
import {
  resolveShareVisitorPalette,
  type ShareVisitorPalette,
} from '../../domain/shareTheme';
import type { WebElementAnchor, WebElementRect } from '../../domain/webAnnotation';
import {
  DOCK_CSS,
  DOCK_EYE_OFF_ICON_SVG,
  DOCK_HISTORY_ICON_SVG,
  DOCK_MATCH_STATE_TOOLTIP,
} from './shareDockStyles';

export const SHARE_DOCK_HOST_ATTR = 'data-izzy-share-dock-host';

export interface PendingShareDraft {
  readonly anchor: WebElementAnchor;
  readonly routePath: string;
  readonly pageTitle: string;
  readonly snapshotUrl?: string;
}

export interface ShareDockCallbacks {
  readonly palette: ShareVisitorPalette;
  readonly onSetMode: (annotating: boolean) => void;
  readonly onSubmitDraft: (text: string, authorName: string) => Promise<void>;
  readonly onCancelDraft: () => void;
  readonly onSelectComment: (comment: PublicShareComment) => void;
  readonly onDeleteComment: (commentId: string) => Promise<void>;
  readonly getAuthorName: () => string;
  readonly setAuthorName: (name: string) => void;
}

export interface ShareDockCommentsOptions {
  readonly matchedElementKeys?: ReadonlySet<string>;
  readonly currentArtifactVersionId?: string;
  readonly targetKind?: 'artifact_html' | 'local_server';
}

export interface ShareDockHandle {
  readonly host: HTMLElement;
  setAllowComments(allow: boolean): void;
  setAnnotateMode(enabled: boolean): void;
  setComments(
    comments: readonly PublicShareComment[],
    currentRoute: string,
    opts?: ShareDockCommentsOptions,
  ): void;
  showDraftPopover(draft: PendingShareDraft | null): void;
  setDraftSnapshot(objectUrl: string | undefined): void;
  showPinHover(comments: readonly PublicShareComment[], rect: WebElementRect | null): void;
  showSnapshotPreview(comment: PublicShareComment | null): void;
  showNotice(message: string): void;
  destroy(): void;
}

function positionPopover(el: HTMLElement, rect: WebElementRect, win: Window): void {
  const pw = 316;
  const vw = win.innerWidth;
  const vh = win.innerHeight;
  const left = Math.min(Math.max(12, rect.x), Math.max(12, vw - pw - 12));
  const below = rect.y + rect.height + 10;
  if (below + 210 <= vh) {
    el.style.left = `${left}px`;
    el.style.top = `${Math.max(12, below)}px`;
    el.style.transform = '';
  } else {
    el.style.left = `${left}px`;
    el.style.top = `${Math.max(12, Math.min(vh - 12, rect.y - 10))}px`;
    el.style.transform = 'translateY(-100%)';
  }
}

export function createShareDockView(
  doc: Document,
  win: Window,
  callbacks: ShareDockCallbacks,
): ShareDockHandle {
  const host = doc.createElement('div');
  host.setAttribute(SHARE_DOCK_HOST_ATTR, 'true');
  const shadow = host.attachShadow({ mode: 'open' });
  const styleEl = doc.createElement('style');
  styleEl.textContent = DOCK_CSS;
  shadow.appendChild(styleEl);

  const root = doc.createElement('div');
  root.className = 'root';
  root.style.setProperty('--izzy-accent', callbacks.palette.accent);
  root.style.setProperty('--izzy-accent-strong', callbacks.palette.accentStrong);
  root.style.setProperty('--izzy-accent-soft', callbacks.palette.accentSoft);
  shadow.appendChild(root);

  const pill = doc.createElement('div');
  pill.className = 'pill';
  const interactBtn = doc.createElement('button');
  interactBtn.className = 'btn active';
  interactBtn.textContent = '交互';
  const annotateBtn = doc.createElement('button');
  annotateBtn.className = 'btn';
  annotateBtn.textContent = '标注';
  const listBtn = doc.createElement('button');
  listBtn.className = 'btn';
  const listLabel = doc.createElement('span');
  listLabel.textContent = '评论';
  const countBadge = doc.createElement('span');
  countBadge.className = 'badge';
  countBadge.textContent = '0';
  listBtn.append(listLabel, countBadge);
  pill.append(interactBtn, annotateBtn, listBtn);
  root.appendChild(pill);

  const drawer = doc.createElement('div');
  drawer.className = 'drawer hidden';
  const dhead = doc.createElement('div');
  dhead.className = 'dhead';
  const dtitle = doc.createElement('span');
  dtitle.textContent = '评审评论';
  const dclose = doc.createElement('button');
  dclose.className = 'btn ghost';
  dclose.textContent = '收起';
  dhead.append(dtitle, dclose);
  const dlist = doc.createElement('div');
  dlist.className = 'dlist';
  drawer.append(dhead, dlist);
  root.appendChild(drawer);

  const draftPop = doc.createElement('div');
  draftPop.className = 'popover hidden';
  const draftMeta = doc.createElement('div');
  draftMeta.className = 'meta';
  const draftShot = doc.createElement('img');
  draftShot.className = 'shot hidden';
  const authorRow = doc.createElement('div');
  authorRow.className = 'author-row';
  const authorDot = doc.createElement('span');
  authorDot.className = 'author-dot';
  const authorInput = doc.createElement('input');
  authorInput.className = 'input';
  authorInput.placeholder = '你的昵称';
  authorInput.maxLength = 60;
  authorRow.append(authorDot, authorInput);
  const textInput = doc.createElement('textarea');
  textInput.className = 'textarea';
  textInput.placeholder = '添加评审意见…';
  textInput.maxLength = 4000;
  const errEl = doc.createElement('div');
  errEl.className = 'err hidden';
  const draftActions = doc.createElement('div');
  draftActions.className = 'row';
  const cancelBtn = doc.createElement('button');
  cancelBtn.className = 'btn ghost';
  cancelBtn.textContent = '取消';
  const submitBtn = doc.createElement('button');
  submitBtn.className = 'btn primary';
  submitBtn.textContent = '发送';
  draftActions.append(cancelBtn, submitBtn);
  draftPop.append(draftMeta, draftShot, authorRow, textInput, errEl, draftActions);
  root.appendChild(draftPop);

  const hoverPop = doc.createElement('div');
  hoverPop.className = 'popover hidden';
  root.appendChild(hoverPop);

  const noticeEl = doc.createElement('div');
  noticeEl.className = 'notice hidden';
  root.appendChild(noticeEl);

  const stateTipEl = doc.createElement('div');
  stateTipEl.className = 'cstate-tip';
  stateTipEl.setAttribute('role', 'tooltip');
  root.appendChild(stateTipEl);

  const lightbox = doc.createElement('div');
  lightbox.className = 'lightbox hidden';
  const lightboxImg = doc.createElement('img');
  const lightboxCap = doc.createElement('div');
  lightboxCap.className = 'lightbox-cap';
  lightbox.append(lightboxImg, lightboxCap);
  root.appendChild(lightbox);

  let drawerOpen = false;
  let submitting = false;
  let noticeTimer: number | null = null;

  const hideStateTip = () => stateTipEl.classList.remove('open');
  const showStateTip = (anchor: HTMLElement, text: string) => {
    stateTipEl.textContent = text;
    stateTipEl.style.left = '0px';
    stateTipEl.style.top = '0px';
    const rect = anchor.getBoundingClientRect();
    const tipRect = stateTipEl.getBoundingClientRect();
    const vw = win.innerWidth;
    const left = Math.min(Math.max(12, rect.right - tipRect.width), Math.max(12, vw - tipRect.width - 12));
    const aboveTop = rect.top - tipRect.height - 6;
    const top = aboveTop >= 12 ? aboveTop : rect.bottom + 6;
    stateTipEl.style.left = `${left}px`;
    stateTipEl.style.top = `${top}px`;
    stateTipEl.classList.add('open');
  };

  const closeLightbox = () => lightbox.classList.add('hidden');
  const onLightboxKey = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape' && !lightbox.classList.contains('hidden')) {
      ev.preventDefault();
      ev.stopPropagation();
      closeLightbox();
    }
  };
  lightbox.addEventListener('click', closeLightbox);
  win.addEventListener('keydown', onLightboxKey, true);
  dlist.addEventListener('scroll', hideStateTip, { passive: true });

  const setDrawerOpen = (open: boolean) => {
    drawerOpen = open;
    drawer.classList.toggle('hidden', !open);
    if (!open) hideStateTip();
  };

  interactBtn.addEventListener('click', () => callbacks.onSetMode(false));
  annotateBtn.addEventListener('click', () => callbacks.onSetMode(true));
  listBtn.addEventListener('click', () => setDrawerOpen(!drawerOpen));
  dclose.addEventListener('click', () => setDrawerOpen(false));
  cancelBtn.addEventListener('click', () => callbacks.onCancelDraft());

  const performSubmit = async () => {
    if (submitting) return;
    const text = textInput.value.trim();
    const author = authorInput.value.trim();
    if (!author) {
      errEl.textContent = '请填写昵称';
      errEl.classList.remove('hidden');
      authorInput.focus();
      return;
    }
    if (!text) {
      errEl.textContent = '请输入评论内容';
      errEl.classList.remove('hidden');
      textInput.focus();
      return;
    }
    errEl.classList.add('hidden');
    submitting = true;
    submitBtn.disabled = true;
    submitBtn.textContent = '发送中…';
    try {
      callbacks.setAuthorName(author);
      await callbacks.onSubmitDraft(text, author);
      textInput.value = '';
    } catch (err) {
      errEl.textContent = err instanceof Error ? err.message : '发送失败';
      errEl.classList.remove('hidden');
    } finally {
      submitting = false;
      submitBtn.disabled = false;
      submitBtn.textContent = '发送';
    }
  };

  submitBtn.addEventListener('click', () => void performSubmit());
  textInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
      ev.preventDefault();
      void performSubmit();
    }
  });

  (doc.documentElement ?? doc.body).appendChild(host);

  return {
    host,
    setAllowComments(allow) {
      annotateBtn.classList.toggle('hidden', !allow);
    },
    setAnnotateMode(enabled) {
      interactBtn.classList.toggle('active', !enabled);
      annotateBtn.classList.toggle('active', enabled);
      if (enabled) hoverPop.classList.add('hidden');
    },
    setComments(comments, currentRoute, opts) {
      countBadge.textContent = String(comments.length);
      hideStateTip();
      dlist.innerHTML = '';
      if (comments.length === 0) {
        const empty = doc.createElement('div');
        empty.className = 'empty';
        empty.textContent = '暂无评论';
        dlist.appendChild(empty);
        return;
      }
      const ordered = [...comments].sort((a, b) => {
        const aHere = a.routePath === currentRoute ? 0 : 1;
        const bHere = b.routePath === currentRoute ? 0 : 1;
        return aHere - bHere || b.createdAt - a.createdAt;
      });
      for (const c of ordered) {
        const cColor = resolveShareVisitorPalette(c.authorColor, c.authorName).accent;
        const card = doc.createElement('div');
        card.className = 'card';
        card.style.setProperty('--card-accent', cColor);
        const top = doc.createElement('div');
        top.className = 'ctop';
        const authorWrap = doc.createElement('span');
        authorWrap.className = 'cauthor-wrap';
        const avatar = doc.createElement('span');
        avatar.className = 'avatar';
        avatar.style.background = cColor;
        avatar.textContent = c.authorName.slice(0, 1).toUpperCase();
        const authorSpan = doc.createElement('span');
        authorSpan.className = 'cauthor';
        authorSpan.textContent = c.authorName;
        authorWrap.append(avatar, authorSpan);
        top.appendChild(authorWrap);
        const onCurrentRoute = !c.routePath || c.routePath === currentRoute;
        if (!onCurrentRoute) {
          const rSpan = doc.createElement('span');
          rSpan.className = 'croute';
          rSpan.textContent = c.routePath;
          top.appendChild(rSpan);
        } else if (opts?.matchedElementKeys && !opts.matchedElementKeys.has(c.anchor.elementKey)) {
          const isStale = Boolean(
            opts.targetKind === 'artifact_html' &&
              opts.currentArtifactVersionId &&
              c.artifactVersionId &&
              c.artifactVersionId !== opts.currentArtifactVersionId,
          );
          const stateKey = isStale ? 'stale_version' : 'hidden_state';
          const tipText = DOCK_MATCH_STATE_TOOLTIP[stateKey];
          const sSpan = doc.createElement('span');
          sSpan.className = isStale ? 'cstate-icon' : 'cstate-icon hidden-state';
          sSpan.dataset.matchState = stateKey;
          sSpan.tabIndex = 0;
          sSpan.setAttribute('aria-label', tipText);
          sSpan.innerHTML = isStale ? DOCK_HISTORY_ICON_SVG : DOCK_EYE_OFF_ICON_SVG;
          sSpan.addEventListener('mouseenter', () => showStateTip(sSpan, tipText));
          sSpan.addEventListener('mouseleave', hideStateTip);
          sSpan.addEventListener('focus', () => showStateTip(sSpan, tipText));
          sSpan.addEventListener('blur', hideStateTip);
          top.appendChild(sSpan);
        }
        const textP = doc.createElement('p');
        textP.className = 'ctext';
        textP.textContent = c.text;
        card.append(top, textP);
        if (c.snapshotUrl) {
          const frame = doc.createElement('div');
          frame.className = 'shot-frame';
          const img = doc.createElement('img');
          img.className = 'shot';
          img.loading = 'lazy';
          img.src = c.snapshotUrl;
          img.alt = c.anchor.tagName;
          if (c.snapshotWidth) img.style.maxWidth = `min(100%, ${c.snapshotWidth}px)`;
          frame.appendChild(img);
          card.appendChild(frame);
        }
        if (c.canDelete) {
          const delRow = doc.createElement('div');
          delRow.className = 'row';
          const delBtn = doc.createElement('button');
          delBtn.className = 'btn danger';
          delBtn.textContent = '删除';
          delBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            void callbacks.onDeleteComment(c.id);
          });
          delRow.appendChild(delBtn);
          card.appendChild(delRow);
        }
        card.addEventListener('click', () => callbacks.onSelectComment(c));
        dlist.appendChild(card);
      }
    },
    showDraftPopover(draft) {
      if (!draft) {
        draftPop.classList.add('hidden');
        errEl.classList.add('hidden');
        return;
      }
      draftMeta.textContent = `<${draft.anchor.tagName}> ${draft.anchor.selector}`;
      authorInput.value = callbacks.getAuthorName();
      textInput.value = '';
      errEl.classList.add('hidden');
      if (draft.snapshotUrl) {
        draftShot.src = draft.snapshotUrl;
        draftShot.classList.remove('hidden');
      } else {
        draftShot.classList.add('hidden');
      }
      positionPopover(draftPop, draft.anchor.rect, win);
      draftPop.classList.remove('hidden');
      win.requestAnimationFrame(() => (authorInput.value ? textInput.focus() : authorInput.focus()));
    },
    setDraftSnapshot(objectUrl) {
      if (objectUrl) {
        draftShot.src = objectUrl;
        draftShot.classList.remove('hidden');
      } else {
        draftShot.classList.add('hidden');
      }
    },
    showPinHover(comments, rect) {
      if (!rect || comments.length === 0) {
        hoverPop.classList.add('hidden');
        return;
      }
      hoverPop.innerHTML = '';
      for (const c of comments) {
        const cColor = resolveShareVisitorPalette(c.authorColor, c.authorName).accent;
        const block = doc.createElement('div');
        const head = doc.createElement('div');
        head.className = 'ctop';
        const authorWrap = doc.createElement('span');
        authorWrap.className = 'cauthor-wrap';
        const avatar = doc.createElement('span');
        avatar.className = 'avatar';
        avatar.style.background = cColor;
        avatar.textContent = c.authorName.slice(0, 1).toUpperCase();
        const a = doc.createElement('span');
        a.className = 'cauthor';
        a.textContent = c.authorName;
        authorWrap.append(avatar, a);
        head.appendChild(authorWrap);
        const body = doc.createElement('p');
        body.className = 'ctext';
        body.textContent = c.text;
        block.append(head, body);
        hoverPop.appendChild(block);
      }
      positionPopover(hoverPop, rect, win);
      hoverPop.classList.remove('hidden');
    },
    showSnapshotPreview(comment) {
      if (!comment || !comment.snapshotUrl) {
        closeLightbox();
        return;
      }
      lightboxImg.src = comment.snapshotUrl;
      lightboxImg.alt = comment.anchor.tagName;
      lightboxCap.textContent = `${comment.authorName}：${comment.text}`;
      lightbox.classList.remove('hidden');
    },
    showNotice(message) {
      if (noticeTimer !== null) win.clearTimeout(noticeTimer);
      noticeEl.textContent = message;
      noticeEl.classList.remove('hidden');
      noticeTimer = win.setTimeout(() => {
        noticeTimer = null;
        noticeEl.classList.add('hidden');
      }, 2400) as unknown as number;
    },
    destroy() {
      if (noticeTimer !== null) {
        win.clearTimeout(noticeTimer);
        noticeTimer = null;
      }
      win.removeEventListener('keydown', onLightboxKey, true);
      host.remove();
    },
  };
}
